import { expect, test } from "vitest";
import type { Source } from "../src/agent/citations.ts";
import { placeOf, readAnswer } from "../web/src/answer.ts";

const source = (ref: string, text: string): Source => ({ ref, name: ref, url: "https://sec", text });
const sources = [
  source("MSFT.2027Q1.capex", "$39.367 billion · +103%"),
  source("AMZN.2026Q2.capex", "$54.208 billion"),
];
const words = (pieces: { text: string }[]) => pieces.map((p) => p.text).join("");

test("the bold sentence that opens a brief is its headline, and stays a paragraph elsewhere", () => {
  const answer = "**Capital spending doubled.** [[MSFT.2027Q1.capex]]\n\n## The quarter\n- One\n- Two";
  expect(readAnswer(answer, sources, true).map((b) => b.kind)).toEqual(["headline", "heading", "list"]);
  expect(readAnswer(answer, sources, false)[0]!.kind).toBe("paragraph");
});

test("a citation at the end of a table row links the numbers in every cell", () => {
  const [table] = readAnswer(
    "| Company | Capex | Change |\n|---|---|---|\n| Microsoft | $39.4 billion | 103% [[MSFT.2027Q1.capex]] |",
    sources,
    false,
  );
  if (table?.kind !== "table") throw new Error("expected a table");
  expect(table.rows[0]!.map((cell) => cell.map((p) => [p.text, p.source?.ref]))).toEqual([
    [["Microsoft", undefined]],
    [["$39.4 billion", "MSFT.2027Q1.capex"]],
    [["103%", "MSFT.2027Q1.capex"]],
  ]);
});

test("a citation mark that is still being written stays hidden", () => {
  for (const cut of [" [", " [[", " [[MSFT.2027Q1", " [[MSFT.2027Q1.capex]"]) {
    const [block] = readAnswer(`It spent $39.4 billion${cut}`, sources, false);
    expect(block?.kind === "paragraph" && words(block.pieces)).toBe("It spent $39.4 billion");
  }
});

test("a ref leads to a quarter's filing, and one for a passage doesn't", () => {
  expect(placeOf("MSFT.2027Q1.capex")).toEqual({ ticker: "MSFT", quarter: 2027 * 4 });
  expect(placeOf("MSFT.2027Q1.10-Q.mdna.2")).toBeNull();
});
