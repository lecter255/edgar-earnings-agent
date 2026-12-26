import { expect, test } from "vitest";
import { type Fact, quarterlySeries } from "../src/sec/facts.ts";

const fact = (start: string, end: string, val: number, extra: Partial<Fact> = {}): Fact => ({
  start,
  end,
  val,
  accn: `${end}/${val}`,
  form: "10-Q",
  filed: end,
  ...extra,
});
const options = { fiscalYearEndMonth: 12, count: 8, additive: true };
const values = (facts: Fact[], extra = {}) => quarterlySeries(facts, { ...options, ...extra }).map((p) => p.value);

const yearToDate = [
  fact("2025-01-01", "2025-03-31", 10),
  fact("2025-01-01", "2025-06-30", 25),
  fact("2025-01-01", "2025-09-30", 45),
  fact("2025-01-01", "2025-12-31", 70, { form: "10-K" }),
];

test("finds quarters inside year-to-date totals", () => {
  const series = quarterlySeries(yearToDate, options);
  expect(series.map((p) => p.value)).toEqual([25, 20, 15, 10]);
  expect(series.map((p) => p.derived)).toEqual([true, true, true, false]);
  expect(series[0]!.accessions).toHaveLength(2);
});

test("doesn't subtract per-share amounts", () => {
  expect(values(yearToDate, { additive: false })).toEqual([10]);
});

test("uses the newest filing of a restated figure, and the older one before it was filed", () => {
  const facts = [fact("2025-01-01", "2025-03-31", 10), fact("2025-01-01", "2025-03-31", 11, { filed: "2026-04-30" })];
  expect(values(facts)).toEqual([11]);
  expect(values(facts, { asOf: "2025-12-31" })).toEqual([10]);
});

test("ignores proxy statements, which can be tagged in the wrong scale", () => {
  const facts = [...yearToDate, fact("2025-01-01", "2025-12-31", 0.07, { form: "DEF 14A", filed: "2026-04-16" })];
  expect(values(facts)[0]).toBe(25);
});
