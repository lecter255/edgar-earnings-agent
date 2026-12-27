import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, expect, test } from "vitest";
import { openerOf, replayClient } from "../evals/replay.ts";
import { createMcpServer, localRunner } from "../src/mcp/server.ts";

const client = new Client({ name: "test", version: "1" });

beforeAll(async () => {
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  await createMcpServer(localRunner(openerOf(replayClient()))).connect(theirs);
  await client.connect(ours);
});

async function call(name: string, input: object) {
  const result = await client.callTool({ name, arguments: input as Record<string, unknown> });
  const text = (result.content as { text: string }[])[0]!.text;
  return { failed: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
}

const metric = (release: { metrics: { ref: string }[]; computed: { ref: string }[] }, id: string) =>
  [...release.metrics, ...release.computed].find((m) => m.ref.endsWith(`.${id}`));

test("offers four read-only tools", async () => {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual([
    "find_filings",
    "get_earnings_release",
    "get_financial_series",
    "get_filing_section",
  ]);
  expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
});

test("a filing in a list can be cited", async () => {
  const { data } = await call("find_filings", { company: "MSFT", form: "10-K", limit: 1 });
  expect(data).toMatchObject({ filings: [{ ref: "MSFT.10-K.0001193125-26-323660", filed: "2026-07-29" }] });
});

test("reads a release by fiscal quarter", async () => {
  const { data } = await call("get_earnings_release", { company: "Microsoft", quarter: "Q1 FY2027" });
  expect(data).toMatchObject({ fiscal_period: "Q1 FY2027", filed: "2026-10-28" });
  expect(metric(data, "azure_revenue")).toMatchObject({
    value: "$33.165 billion",
    year_ago: "$22.384 billion",
    change: "+48.2%",
  });
});

test("finds Arista's quarterly cash flow by subtraction, and says so", async () => {
  const { data } = await call("get_earnings_release", { company: "ANET", quarter: "Q3 2026" });
  expect(metric(data, "capex")).toMatchObject({
    value: "$100.7 million",
    formula: "first 9 months less first 6 months",
  });
});

test("an as-of date hides later filings", async () => {
  const { data } = await call("get_earnings_release", { company: "NVDA", quarter: "latest", as_of: "2026-11-16" });
  expect(data.fiscal_period).toBe("Q2 FY2027");
  const later = await call("get_earnings_release", { company: "NVDA", quarter: "Q3 FY2027", as_of: "2026-11-16" });
  expect(later.failed).toBe(true);
  expect(later.text).toContain("The newest is Q2 FY2027");
});

test("a series runs oldest to newest and fills fourth quarters", async () => {
  const { data } = await call("get_financial_series", { company: "NVDA", metric: "eps_diluted", quarters: 5 });
  expect(data.points.map((p: { period: string }) => p.period)).toEqual(
    ["Q3 FY2026", "Q4 FY2026", "Q1 FY2027", "Q2 FY2027", "Q3 FY2027"].slice(-5),
  );
  expect(data.not_available).toBeUndefined();
});

test("a metric the company doesn't report explains why", async () => {
  const { failed, text } = await call("get_financial_series", { company: "META", metric: "cloud_revenue" });
  expect(failed).toBe(true);
  expect(text).toContain("Meta has no cloud segment");
});

test("a long section comes in parts with a map of headings", async () => {
  const first = await call("get_filing_section", { company: "GOOGL", form: "10-Q", section: "mdna" });
  expect(first.data.part).toBe("1 of 5");
  expect(first.data.headings_by_part["4"]).toContain("Capital Expenditures");
  const fourth = await call("get_filing_section", { company: "GOOGL", form: "10-Q", section: "mdna", part: 4 });
  expect(fourth.data.text).toMatch(/capital expenditures/i);
});

test.each([
  [
    "a company nobody has heard of",
    "get_earnings_release",
    { company: "Tesle", quarter: "latest" },
    "isn’t in the SEC’s list",
  ],
  ["an unreadable quarter", "get_earnings_release", { company: "AMD", quarter: "2026" }, "Q3 FY2026"],
  [
    "a made-up accession number",
    "get_filing_section",
    { company: "AMD", form: "10-K", section: "mdna", accession: "1" },
    "Call find_filings",
  ],
  ["input that breaks the schema", "find_filings", { company: "AMD", surprise: 1 }, "surprise"],
])("%s gets a helpful message", async (_, name, input, message) => {
  const { text } = await call(name, input);
  expect(text).toContain(message);
});
