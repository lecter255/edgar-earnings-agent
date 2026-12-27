import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRIEF } from "../src/agent/router.ts";
import { charts } from "../src/app/charts.ts";
import { filingView } from "../src/app/filing.ts";
import { briefQuestion, isClean, type SavedBrief } from "../src/app/saved.ts";
import { COMPANIES } from "../src/sec/companies.ts";
import { openCompany as findOrOpen } from "../src/sec/directory.ts";
import { askAgent, secForEvals } from "./agent.ts";
import { edgarPool, openerOf } from "./replay.ts";

// Writes the brief that each company's page opens with, from a real run of the agent.
// Usage: ANTHROPIC_API_KEY=... pnpm demos [MSFT AMD ...]
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) throw new Error("Set ANTHROPIC_API_KEY.");
const wanted = process.argv.slice(2).filter((arg) => arg !== "--");
const today = new Date().toISOString().slice(0, 10);
const sec = secForEvals();
const edgarFor = edgarPool(sec);
const openCompany = openerOf(sec, edgarFor);
const dir = join(import.meta.dirname, "../web/public/briefs");
mkdirSync(dir, { recursive: true });

/** A saved brief is the first thing a visitor reads, so a run with a flaw in it is done again. */
const ATTEMPTS = 3;
const missing: string[] = [];

// A company without a page of its own works too, to see how a best-effort brief comes out.
const companies = wanted.length ? await Promise.all(wanted.map((ticker) => findOrOpen(ticker, sec))) : COMPANIES;
for (const company of companies) {
  const edgar = edgarFor(company);
  const filing = await filingView(edgar);
  const drawn = await charts(edgar);
  if (!filing || !drawn) throw new Error(`No release for ${company.name}`);
  const question = briefQuestion(company.name, filing.period);
  for (let attempt = 1; ; attempt++) {
    const { result } = await askAgent(openCompany, question, today, { route: BRIEF, apiKey });
    const { citations, trace } = result;
    console.log(
      `${company.ticker} attempt ${attempt}: ${citations.matched} of ${citations.numbers} numbers match, $${trace.costUsd.toFixed(3)}`,
      citations.problems,
      citations.unknownRefs,
    );
    if (isClean(result)) {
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
