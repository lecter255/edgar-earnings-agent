import { expect, test } from "vitest";
import {
  checkCitations,
  linkNumbers,
  quantitiesIn,
  type Source,
  shareScale,
  sourcesIn,
} from "../src/agent/citations.ts";

const sources: Source[] = [
  {
    ref: "MSFT.2027Q1.azure_revenue",
    name: "Azure revenue",
    url: "https://sec",
    text: "$33.165 billion · $22.384 billion · +48.2%",
  },
  {
    ref: "META.2026Q3.guidance.1",
    name: "Guidance",
    url: "https://sec",
    text: "capital expenditures in the range of $135-145 billion",
  },
];
const check = (answer: string) => checkCitations(answer, sources);

test.each([
  ["$33.2 billion", [33.2e9]],
  ["$1,234 million", [1234e6]],
  ["$135-145 billion", [135e9, 145e9]],
  ["$240.0 billion and $247.0 billion", [240e9, 247e9]],
  ["$5 billion and 12%", [5e9, 12]],
  ["between 71.0% and 72.0%", [71, 72]],
  ["10 to 12%", [10, 12]],
  ["in fiscal 2026 and 12%", [12]],
  ["$2.70 a share", [2.7]],
  ["up 4.2 percentage points", [4.2]],
  ["nearly 400 basis points higher", [4]],
  ["fell 27% in 3 quarters", [27]],
])("finds the numbers in “%s”", (text, values) => {
  expect(quantitiesIn(text).map((q) => Number(q.value.toPrecision(12)))).toEqual(values);
});

test("accepts a cited number that rounds to its source", () => {
  expect(check("Azure rose 48% to $33.2 billion [[MSFT.2027Q1.azure_revenue]].")).toMatchObject({
    numbers: 2,
    matched: 2,
    problems: [],
  });
});

test("catches a number that doesn't match, one without a citation, and a made-up ref", () => {
  const result = check(
    "Azure made $35 billion [[MSFT.2027Q1.azure_revenue]]. Meta made $60 billion. Ads grew [[META.2026Q3.ads]].",
  );
  expect(result.problems).toEqual([
    { number: "$35 billion", problem: "doesn't match its source" },
    { number: "$60 billion", problem: "no citation" },
  ]);
  expect(result.unknownRefs).toEqual(["META.2026Q3.ads"]);
});

test("a citation covers its own sentence, not the next one", () => {
  expect(check("Azure made $33.2 billion [[MSFT.2027Q1.azure_revenue]]. It grew 48.2%.").problems).toHaveLength(1);
});

test("a citation covers its table row", () => {
  expect(check("| Azure | $33.2 billion | +48.2% | [[MSFT.2027Q1.azure_revenue]] |").matched).toBe(2);
});

test("collects refs from anywhere in a tool result, with the nearest link", () => {
  const found = sourcesIn({
    source_url: "https://a",
    metrics: [{ ref: "x", name: "X", value: "$1", note: "n" }],
    points: [{ ref: "y", value: "$2", source_url: "https://b" }],
  });
  expect(found.map((s) => [s.ref, s.url])).toEqual([
    ["x", "https://a"],
    ["y", "https://b"],
  ]);
});

test("puts each link on the number it supports and hides the marks", () => {
  const line =
    "Azure rose 48% to $33.2 billion [[MSFT.2027Q1.azure_revenue]]. Demand was strong [[META.2026Q3.guidance.1]].";
  expect(linkNumbers(line, sources).map((p) => [p.text, p.source?.ref])).toEqual([
    ["Azure rose ", undefined],
    ["48%", "MSFT.2027Q1.azure_revenue"],
    [" to ", undefined],
    ["$33.2 billion", "MSFT.2027Q1.azure_revenue"],
    [".", undefined],
    [" ", undefined],
    ["Demand was strong.", undefined],
    ["", "META.2026Q3.guidance.1"],
  ]);
});

test("keeps a sign in the link", () => {
  const pieces = linkNumbers("| +48.2% | from 40-48.2% | [[MSFT.2027Q1.azure_revenue]]", sources);
  expect(pieces.filter((piece) => piece.source).map((piece) => piece.text)[0]).toBe("+48.2%");
});

test("a number repeated from the question needs no citation", () => {
  const check = checkCitations("I can't say how to invest $20,000. It fell 5%.", [], "Should I invest $20,000?");
  expect(check.problems).toEqual([{ number: "5%", problem: "no citation" }]);
});

test("reads amounts in a passage's tables at the scale the table gives", () => {
  const passage: Source = {
    ref: "GOOGL.2026Q3.10-Q.mdna.3",
    name: "MD&A",
    url: null,
    text: "Other income (in millions):\nGain (loss) on equity securities, net | 10,734 | (8,664) | 21,778\nTotal | $12,759 | $(8,221)",
  };
  const answer = "It lost $8.7 billion, against a gain of $10.7 billion [[GOOGL.2026Q3.10-Q.mdna.3]].";
  expect(checkCitations(answer, [passage]).problems).toEqual([]);
  expect(checkCitations("It lost $9.7 billion [[GOOGL.2026Q3.10-Q.mdna.3]].", [passage]).problems).toHaveLength(1);
});

test("reads a table's percentages where only the first row prints the sign", () => {
  const passage: Source = {
    ref: "KO.2026Q3.10-Q.mdna.2",
    name: "MD&A",
    url: null,
    text: "Volume | Price | Total\nConsolidated | 7% | (1)% | 6%\nLatin America | 8 | 17 | 25\n\nEmployees | 41",
  };
  const cite = "[[KO.2026Q3.10-Q.mdna.2]]";
  expect(checkCitations(`Latin America grew 25%, and price added 17 points ${cite}.`, [passage]).problems).toEqual([]);
  expect(checkCitations(`It fell 41% ${cite}.`, [passage]).problems).toHaveLength(1);
});

test("a number needs its citation once per line", () => {
  const sources: Source[] = [
    { ref: "A.capex", name: "Capex", url: null, text: "$21.383 billion" },
    { ref: "A.leases", name: "Leases", url: null, text: "$754 million" },
  ];
  const line =
    "It spent $21.4 billion [[A.capex]]. Leases added $754 million, for more than $21.4 billion [[A.leases]].";
  expect(checkCitations(line, sources).problems).toEqual([]);
  expect(checkCitations(line.replace(" [[A.capex]]. ", " [[A.capex]].\n"), sources).problems).toHaveLength(1);
});

test("reads a loss printed in parentheses, and doesn't take a period for a percentage", () => {
  expect(quantitiesIn("$10.2 billion and $(703) million").map((q) => q.value)).toEqual([10.2e9, 703e6]);
  expect(quantitiesIn("from 39% in FY2025 to 48%").map((q) => q.value)).toEqual([39, 48]);
  expect(quantitiesIn("from 60.2% in Q2 to 58.5%").map((q) => q.value)).toEqual([60.2, 58.5]);
});

const [azure, cash] = sourcesIn([
  { ref: "M.azure", name: "Azure", value: "$33.165 billion", year_ago: "$22.384 billion", change: "+48.2%" },
  { ref: "A.fcf", name: "Free cash flow", value: "-$34.837 billion", year_ago: "$430 million" },
]) as [Source, Source];

test.each([
  ["Azure revenue fell 48.2% [[M.azure]].", "wrong direction"],
  ["Azure revenue was -48.2% [[M.azure]].", "wrong direction"],
  ["Azure revenue was $22.4 billion [[M.azure]].", "year-ago figure"],
  ["Free cash flow was $34.8 billion [[A.fcf]].", "wrong sign"],
  ["Azure brought in 50 billion dollars [[M.azure]].", "doesn't match its source"],
  ["Azure brought in 33.2 billion dollars.", "no citation"],
])("catches a real number used wrongly: “%s”", (answer, problem) => {
  expect(checkCitations(answer, [azure, cash]).problems.map((p) => p.problem)).toEqual([problem]);
});

test.each([
  "Azure revenue rose 48.2% to $33.2 billion, from $22.4 billion [[M.azure]].",
  "Azure revenue, up 48.2%, was $33.2 billion [[M.azure]].",
  "Growth slowed to 48.2% [[M.azure]].",
  "Free cash flow was negative $34.8 billion, against $430 million a year earlier [[A.fcf]].",
  "| Free cash flow | -$34.8 billion | $430 million | [[A.fcf]] |",
])("accepts “%s”", (answer) => {
  expect(checkCitations(answer, [azure, cash]).problems).toEqual([]);
});

test("a repeated number needs its own citation when it says something new", () => {
  const line = "Azure brought in $33.2 billion [[M.azure]]. Capital spending was also $33.2 billion.";
  expect(checkCitations(line, [azure]).problems).toHaveLength(1);
});

test("doesn't take a year that heads a column for an amount", () => {
  const text = "in billions\nCosts | 2026 | 2025\nR&D | 20.1 | 15.2";
  const passage: Source = { ref: "P", name: "10-Q", url: null, text };
  expect(checkCitations("It cost $2,026 billion [[P]].", [passage]).matched).toBe(0);
});

test("amounts take their scale from the top of the filing, in every part of it", () => {
  const url = "https://sec/10-q";
  const part = (n: number, text: string) => ({ ref: `COST.2027Q1.10-Q.mdna.${n}`, name: "Discussion", url, text });
  const sources = [
    part(1, "1 of 2 · (amounts in millions, except per share data)\n\nOverview"),
    part(
      2,
      "we received $289 in refunds, seven basis points, and expect interest to fall by $420 to $470, or $1.25 per share",
    ),
  ];
  const answer =
    "Refunds were $289 million, or 0.07 points, and interest falls $420 million to $470 million, $1.25 a share [[COST.2027Q1.10-Q.mdna.2]].";
  expect(checkCitations(answer, shareScale(sources)).problems).toEqual([]);
  // Another filing says nothing about this one.
  const elsewhere = [{ ...sources[0]!, url: "https://sec/other" }, sources[1]!];
  expect(checkCitations(answer, shareScale(elsewhere)).problems.length).toBeGreaterThan(0);
  expect(checkCitations("Refunds were $290 million [[COST.2027Q1.10-Q.mdna.2]].", shareScale(sources)).matched).toBe(0);
});
