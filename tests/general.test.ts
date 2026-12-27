import { describe, expect, test } from "vitest";
import { openerOf, replayClient } from "../evals/replay.ts";
import type { RunResult } from "../src/agent/loop.ts";
import { charts } from "../src/app/charts.ts";
import { filingView } from "../src/app/filing.ts";
import { keepingScore } from "../src/app/saved.ts";
import {
  findListing,
  type Listing,
  mainListing,
  NoPage,
  openCompany,
  readableName,
  searchListings,
} from "../src/sec/directory.ts";
import { quarterFigures } from "../src/sec/figures.ts";
import { rowId } from "../src/sec/release.ts";
import { latestRelease } from "../src/sec/series.ts";

const sec = replayClient();
const open = openerOf(sec);

describe.each([
  { ticker: "KO", lines: 0 },
  { ticker: "TRST", lines: 0 },
  { ticker: "SNOW", lines: 2 },
])("$ticker, which nobody checked by hand", ({ ticker, lines }) => {
  test("has a page that says how far to trust it", async () => {
    const view = (await filingView(await open(ticker)))!;
    expect(view.tabs.map((tab) => tab.id).slice(0, 4)).toEqual(["key", "income", "cashflow", "balance"]);
    expect(view.bestEffort!.total).toBeGreaterThan(6);
    expect(view.bestEffort!.confirmed / view.bestEffort!.total).toBeGreaterThan(0.8);
    expect(view.bestEffort!.missing).toEqual([]);
    for (const tab of view.tabs) expect(new Set(tab.rows.map((row) => row.id)).size).toBe(tab.rows.length);
  });

  test("shows each figure in a row that the filing printed or that says where it's from", async () => {
    const edgar = await open(ticker);
    const view = (await filingView(edgar))!;
    for (const figure of await quarterFigures(edgar, (await latestRelease(edgar))!)) {
      const places = Object.entries(view.marks).find(([ref]) => ref.endsWith(`.${figure.id}`))?.[1];
      expect(places, figure.id).toBeDefined();
      const isPrinted = figure.at && !figure.formula;
      if (isPrinted)
        expect(places!.some((place) => place.row === rowId(figure.at!)) || figure.id.endsWith("_revenue")).toBe(true);
      else expect(figure.formula || figure.tagged, figure.id).toBeTruthy();
    }
  });

  test("splits revenue only into lines that add up to it", async () => {
    const edgar = await open(ticker);
    const release = (await latestRelease(edgar))!;
    const figures = await quarterFigures(edgar, release);
    const parts = (release.lines ?? []).map(({ metric }) => figures.find((f) => f.id === metric.id)!);
    expect(parts).toHaveLength(lines);
    if (!lines) return;
    const revenue = figures.find((f) => f.id === "revenue")!;
    expect(Math.abs(parts.reduce((sum, part) => sum + part.value, 0) - revenue.value)).toBeLessThanOrEqual(
      revenue.precision * lines,
    );
    expect((await charts(edgar))!.segments).toHaveLength(lines);
  });
});

test("a foreign company gets the reason it has no page", async () => {
  await expect(openCompany("TM", sec)).rejects.toThrow(NoPage);
  await expect(openCompany("TM", sec)).rejects.toThrow("Form 6-K");
});

const listings: Listing[] = [
  { ticker: "NVDA", cik: 1045810, name: "NVIDIA" },
  { ticker: "GOOGL", cik: 1652044, name: "Alphabet" },
  { ticker: "GOOG", cik: 1652044, name: "Alphabet" },
  { ticker: "BRK-B", cik: 1067983, name: "Berkshire Hathaway" },
  { ticker: "BRK-A", cik: 1067983, name: "Berkshire Hathaway" },
  { ticker: "BAC", cik: 70858, name: "Bank of America" },
  { ticker: "BA", cik: 12927, name: "Boeing" },
  { ticker: "F", cik: 37996, name: "Ford Motor" },
  { ticker: "FORD", cik: 38723, name: "Forward Industries" },
];

test("search puts a whole ticker first and leaves out the checked companies", () => {
  const found = (query: string) => searchListings(listings, query).map((l) => l.ticker);
  expect(found("ba")).toEqual(["BA", "BAC"]);
  expect(found("hathaway")).toEqual(["BRK-B"]);
  expect(found("brk.b")).toEqual(["BRK-B"]);
  expect(found("alphabet")).toEqual([]);
  expect(found(" ")).toEqual([]);
});

test("a name and a ticker that look alike lead to different companies", () => {
  expect(findListing(listings, "Ford")?.ticker).toBe("F");
  expect(findListing(listings, "FORD")?.ticker).toBe("FORD");
  expect(findListing(listings, "Fjord")).toBeNull();
});

test("each company has one page, whichever of its shares someone asks for", () => {
  expect(mainListing(listings, findListing(listings, "BRK-A")!).ticker).toBe("BRK-B");
  expect(mainListing(listings, findListing(listings, "GOOG")!).ticker).toBe("GOOGL");
});

test.each([
  ["COST", "COSTCO WHOLESALE CORP /NEW", "Costco Wholesale"],
  ["TSLA", "Tesla, Inc.", "Tesla"],
  ["CVS", "CVS HEALTH Corp", "CVS Health"],
  ["AMC", "AMC ENTERTAINMENT HOLDINGS, INC.", "AMC Entertainment Holdings"],
  ["BAC", "BANK OF AMERICA CORP /DE/", "Bank of America"],
])("%s is called %s", (ticker, title, name) => {
  expect(readableName(ticker, title)).toBe(name);
});

test("a live brief is kept for other readers only when its numbers hold up", () => {
  const run = (numbers: number, problems: string[], more = {}) =>
    ({
      citations: {
        numbers,
        matched: numbers - problems.length,
        problems: problems.map((problem) => ({ number: "5%", problem })),
        unknownRefs: [],
        refs: [],
      },
      ...more,
    }) as unknown as RunResult;
  expect(keepingScore(run(20, []))).toBe(1);
  expect(keepingScore(run(20, ["doesn't match its source"]))).toBe(0.95);
  expect(keepingScore(run(20, ["wrong direction"]))).toBeNull();
  expect(keepingScore(run(9, ["no citation"]))).toBeNull();
  expect(keepingScore(run(20, [], { stoppedEarly: "time limit" }))).toBeNull();
  expect(keepingScore(run(0, []))).toBeNull();
});
