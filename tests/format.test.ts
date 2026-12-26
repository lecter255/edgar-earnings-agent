import { expect, test } from "vitest";
import { change } from "../src/format.ts";

test.each([
  ["millions", 92_279e6, 77_673e6, "USD", 1e6, "+18.8%"],
  ["billions with one decimal, close enough for a whole percentage", 107.6e9, 51.2e9, "USD", 1e8, "+110%"],
  ["billions with one decimal, too rounded to tell", 8.2e9, 5.8e9, "USD", 1e8, null],
  ["earnings per share", 1.46, 0.75, "USD/share", 0.01, "+94.7%"],
  ["a loss a year ago", 5e6, -2e6, "USD", 1e6, null],
  ["percentages", 48, 40, "percent", 1, "+8 points"],
] as const)("change from %s", (_, now, before, unit, precision, expected) => {
  expect(change(now, before, unit, precision)).toBe(expected);
});
