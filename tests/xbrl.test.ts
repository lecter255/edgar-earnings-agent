import { expect, test } from "vitest";
import { edgarPool, replayClient } from "../evals/replay.ts";
import { COMPANIES } from "../src/sec/companies.ts";
import { quarterlySeries } from "../src/sec/facts.ts";
import { quarterFigures } from "../src/sec/figures.ts";
import { quarterIndex } from "../src/sec/periods.ts";
import { latestRelease } from "../src/sec/series.ts";

const edgarFor = edgarPool(replayClient());
const QUARTERS = 9;

/** Compares what the parser read from each recorded release with what the company later tagged for the SEC. */
async function compare(ticker: string) {
  const edgar = edgarFor(COMPANIES.find((c) => c.ticker === ticker)!);
  const { metrics, fiscalYearEndMonth } = edgar.company;
  const newest = quarterIndex((await latestRelease(edgar))!.period);
  let agree = 0;
  const differ: string[] = [];
  for (let quarter = newest; quarter > newest - QUARTERS; quarter--) {
    const release = await edgar.release(quarter).catch(() => null);
    const figures = release ? await quarterFigures(edgar, release).catch(() => []) : [];
    for (const metric of metrics.filter((m) => m.concepts)) {
      const figure = figures.find((f) => f.id === metric.id);
      if (!figure) continue;
      const tagged: number[] = [];
      for (const concept of metric.concepts!) {
        const facts = await edgar.facts(concept);
        const options = { fiscalYearEndMonth, count: QUARTERS + 5, additive: metric.unit === "USD" };
        const point = quarterlySeries(facts, options).find((p) => quarterIndex(p.period) === quarter);
        if (point) tagged.push(point.value);
      }
      if (!tagged.length) continue;
      const margin = Math.max(figure.precision, metric.unit === "USD" ? 1e6 : 0.011);
      if (tagged.some((value) => Math.abs(value - figure.value) <= margin)) agree++;
      else differ.push(`${quarter - newest} ${metric.id}: ${figure.value} against ${tagged.join(" or ")}`);
    }
  }
  return { agree, differ };
}

/** Every difference has a reason. Quarters count back from the newest. */
const KNOWN: Record<string, string[]> = {
  // Off by $2 million out of $36 billion and $18 billion, because the quarter comes from tagged year-to-date totals.
  NVDA: ["-3 operating_cash_flow", "-8 operating_cash_flow"],
  // The parser reads continuing operations, and the tag covers ZT Systems' discontinued business too.
  AMD: ["-3 operating_cash_flow", "-4 operating_cash_flow", "-5 operating_cash_flow"],
  // The release came before the four-for-one stock split.
  ANET: ["-8 eps_diluted"],
};

test.each(COMPANIES.map((c) => c.ticker))("%s's releases agree with the SEC's own data", async (ticker) => {
  const { agree, differ } = await compare(ticker);
  expect(differ.map((line) => line.split(":")[0])).toEqual(KNOWN[ticker] ?? []);
  expect(agree).toBeGreaterThan(55);
});
