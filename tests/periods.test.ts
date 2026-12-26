import { expect, test } from "vitest";
import { reportedQuarter } from "../src/sec/edgar.ts";
import { periodLabel, quarterIndex, readPeriod, toPeriod } from "../src/sec/periods.ts";

test.each([
  ["Microsoft's June year end", "2026-09-30", 3, 6, "Q1 FY2027"],
  ["NVIDIA's January year end", "2026-10-25", 3, 1, "Q3 FY2027"],
  ["NVIDIA's fourth quarter", "2026-01-25", 3, 1, "Q4 FY2026"],
  ["a 53-week year that runs into the next month", "2022-01-01", 3, 12, "Q4 FY2021"],
  ["a full year", "2025-12-31", 12, 12, "FY2025"],
  ["a year-to-date total", "2026-09-30", 9, 12, "first 9 months of FY2026"],
] as const)("places %s", (_, end, months, yearEnd, label) => {
  expect(periodLabel(toPeriod(end, months, yearEnd))).toBe(label);
});

test.each([
  ["Three Months Ended September 30, 2026", 12, "Q3 FY2026"],
  ["Q2 FY27", 1, "Q2 FY2027"],
  ["Q3'26", 12, "Q3 FY2026"],
  ["Quarter Ended June 30, 2026", 12, "Q2 FY2026"],
  ["Nine Months Ended October 26, 2025", 1, "first 9 months of FY2026"],
])("reads the heading “%s”", (heading, yearEnd, label) => {
  expect(periodLabel(readPeriod(heading, yearEnd)!)).toBe(label);
});

test.each(["Y/Y % Change", "Twelve Months Ended September 30, 2026", "Constant Currency Impact"])(
  "skips “%s”",
  (heading) => {
    expect(readPeriod(heading, 12)).toBeNull();
  },
);

test.each([
  ["2026-10-28", 6, 2027, 1],
  ["2026-11-17", 1, 2027, 3],
  ["2026-02-25", 1, 2026, 4],
  ["2026-10-21", 12, 2026, 3],
])("knows a release filed %s reports the quarter before it", (filed, yearEnd, fiscalYear, fiscalQuarter) => {
  expect(reportedQuarter(filed, yearEnd)).toBe(quarterIndex({ fiscalYear, fiscalQuarter: fiscalQuarter as 1 }));
});
