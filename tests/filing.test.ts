import { describe, expect, test } from "vitest";
import { edgarPool, replayClient } from "../evals/replay.ts";
import { type FilingView, filingView } from "../src/app/filing.ts";
import { COMPANIES } from "../src/sec/companies.ts";
import { quarterFigures } from "../src/sec/figures.ts";
import { quarterIndex } from "../src/sec/periods.ts";
import { rowId } from "../src/sec/release.ts";

const edgarFor = edgarPool(replayClient());
const digits = (n: number) =>
  n
    .toPrecision(12)
    .replace(/[.-]/g, "")
    .replace(/^0+|0+$/g, "");

describe.each(COMPANIES)("$name", (company) => {
  const edgar = edgarFor(company);
  const views: FilingView[] = [];

  test("shows every table for every quarter since mid-2024", async () => {
    for (const filing of await edgar.releaseFilings()) {
      if (filing.filed < "2024-07-01") continue;
      const release = await edgar.releaseIn(filing);
      if (!release) continue;
      const view = (await filingView(edgar, quarterIndex(release.period)))!;
      views.push(view);
      expect(
        view.tabs.map((tab) => tab.id),
        view.period,
      ).toEqual(["key", "income", "segments", "cashflow", "balance"]);
      for (const tab of view.tabs) {
        expect(new Set(tab.rows.map((row) => row.id)).size, `${view.period} ${tab.id}`).toBe(tab.rows.length);
        expect(tab.before, `${view.period} ${tab.id}`).not.toBe("");
      }
    }
    expect(views.length).toBeGreaterThanOrEqual(10);
  });

  test("a citation leads to the printed row with its number", async () => {
    let compared = 0;
    for (const view of views) {
      const release = (await edgar.release(view.quarter))!;
      for (const figure of await quarterFigures(edgar, release)) {
        const ref = Object.keys(view.marks).find((mark) => mark.endsWith(`.${figure.id}`));
        expect(ref, `${figure.id} in ${view.period}`).toBeDefined();
        const place = view.marks[ref!]!.find((p) => figure.at && !figure.formula && p.row === rowId(figure.at));
        if (!place) {
          expect(view.marks[ref!], `${ref}`).not.toHaveLength(0);
          continue;
        }
        const row = view.tabs.find((tab) => tab.id === place.tab)!.rows.find((r) => r.id === place.row)!;
        compared++;
        expect(digits(Number(row.now.replace(/[^\d.]/g, ""))), `${ref}`).toBe(digits(Math.abs(figure.value)));
      }
    }
    expect(compared).toBeGreaterThan(50);
  });
});
