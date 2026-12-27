import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { SecClient } from "../src/sec/client.ts";
import { liveSecClient, SecError } from "../src/sec/client.ts";
import type { Company } from "../src/sec/companies.ts";
import { openCompany } from "../src/sec/directory.ts";
import { Edgar } from "../src/sec/edgar.ts";
import { memoryStore } from "../src/sec/store.ts";
import type { EdgarFor } from "../src/tools/tools.ts";

const RECORDED = join(import.meta.dirname, "recorded");
const MISSING = "404";

const fileFor = (url: string) => join(RECORDED, `${new URL(url).pathname.slice(1)}.gz`);

/** The SEC itself, at no more than five requests a second. */
export function pacedSecClient(contact: string): SecClient {
  let nextTurn = 0;
  const takeTurn = async () => {
    nextTurn = Math.max(Date.now(), nextTurn + 200);
    await new Promise((done) => setTimeout(done, nextTurn - Date.now()));
  };
  return liveSecClient({ contact, takeTurn });
}

/** Answers from saved SEC responses, so tests and evals see the same filings every time. Given a live client,
 * it saves what isn't there yet. */
export function replayClient(live?: SecClient): SecClient {
  return {
    async text(url) {
      const file = fileFor(url);
      if (existsSync(file)) {
        const saved = gunzipSync(readFileSync(file)).toString("utf8");
        if (saved === MISSING) throw new SecError("The SEC has no document at that address.", 404);
        return saved;
      }
      if (!live) throw new SecError(`Not recorded: ${url}. Run pnpm record.`, 0);
      let body: string;
      try {
        body = await live.text(url);
      } catch (error) {
        if (!(error instanceof SecError) || error.status !== 404) throw error;
        body = MISSING;
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, gzipSync(body, { level: 9 }));
      if (body === MISSING) throw new SecError("The SEC has no document at that address.", 404);
      return body;
    },
  };
}

/** One reader per company, each with its own store, as in production. */
export function edgarPool(sec: SecClient): (company: Company) => Edgar {
  const pool = new Map<string, Edgar>();
  return (company: Company) => {
    let edgar = pool.get(company.ticker);
    if (!edgar) {
      edgar = new Edgar(company, sec, memoryStore());
      pool.set(company.ticker, edgar);
    }
    return edgar;
  };
}

/** Opens whichever company the agent names, as in production. */
export const openerOf =
  (sec: SecClient, edgarFor = edgarPool(sec)): EdgarFor =>
  async (company) =>
    edgarFor(await openCompany(company, sec));
