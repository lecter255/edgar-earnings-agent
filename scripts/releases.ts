import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pacedSecClient } from "../evals/replay.ts";
import type { SavedBrief } from "../src/app/saved.ts";
import { COMPANIES } from "../src/sec/companies.ts";
import { Edgar } from "../src/sec/edgar.ts";
import { memoryStore } from "../src/sec/store.ts";
import { newReleaseNotes } from "../src/sec/watch.ts";

// Looks for earnings releases newer than the saved briefs, and for figures the parser no longer finds in them.
// Fails when a person should look, which makes GitHub send an email. Uses no model, so it costs nothing.
// Usage: SEC_CONTACT_EMAIL=you@example.com pnpm releases
const contact = process.env.SEC_CONTACT_EMAIL;
if (!contact) throw new Error("Set SEC_CONTACT_EMAIL. The SEC asks automated clients to say who they are.");
const sec = pacedSecClient(contact);
const briefs = join(import.meta.dirname, "../web/public/briefs");

for (const company of COMPANIES) {
  const { filing } = JSON.parse(readFileSync(join(briefs, `${company.ticker}.json`), "utf8")) as SavedBrief;
  const notes = await newReleaseNotes(new Edgar(company, sec, memoryStore()), filing.quarter);
  console.log(`${company.ticker}: ${notes.length ? "" : `nothing newer than ${filing.period}`}`);
  notes.forEach((note, i) => {
    console.log(`  ${i + 1}. ${note}`);
  });
  if (notes.length) process.exitCode = 1;
}
if (process.exitCode)
  console.log(
    "\nCheck the figures above in src/sec/companies.ts, then start the Evals workflow with the command demos and the tickers, and commit the new briefs.",
  );
