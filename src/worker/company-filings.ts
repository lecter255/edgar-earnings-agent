import { DurableObject } from "cloudflare:workers";
import { type Charts, charts } from "../app/charts.ts";
import { type FilingView, filingView } from "../app/filing.ts";
import { type CompanyPage, newestQuarter, rechecked } from "../app/saved.ts";
import { LIMITS } from "../config.ts";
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

type KeptBrief = NonNullable<CompanyPage["brief"]>;

/** What someone who wants this quarter's brief should do. */
export type BriefClaim =
  | { state: "kept"; brief: KeptBrief }
  /** Nobody has written it, and now it's theirs to write. */
  | { state: "yours"; period: string }
  | { state: "being written" }
  | { state: "gave up" };

/** Without the parser's version, because a new parser is no reason to pay for the same brief again. */
const briefKey = (period: string) => `brief/${period}`;

/** A writer that was cut off never says so. After this long, someone else may write. */
const CLAIM_MS = LIMITS.runMs + 30_000;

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
  /** Saves telling the list again each time someone opens the page. */
  private isListed = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const { sql } = ctx.storage;
    // Briefs used to be kept under the parser's version.
    sql.exec("UPDATE OR REPLACE entries SET key = substr(key, instr(key, '/') + 1) WHERE key LIKE 'p%/brief/%'");
    sql.exec("DELETE FROM entries WHERE key NOT LIKE ? AND key NOT LIKE 'brief/%'", `${PARSER}/%`);
    sql.exec(
      "CREATE TABLE IF NOT EXISTS claims (period TEXT PRIMARY KEY, until INTEGER NOT NULL, tries INTEGER NOT NULL, first_try INTEGER NOT NULL)",
    );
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

  /** Everything the page needs for the newest quarter. If only an older one has a brief, it shows that one and names the
   * newest, because a new brief costs money and the old one is already there. `newest` asks for the newest anyway. */
  page(newest = false): Promise<Outcome> {
    return this.outcome(async (): Promise<CompanyPage> => {
      const edgar = await this.edgar();
      const latest = await filingView(edgar);
      if (!latest) throw nothingToRead(edgar.company.name, edgar.company.cik);
      const page = await this.pageFor(edgar, latest);
      if (!page) throw nothingToRead(edgar.company.name, edgar.company.cik);
      if (page.brief || newest) return page;
      const quarter = newestQuarter(this.briefPeriods());
      const older = quarter !== null && quarter < latest.quarter ? await filingView(edgar, quarter) : null;
      const olderPage = older && (await this.pageFor(edgar, older));
      return olderPage?.brief ? { ...olderPage, newer: latest.period } : page;
    });
  }

  private async pageFor(edgar: Edgar, filing: FilingView): Promise<CompanyPage | null> {
    const drawn = await charts(edgar, filing.quarter);
    if (!drawn) return null;
    const brief = await this.store.get<KeptBrief>(briefKey(filing.period));
    const { ticker } = edgar.company;
    // Briefs from before the list existed get onto it the first time someone opens them.
    if (brief) this.ctx.waitUntil(this.list(ticker, filing.company));
    return { ticker, filing, charts: drawn, brief: brief && rechecked(brief.value) };
  }

  private briefPeriods(): string[] {
    return this.ctx.storage.sql
      .exec<{ key: string }>("SELECT DISTINCT key FROM entries WHERE key LIKE 'brief/%'")
      .toArray()
      .map(({ key }) => key.slice("brief/".length));
  }

  private async list(ticker: string, name: string): Promise<void> {
    if (this.isListed) return;
    this.isListed = true;
    await this.env.DIRECTORY.getByName("all")
      .addBrief({ ticker, name })
      .catch((error: unknown) => {
        this.isListed = false;
        console.error("The list of saved briefs didn’t take", ticker, error);
      });
  }

  /** Decides who writes the newest quarter's brief, so that two readers who ask at once don't both pay for it.
   * The quarter comes from the filings and not from the request, which could name any number of old ones. */
  claimBrief(): Promise<Outcome> {
    return this.outcome(async (): Promise<BriefClaim> => {
      const edgar = await this.edgar();
      const filing = await filingView(edgar);
      if (!filing) throw nothingToRead(edgar.company.name, edgar.company.cik);
      const { period } = filing;
      const kept = await this.store.get<KeptBrief>(briefKey(period));
      if (kept) return { state: "kept", brief: rechecked(kept.value) };
      return this.claim(period);
    });
  }

  /** Doesn't wait for anything, so no other request can come in between. */
  private claim(period: string): BriefClaim {
    const { sql } = this.ctx.storage;
    const now = Date.now();
    const [last] = sql
      .exec<{ until: number; tries: number; first_try: number }>("SELECT * FROM claims WHERE period = ?", period)
      .toArray();
    if (last && last.until > now) return { state: "being written" };
    const sameDay = last !== undefined && now - last.first_try < 86_400_000;
    if (sameDay && last.tries >= LIMITS.briefTriesPerDay) return { state: "gave up" };
    sql.exec(
      "INSERT OR REPLACE INTO claims VALUES (?, ?, ?, ?)",
      period,
      now + CLAIM_MS,
      sameDay ? last.tries + 1 : 1,
      sameDay ? last.first_try : now,
    );
    return { state: "yours", period };
  }

  /** Lets someone else write the brief. A try that never reached Claude doesn't count. */
  releaseBrief(period: string, counts: boolean): void {
    this.ctx.storage.sql.exec(
      "UPDATE claims SET until = 0, tries = tries - ? WHERE period = ?",
      counts ? 0 : 1,
      period,
    );
  }

  /** Keeps a live brief for every later reader, so each company's quarter is paid for once. */
  async keepBrief(period: string, brief: KeptBrief): Promise<void> {
    await this.store.put(briefKey(period), brief);
    this.ctx.storage.sql.exec("DELETE FROM claims WHERE period = ?", period);
    const { company } = await this.edgar();
    await this.list(company.ticker, company.name);
  }
}
