import type { Edgar } from "./edgar.ts";
import { reportedQuarter } from "./edgar.ts";
import { periodLabel, quarterIndex } from "./periods.ts";

/** Printed only in quarters when it happens, so its absence says nothing. */
const COMES_AND_GOES = new Set(["debt_issued", "stock_issued"]);

/** What a person should look at once a company has reported a quarter newer than `savedQuarter`. Empty if it hasn't.
 * A changed table layout shows up here as a figure that the quarter before still had. */
export async function newReleaseNotes(edgar: Edgar, savedQuarter: number): Promise<string[]> {
  const { fiscalYearEndMonth } = edgar.company;
  const filings = (await edgar.releaseFilings()).filter(
    (f) => reportedQuarter(f.filed, fiscalYearEndMonth) > savedQuarter,
  );
  if (!filings.length) return [];
  const newest = Math.max(...filings.map((f) => reportedQuarter(f.filed, fiscalYearEndMonth)));
  const release = await edgar.release(newest);
  if (!release) return [`${filings[0]!.url} announces results, but no income statement could be read from it.`];

  const notes = [`${periodLabel(release.period)} is out, and the saved brief is older.`];
  const before = await edgar.release(quarterIndex(release.period) - 1);
  const missedBefore = new Set(before?.missing.map((m) => m.metric));
  for (const { metric, name, reason } of release.missing) {
    if (reason === "conflicting values") notes.push(`${name}: the release shows two values that disagree.`);
    else if (!missedBefore.has(metric) && !COMES_AND_GOES.has(metric))
      notes.push(`${name}: not found, although the quarter before had it.`);
  }
  if (before?.guidance.length && !release.guidance.length)
    notes.push("Guidance: none found, although the quarter before had some.");
  return notes;
}
