import { expect, test } from "vitest";
import { newestQuarter } from "../src/app/saved.ts";
import { quarterIndex } from "../src/sec/periods.ts";

test("the newest quarter is the latest one, and not the last by name", () => {
  const q1 = quarterIndex({ fiscalYear: 2027, fiscalQuarter: 1 });
  expect(newestQuarter(["Q4 FY2026", "Q1 FY2027", "Q3 FY2026"])).toBe(q1);
  expect(newestQuarter(["something else"])).toBeNull();
  expect(newestQuarter([])).toBeNull();
});
