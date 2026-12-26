import { describe, expect, test } from "vitest";
import { edgarPool, replayClient } from "../evals/replay.ts";
import { COMPANIES } from "../src/sec/companies.ts";
import { Edgar } from "../src/sec/edgar.ts";
import { quarterIndex } from "../src/sec/periods.ts";
import { latestRelease } from "../src/sec/series.ts";
import { memoryStore } from "../src/sec/store.ts";
import { newReleaseNotes } from "../src/sec/watch.ts";

const amd = COMPANIES.find((c) => c.ticker === "AMD")!;
const newest = async (edgar: Edgar) => quarterIndex((await latestRelease(edgar))!.period);
/** AMD's saved filings, with the newest press release changed. */
const amdWith = (edit: (page: string) => string) => {
  const saved = replayClient();
  return new Edgar(
    amd,
    {
      text: async (url) =>
        url.includes("000000248826000188/") && /\.html?$/.test(url) ? edit(await saved.text(url)) : saved.text(url),
    },
    memoryStore(),
  );
};

describe("looking for new releases", () => {
  test("stays quiet while the saved brief is the newest", async () => {
    const edgar = edgarPool(replayClient())(amd);
    expect(await newReleaseNotes(edgar, await newest(edgar))).toEqual([]);
  });

  test("says that a newer quarter is out, and nothing else when it reads well", async () => {
    const edgar = edgarPool(replayClient())(amd);
    expect(await newReleaseNotes(edgar, (await newest(edgar)) - 1)).toEqual([
      expect.stringMatching(/is out, and the saved brief is older/),
    ]);
  });

  test("names a figure whose label has changed", async () => {
    const edgar = amdWith((page) => page.replaceAll(/embedded/gi, "Built-in"));
    const notes = await newReleaseNotes(edgar, (await newest(edgarPool(replayClient())(amd))) - 1);
    expect(notes.join("\n")).toMatch(/Embedded.*: not found/i);
  });

  test("says so when a release can't be read at all", async () => {
    const edgar = amdWith(() => "<html><p>Results are in the attached picture.</p></html>");
    const notes = await newReleaseNotes(edgar, (await newest(edgarPool(replayClient())(amd))) - 1);
    expect(notes).toEqual([expect.stringMatching(/no income statement could be read/)]);
  });
});
