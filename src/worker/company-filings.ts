import { DurableObject } from "cloudflare:workers";
import { type Charts, charts } from "../app/charts.ts";
import { type FilingView, filingView } from "../app/filing.ts";
import { errorText } from "../mcp/server.ts";
import { liveSecClient, SecError } from "../sec/client.ts";
import { COMPANIES } from "../sec/companies.ts";
import { Edgar, PARSER } from "../sec/edgar.ts";
import { runTool, type ToolName } from "../tools/tools.ts";
import type { Env } from "./env.ts";
import { sqliteStore } from "./sqlite-store.ts";

/** Class names and custom errors don't survive a call between Durable Objects, so failures travel as data. */
export type Outcome = { ok: true; json: string } | { ok: false; message: string };

/** Reads and keeps one company's filings. Parsing runs here rather than in the Worker, because the Worker's
 * free plan stops a request after 10 ms of processing and a long filing takes more. */
export class CompanyFilings extends DurableObject<Env> {
  private readonly edgar: Edgar;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const company = COMPANIES.find((c) => c.ticker === ctx.id.name);
    if (!company) throw new Error(`No company ${ctx.id.name}`);
    const gate = env.SEC_GATE.getByName("all");
    const takeTurn = async () => {
      const wait = await gate.reserve();
      if (wait === null)
        throw new SecError("Too many people are reading filings right now. Try again in a minute.", 429);
      if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    };
    const store = sqliteStore(ctx.storage);
    ctx.storage.sql.exec("DELETE FROM entries WHERE key NOT LIKE ?", `${PARSER}/%`);
    this.edgar = new Edgar(company, liveSecClient({ contact: env.SEC_CONTACT_EMAIL, takeTurn }), store);
  }

  private async outcome(work: () => Promise<unknown>): Promise<Outcome> {
    try {
      return { ok: true, json: JSON.stringify(await work()) };
    } catch (error) {
      return { ok: false, message: errorText(error) };
    }
  }

  runTool(name: ToolName, input: object): Promise<Outcome> {
    return this.outcome(() => runTool(name, input as never, () => this.edgar));
  }

  /** Null in the JSON means there's no release for that quarter. */
  filing(quarter?: number): Promise<Outcome> {
    return this.outcome((): Promise<FilingView | null> => filingView(this.edgar, quarter));
  }

  charts(quarter?: number): Promise<Outcome> {
    return this.outcome((): Promise<Charts | null> => charts(this.edgar, quarter));
  }
}
