import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { charts } from "../src/app/charts.ts";
import { filingView } from "../src/app/filing.ts";
import type { SavedBrief } from "../src/app/saved.ts";
import { COMPANIES } from "../src/sec/companies.ts";
import { askAgent, secForEvals } from "./agent.ts";
import { edgarPool } from "./replay.ts";

// Writes the brief that each company's page opens with, from a real run of the agent.
// Usage: ANTHROPIC_API_KEY=... pnpm demos [MSFT AMD ...]
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) throw new Error("Set ANTHROPIC_API_KEY.");
const wanted = process.argv.slice(2).filter((arg) => arg !== "--");
const today = new Date().toISOString().slice(0, 10);
const edgarFor = edgarPool(secForEvals());
const dir = join(import.meta.dirname, "../web/public/briefs");
mkdirSync(dir, { recursive: true });

/** A saved brief is the first thing a visitor reads, so a run with a flaw in it is done again. */
const ATTEMPTS = 3;
const missing: string[] = [];

for (const company of COMPANIES.filter((c) => !wanted.length || wanted.includes(c.ticker))) {
  const edgar = edgarFor(company);
  const filing = await filingView(edgar);
  const drawn = await charts(edgar);
  if (!filing || !drawn) throw new Error(`No release for ${company.name}`);
  const owner = company.name.endsWith("s") ? `${company.name}’` : `${company.name}’s`;
  const question = `Write an earnings brief for ${owner} ${filing.period}.`;
  for (let attempt = 1; ; attempt++) {
    const { result } = await askAgent(edgarFor, question, today, { apiKey });
    const { citations, trace, stoppedEarly } = result;
    const clean = !stoppedEarly && !citations.problems.length && !citations.unknownRefs.length;
    console.log(
      `${company.ticker} attempt ${attempt}: ${citations.matched} of ${citations.numbers} numbers match, $${trace.costUsd.toFixed(3)}`,
      citations.problems,
      citations.unknownRefs,
    );
    if (clean) {
      const saved: SavedBrief = { savedOn: today, question, result, filing, charts: drawn };
      writeFileSync(join(dir, `${company.ticker}.json`), JSON.stringify(saved));
      break;
    }
    if (attempt === ATTEMPTS) {
      missing.push(company.ticker);
      break;
    }
  }
}
if (missing.length) throw new Error(`No clean brief in ${ATTEMPTS} attempts for ${missing.join(", ")}`);
