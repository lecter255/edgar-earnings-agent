import { describe, expect, test } from "vitest";
import { edgarPool, replayClient } from "../evals/replay.ts";
import { COMPANIES } from "../src/sec/companies.ts";
import type { ParsedRelease } from "../src/sec/edgar.ts";
import { quarterlySeries } from "../src/sec/facts.ts";
import { readBlocks } from "../src/sec/html.ts";
import { quarterIndex } from "../src/sec/periods.ts";
import { readGuidance } from "../src/sec/release.ts";

const edgarFor = edgarPool(replayClient());

/** Where the release and the later 10-Q data really differ. Everything else has to match. */
const KNOWN_DIFFERENCES = [
  {
    ticker: "AMD",
    metric: "operating_cash_flow",
    why: "three 2025 releases show continuing operations, the 10-Qs the total",
  },
  { ticker: "ANET", metric: "eps_diluted", why: "releases before December 2024 are before its 4-for-1 split" },
  { ticker: "NVDA", metric: "eps_diluted", why: "releases before June 2024 are before its 10-for-1 split" },
];
/** Arista moved from thousands to tenths of a million, so restated figures differ by rounding. */
const ROUNDING = 100_000;

describe.each(COMPANIES)("$name", (company) => {
  const edgar = edgarFor(company);
  const releases = async () => {
    const read: ParsedRelease[] = [];
    for (const filing of await edgar.releaseFilings()) {
      if (filing.filed < "2024-07-01") continue;
      const release = await edgar.releaseIn(filing);
      if (release) read.push(release);
    }
    return read;
  };

  test("every release since mid-2024 parses, one per quarter", async () => {
    const quarters = (await releases()).map((r) => quarterIndex(r.period));
    expect(quarters.length).toBeGreaterThanOrEqual(10);
    expect(quarters).toEqual(quarters.map((_, i) => quarters[0]! - i));
  });

  test("no metric is read two ways", async () => {
    for (const release of await releases()) {
      expect(release.missing.filter((m) => m.reason === "conflicting values")).toEqual([]);
    }
  });

  test("numbers match what the company later filed in its 10-Q and 10-K", async () => {
    const differences: string[] = [];
    let compared = 0;
    for (const metric of company.metrics.filter((m) => m.concepts)) {
      if (KNOWN_DIFFERENCES.some((d) => d.ticker === company.ticker && d.metric === metric.id)) continue;
      const series = [];
      for (const concept of metric.concepts!) {
        series.push(
          quarterlySeries(await edgar.facts(concept), {
            fiscalYearEndMonth: company.fiscalYearEndMonth,
            count: 40,
            additive: metric.unit === "USD",
          }),
        );
      }
      for (const release of await releases()) {
        for (const value of release.values) {
          if (value.metric !== metric.id || value.period.months !== 3) continue;
          const filed = series
            .map((s) => s.find((p) => quarterIndex(p.period) === quarterIndex(value.period)))
            .filter((p) => p !== undefined);
          if (!filed.length) continue;
          compared++;
          const tolerance = Math.max(value.precision * 2, metric.unit === "USD" ? ROUNDING : 0);
          if (!filed.some((p) => Math.abs(p.value - value.value) <= tolerance)) {
            differences.push(
              `${metric.id} in ${release.accession}: ${value.value}, later ${filed.map((p) => p.value)}`,
            );
          }
        }
      }
    }
    expect(differences).toEqual([]);
    expect(compared).toBeGreaterThan(50);
  });

  test("every value points at the cell it was read from", async () => {
    for (const release of await releases()) {
      for (const value of release.values) {
        const printed = release.tables[value.at.block]![value.at.row]![value.at.cell]!.text;
        const digits = (n: number) =>
          n
            .toPrecision(12)
            .replace(/[.-]|0+$|^0+/g, "")
            .replace(/0+$/, "");
        expect(digits(Math.abs(value.value)), `${value.metric} in ${release.accession}`).toBe(
          digits(Number(printed.replace(/[^\d.]/g, ""))),
        );
      }
    }
  });
});

describe("guidance", () => {
  const read = (html: string) => readGuidance(readBlocks(html));

  test("takes a capital spending target out of a longer quote", () => {
    const quote =
      "“Search had a strong quarter. Our 2026 CapEx investments are anticipated to be in the range of $175 to $185 billion.”";
    expect(read(`<p>${quote}</p>`)).toEqual([
      "Our 2026 CapEx investments are anticipated to be in the range of $175 to $185 billion.”",
    ]);
  });

  test("takes what's listed under an outlook heading", () => {
    expect(
      read(
        "<p>Financial Outlook</p><p>We expect revenue of $10 billion.</p><p>About Arista</p><p>We expect 5 things.</p>",
      ),
    ).toEqual(["We expect revenue of $10 billion."]);
  });

  test("leaves out past spending and boilerplate", () => {
    expect(
      read(
        "<p>Capital expenditures were $34.9 billion.</p><p>Actual results may differ from the $5 capital expenditures we expect.</p>",
      ),
    ).toEqual([]);
  });
});
