import { DurableObject } from "cloudflare:workers";
import { SecError } from "../sec/client.ts";
import { findCompany } from "../sec/companies.ts";
import {
  findListing,
  type Listing,
  mainListing,
  readTickerList,
  searchListings,
  TICKER_LIST,
  unknownCompany,
} from "../sec/directory.ts";
import type { Env } from "./env.ts";
import { secClient } from "./sec.ts";
import { sqliteStore } from "./sqlite-store.ts";

const FRESH_MS = 24 * 3_600_000;
/** After a failed refresh, use the old list this long before trying again. */
const RETRY_MS = 10 * 60_000;

export type SavedCompany = Pick<Listing, "ticker" | "name"> & { listed: boolean };

/** The SEC's list of companies and their tickers. There is one of these for the whole app, so the list is fetched once
 * a day and searched in memory. */
export class Directory extends DurableObject<Env> {
  private readonly store = sqliteStore(this.ctx.storage);
  private loaded: { listings: Listing[]; until: number } | null = null;
  private loading: Promise<Listing[]> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS briefs (ticker TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS unlisted (ticker TEXT PRIMARY KEY);
    `);
  }

  /** Remembers that a company has a saved brief, so that the page can list it. */
  addBrief({ ticker, name }: Pick<Listing, "ticker" | "name">): void {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO briefs VALUES (?, ?)", ticker, name);
  }

  /** The best-effort companies with a saved brief. The checked ones always have one, as a file. */
  savedBriefs(): SavedCompany[] {
    return this.ctx.storage.sql
      .exec<{ ticker: string; name: string; listed: number }>(
        `SELECT ticker, name, ticker NOT IN (SELECT ticker FROM unlisted) AS listed FROM briefs
          ORDER BY name COLLATE NOCASE`,
      )
      .toArray()
      .map((company) => ({ ...company, listed: company.listed === 1 }));
  }

  /** Takes a company off the public list, or puts it back. Its page still opens for whoever looks it up. */
  setListed(ticker: string, listed: boolean): void {
    if (listed) this.ctx.storage.sql.exec("DELETE FROM unlisted WHERE ticker = ?", ticker);
    else this.ctx.storage.sql.exec("INSERT OR IGNORE INTO unlisted VALUES (?)", ticker);
  }

  private listings(): Promise<Listing[]> {
    if (this.loaded && Date.now() < this.loaded.until) return Promise.resolve(this.loaded.listings);
    this.loading ??= this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async load(): Promise<Listing[]> {
    const saved = await this.store.get<Listing[]>("listings");
    if (saved && Date.now() - saved.savedAt < FRESH_MS) {
      this.loaded = { listings: saved.value, until: saved.savedAt + FRESH_MS };
      return saved.value;
    }
    try {
      const listings = readTickerList(await secClient(this.env).text(TICKER_LIST));
      await this.store.put("listings", listings);
      this.loaded = { listings, until: Date.now() + FRESH_MS };
      return listings;
    } catch (error) {
      // A ticker list from last week still has nearly every company.
      if (!saved || !(error instanceof SecError)) throw error;
      this.loaded = { listings: saved.value, until: Date.now() + RETRY_MS };
      return saved.value;
    }
  }

  /** Null when no company goes by that name or ticker. */
  async find(query: string): Promise<Listing | null> {
    const listings = await this.listings();
    const found = findListing(listings, query);
    return found && mainListing(listings, found);
  }

  async search(query: string): Promise<Listing[]> {
    return searchListings(await this.listings(), query);
  }
}

/** The company someone means. The checked ones need no lookup. Throws `NoPage` for one nobody has heard of. */
export async function resolve(env: Env, query: string): Promise<Pick<Listing, "ticker" | "name">> {
  const found = findCompany(query) ?? (await env.DIRECTORY.getByName("all").find(query));
  if (!found) throw unknownCompany(query);
  return found;
}
