import { expect, test } from "vitest";
import { pacificDay, type Usage, usagePage } from "../src/worker/usage.ts";

const at = Date.parse("2026-12-28T02:12:00Z");
const usage: Usage = {
  open: true,
  budget: { usd: 20, spent: 1.234, ends: "2026-12-29T04:00:00Z" },
  total: { usd: 1.734, runs: 12 },
  since: at,
  before: { usd: 1.5, runs: 9 },
  days: [{ day: "2026-12-27", usd: 0.234, briefs: 1, followUps: 1, offTopic: 1 }],
  runs: [
    { at, company: "COST", kind: "brief", model: "Claude Opus 5.6, high effort", usd: 0.18, running: false },
    { at, company: "<b>", kind: "follow-up", model: "Claude Opus 5.6, medium effort", usd: 0.05, running: true },
    { at, company: "", kind: "off topic", model: "Claude Haiku 5.5", usd: 0.0001, running: false },
  ],
};

test("a day is the owner's day", () => {
  expect(pacificDay(at)).toBe("2026-12-27");
  expect(pacificDay(Date.parse("2026-12-28T08:00:00Z"))).toBe("2026-12-28");
});

test("the page shows what is spent, what is left and what each run cost", async () => {
  const html = await usagePage(usage, []).text();
  for (const text of [
    "<mark>$1.23</mark> spent, $18.77 left",
    "until Dec 28, 8:00\u202fPM",
    "12 runs cost $1.73",
    "9 runs, no details",
    "COST, new brief",
    "&lt;$0.01",
    "running",
    "Turned away",
  ])
    expect(html.replaceAll("\u202f", " ")).toContain(text.replaceAll("\u202f", " "));
  expect(html).not.toContain("<b><b>");
});

test("spending over the budget leaves nothing, and an empty log is no table", async () => {
  const empty = { ...usage, budget: { ...usage.budget, spent: 21 }, before: { usd: 0, runs: 0 }, days: [], runs: [] };
  const html = await usagePage(empty, []).text();
  expect(html).toContain("$0.00 left");
  expect(html).toContain("No runs yet");
  expect(html).not.toContain("<table>");
});

test("each saved brief can be taken off the public list, or put back", async () => {
  const html = await usagePage(usage, [
    { ticker: "KO", name: "Coca-Cola", listed: true },
    { ticker: "COST", name: "Costco <Wholesale>", listed: false },
  ]).text();
  expect(html).toContain('value="KO"><input type="hidden" name="listed" value="false">');
  expect(html).toContain('value="COST"><input type="hidden" name="listed" value="true">');
  expect(html).not.toContain("<Wholesale>");
});
