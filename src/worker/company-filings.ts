import { DurableObject } from "cloudflare:workers";
import { type Charts, charts } from "../app/charts.ts";
import { type FilingView, filingView } from "../app/filing.ts";
import { type CompanyPage, keepingScore } from "../app/saved.ts";
import { errorText } from "../mcp/server.ts";
import { COMPANIES } from "../sec/companies.ts";
import { type About, describeCompany, NoPage, unknownCompany } from "../sec/directory.ts";
import { Edgar, PARSER } from "../sec/edgar.ts";
import { generalCompany } from "../sec/general.ts";
import { runTool, type ToolName } from "../tools/tools.ts";
import type { Env } from "./env.ts";
import { secClient } from "./sec.ts";
import { sqliteStore } from "./sqlite-store.ts";

/** Class names and custom errors don't survive a call between Durable Objects, so failures travel as data. */
export type Outcome = { ok: true; json: string } | { ok: false; message: string; noPage: boolean };

const briefKey = (period: string) => `${PARSER}/brief/${period}`;

/** How long to trust what the SEC says about a company, such as when its fiscal year ends. */
const ABOUT_FRESH_MS = 7 * 86_400_000;

const nothingToRead = (name: string, cik: number) =>
  new NoPage(
    `${name} has filed no quarterly results that this app can read. Its filings are at https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=10-&owner=exclude`,
  );

/** Reads and keeps one company's filings. Parsing runs here rather than in the Worker, because the Worker's
 * free plan stops a request after 10 ms of processing and a long filing takes more. */
export class CompanyFilings extends DurableObject<Env> {
  private readonly store = sqliteStore(this.ctx.storage);
  private opening: Promise<Edgar> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("DELETE FROM entries WHERE key NOT LIKE ?", `${PARSER}/%`);
  }

  private edgar(): Promise<Edgar> {
    this.opening ??= this.open().catch((error) => {
      this.opening = null;
      throw error;
    });
    return this.opening;
  }

  private async open(): Promise<Edgar> {
    const sec = secClient(this.env);
    const ticker = this.ctx.id.name ?? "";
    const company = COMPANIES.find((c) => c.ticker === ticker) ?? generalCompany(await this.about(ticker));
    return new Edgar(company, sec, this.store);
  }

  private async about(ticker: string): Promise<About> {
    const key = `${PARSER}/about`;
    const saved = await this.store.get<About>(key);
    if (saved && Date.now() - saved.savedAt < ABOUT_FRESH_MS) return saved.value;
    const listing = await this.env.DIRECTORY.getByName("all").find(ticker);
    if (!listing) throw unknownCompany(ticker);
    const about = await describeCompany(secClient(this.env), listing);
    await this.store.put(key, about);
    return about;
  }

  private async outcome(work: () => Promise<unknown>): Promise<Outcome> {
    try {
      return { ok: true, json: JSON.stringify(await work()) };
    } catch (error) {
      return { ok: false, message: errorText(error), noPage: error instanceof NoPage };
    }
  }

  runTool(name: ToolName, input: object): Promise<Outcome> {
    return this.outcome(() => runTool(name, input as never, () => this.edgar()));
  }

  /** Null in the JSON means there's no release for that quarter. */
  filing(quarter?: number): Promise<Outcome> {
    return this.outcome(async (): Promise<FilingView | null> => filingView(await this.edgar(), quarter));
  }

  charts(quarter?: number): Promise<Outcome> {
    return this.outcome(async (): Promise<Charts | null> => charts(await this.edgar(), quarter));
  }

  /** Everything the page needs for the newest quarter, with the brief if someone has asked for one before. */
  page(): Promise<Outcome> {
    return this.outcome(async (): Promise<CompanyPage> => {
      const edgar = await this.edgar();
      const filing = await filingView(edgar);
      const drawn = filing && (await charts(edgar, filing.quarter));
      if (!filing || !drawn) throw nothingToRead(edgar.company.name, edgar.company.cik);
      const brief = await this.store.get<CompanyPage["brief"]>(briefKey(filing.period));
      return { ticker: edgar.company.ticker, filing, charts: drawn, brief: brief?.value ?? null };
    });
  }

  /** Keeps a live brief for the next reader, so each company's quarter is paid for once. */
  async keepBrief(period: string, brief: NonNullable<CompanyPage["brief"]>): Promise<void> {
    const kept = await this.store.get<NonNullable<CompanyPage["brief"]>>(briefKey(period));
    if (kept && (keepingScore(kept.value.result) ?? 0) > (keepingScore(brief.result) ?? 0)) return;
    await this.store.put(briefKey(period), brief);
  }
}
