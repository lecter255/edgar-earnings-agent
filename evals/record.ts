import { liveSecClient } from "../src/sec/client.ts";
import { COMPANIES } from "../src/sec/companies.ts";
import { quarterFigures } from "../src/sec/figures.ts";
import { quarterIndex } from "../src/sec/periods.ts";
import { SECTIONS } from "../src/sec/sections.ts";
import { edgarPool, replayClient } from "./replay.ts";

// Saves the SEC responses the evals need. Usage: SEC_CONTACT_EMAIL=you@example.com pnpm record
const contact = process.env.SEC_CONTACT_EMAIL;
if (!contact) throw new Error("Set SEC_CONTACT_EMAIL. The SEC asks automated clients to say who they are.");

let nextTurn = 0;
const takeTurn = async () => {
  nextTurn = Math.max(Date.now(), nextTurn + 200);
  await new Promise((done) => setTimeout(done, nextTurn - Date.now()));
};

const edgarFor = edgarPool(replayClient(liveSecClient({ contact, takeTurn })));
const QUARTERS = 10;

for (const company of COMPANIES) {
  const edgar = edgarFor(company);
  const releases = (await edgar.releaseFilings()).slice(0, QUARTERS + 2);
  const found = new Set<number>();
  for (const filing of releases) {
    const release = await edgar.releaseIn(filing);
    if (!release) continue;
    found.add(quarterIndex(release.period));
    // Working out a quarter can need another release, so this saves that one too.
    await quarterFigures(edgar, release);
  }
  for (const concept of new Set(company.metrics.flatMap((m) => m.concepts ?? []))) await edgar.facts(concept);
  const filings = await edgar.filings();
  for (const form of ["10-K", "10-Q"]) {
    const newest = filings.find((f) => f.form === form);
    for (const section of Object.keys(SECTIONS))
      if (newest) await edgar.section(newest, section as keyof typeof SECTIONS);
  }
  console.log(company.ticker, `${found.size} releases`);
}
