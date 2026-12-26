import { expect, test } from "vitest";
import { sourcesIn } from "../src/agent/citations.ts";
import { describeMarket } from "../src/market/context.ts";
import {
  bandPosition,
  type Day,
  fromYearHigh,
  moveAfter,
  rsi,
  volumeAgainstAverage,
} from "../src/market/indicators.ts";
import { COMPANIES } from "../src/sec/companies.ts";

const series = (closes: number[]): Day[] =>
  closes.map((close, i) => ({
    date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
    close,
    high: close + 1,
    volume: 100,
  }));

test("RSI matches Wilder's worked example", () => {
  // The 15 closes most textbooks use, which give 70.5, then one more day.
  const closes = [
    44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0,
  ];
  expect(rsi(series(closes.slice(0, 15)))).toBeCloseTo(70.5, 0);
  expect(rsi(series(closes))).toBeCloseTo(66.3, 0);
  expect(rsi(series(closes.slice(0, 14)))).toBeNull();
});

test("a steady climb and a flat line are the edges of RSI", () => {
  expect(rsi(series(Array.from({ length: 30 }, (_, i) => 100 + i)))).toBe(100);
  expect(rsi(series(Array(30).fill(100)))).toBe(50);
});

test("position in the bands", () => {
  // Ten closes at 9 and ten at 11: the mean is 10, the deviation 1, so the bands are 8 and 12.
  const closes = Array.from({ length: 20 }, (_, i) => (i % 2 ? 11 : 9));
  expect(bandPosition(series(closes))).toBeCloseTo(75);
});

test("distance from the year's high uses the highest price of the day", () => {
  const closes = Array(260).fill(98);
  closes[200] = 199;
  expect(fromYearHigh(series(closes))).toBeCloseTo(-51);
});

test("volume leaves the last day out of its own average", () => {
  const days = series(Array(60).fill(10));
  days.at(-1)!.volume = 150;
  expect(volumeAgainstAverage(days)).toBeCloseTo(50);
});

test("a move starts at the close on the day of the report", () => {
  const days = series([100, 110, 121, 100, 100, 100, 220]);
  expect(moveAfter(days, "2025-01-02", 1)).toBeCloseTo(10);
  expect(moveAfter(days, "2025-01-02", 5)).toBeCloseTo(100);
  expect(moveAfter(days, "2025-01-07", 1)).toBeNull();
  expect(moveAfter(days, "2024-12-01", 1)).toBeNull();
});

test("every figure can be cited", () => {
  const days = series(Array.from({ length: 300 }, (_, i) => 100 + (i % 7)));
  const result = describeMarket(COMPANIES[0]!, days, [days[250]!.date]);
  expect(sourcesIn(result).map((source) => source.ref)).toEqual([
    "MSFT.market.close",
    "MSFT.market.rsi",
    "MSFT.market.band_position",
    "MSFT.market.from_high",
    "MSFT.market.volume",
    `MSFT.market.report_${days[250]!.date}`,
  ]);
});
