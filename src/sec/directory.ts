import type { SecClient } from "./client.ts";
import { SecError } from "./client.ts";
import { COMPANIES, type Company, findCompany } from "./companies.ts";
import { generalCompany } from "./general.ts";
import { toPeriod } from "./periods.ts";

/** One company in the SEC's own list of tickers. */
export interface Listing {
  ticker: string;
  cik: number;
  name: string;
}

/** Why there's no page for a ticker, in words a reader can use. */
export class NoPage extends Error {}

export const TICKER_LIST = "https://www.sec.gov/files/company_tickers.json";

/** Names the title-casing below gets wrong. */
const NAMES: Record<string, string> = {
  JPM: "JPMorgan Chase",
  IBM: "IBM",
  T: "AT&T",
  KO: "Coca-Cola",
  HD: "Home Depot",
  GE: "GE Aerospace",
  MCD: "McDonald’s",
  UPS: "UPS",
  LOW: "Lowe’s",
  UNH: "UnitedHealth",
  PEP: "PepsiCo",
  PYPL: "PayPal",
  EBAY: "eBay",
};

/** "COCA COLA CO" and "COSTCO WHOLESALE CORP /NEW" as a person would write them. */
export function readableName(ticker: string, title: string): string {
  if (NAMES[ticker]) return NAMES[ticker];
  const short = title
    .replace(/\s*\/.*$/, "")
    .replace(/(,?\s+(inc|corp|corporation|co|company|ltd|plc|llc|n\.?v|s\.?a|& co)\b\.?)+\s*$/i, "")
    .replace(/[\s,&]+$/, "");
  // Only names written all in capitals need help. The rest are as the company spells them.
  if (/[a-z]/.test(short)) return short;
  return short
    .toLowerCase()
    .replace(/(^|[\s\-&.])([a-z])/g, (_, before, letter) => before + letter.toUpperCase())
    .replace(/\b(Of|And|The|For)\b/g, (word, _, at) => (at === 0 ? word : word.toLowerCase()))
    .replace(/\w+/g, (word) => (word.toUpperCase() === ticker ? ticker : word))
    .replace(/\b(etf|spdr|reit|usa|us)\b/gi, (word) => word.toUpperCase())
    .replace(/\b[B-DF-HJ-NP-TV-XZ]{2,3}\b/gi, (word) => word.toUpperCase());
}

/** The SEC's list, largest companies first. A company with several kinds of shares is in it once for each. */
export const readTickerList = (json: string): Listing[] =>
  Object.values(JSON.parse(json) as Record<string, { cik_str: number; ticker: string; title: string }>).map(
    ({ cik_str: cik, ticker, title }) => ({ ticker, cik, name: readableName(ticker, title) }),
  );

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[’'.]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const asTicker = (text: string) =>
  text
    .trim()
    .toUpperCase()
    .replace(/[./\s]/g, "-");

/** Listings that match what someone has typed so far, best first. */
export function searchListings(listings: Listing[], query: string, limit = 8): Listing[] {
  const ticker = asTicker(query);
  const words = plain(query);
  if (!words) return [];
  const scored: { listing: Listing; score: number; at: number }[] = [];
  const covered = new Set(COMPANIES.map((c) => c.cik));
  listings.forEach((listing, at) => {
    if (covered.has(listing.cik)) return;
    const name = plain(listing.name);
    const score =
      listing.ticker === ticker
        ? 4
        : name === words
          ? 3.5
          : name.startsWith(words)
            ? 3
            : listing.ticker.startsWith(ticker)
              ? 2
              : ` ${name}`.includes(` ${words}`)
                ? 1
                : 0;
    if (score) scored.push({ listing, score, at });
  });
  // The list runs from the largest company to the smallest, so ties go to the one people more likely mean.
  scored.sort((a, b) => b.score - a.score || a.at - b.at);
  const seen = new Set<number>();
  return scored
    .map((entry) => entry.listing)
    .filter((l) => !seen.has(l.cik) && seen.add(l.cik))
    .slice(0, limit);
}

/** The one listing a full name or ticker stands for. "Ford" is Ford Motor, and "FORD" is whoever has that ticker. */
export function findListing(listings: Listing[], query: string): Listing | null {
  const byTicker = listings.find((l) => l.ticker === asTicker(query));
  const words = plain(query);
  if (byTicker && (query === query.toUpperCase() || words.length < 3)) return byTicker;
  const named = words
    ? (listings.find((l) => plain(l.name) === words) ??
      listings.find((l) => `${plain(l.name)} `.startsWith(`${words} `)))
    : undefined;
  return named ?? byTicker ?? null;
}

interface Submissions {
  name: string;
  fiscalYearEnd: string | null;
  sicDescription: string;
  filings: { recent: { form: string[] } };
}

/** The month a fiscal year ends in. One that ends in the first days of a month belongs to the month before. */
function yearEndMonth(monthAndDay: string | null): number {
  const month = Number(monthAndDay?.slice(0, 2)) || 12;
  return Number(monthAndDay?.slice(2)) <= 10 ? ((month + 10) % 12) + 1 : month;
}

/** Home Depot calls the year that ends in January 2027 "fiscal 2026", and NVIDIA calls it "fiscal 2027". The
 * company's own annual reports say which. */
async function namesYearByItsStart(sec: SecClient, cik: number, month: number): Promise<boolean> {
  try {
    const url = `https://data.sec.gov/api/xbrl/companyconcept/CIK${String(cik).padStart(10, "0")}/us-gaap/NetIncomeLoss.json`;
    const { units } = JSON.parse(await sec.text(url)) as {
      units: Record<string, { end: string; fy: number; form: string; accn: string }[]>;
    };
    // A report also repeats earlier periods, so its own is the latest one in it.
    const own = new Map<string, { end: string; fy: number }>();
    for (const fact of units.USD ?? [])
      if (/^10-[KQ]$/.test(fact.form) && fact.end > (own.get(fact.accn)?.end ?? "")) own.set(fact.accn, fact);
    // Companies fill this in by hand and slip now and then, so the last eight reports vote.
    const votes = [...own.values()]
      .sort((a, b) => b.end.localeCompare(a.end))
      .slice(0, 8)
      .map(({ end, fy }) => fy - toPeriod(end, 3, month).fiscalYear);
    return votes.filter((gap) => gap === -1).length > votes.length / 2;
  } catch (error) {
    if (error instanceof SecError && error.status === 404) return false;
    throw error;
  }
}

/** What general reading instructions need to know about a company. Unlike the instructions, it can be stored. */
export type About = Parameters<typeof generalCompany>[0];

/** Looks up a company nobody has checked by hand. Throws `NoPage` when its filings can't make one. */
export async function describeCompany(sec: SecClient, { ticker, cik, name }: Listing): Promise<About> {
  const url = `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`;
  const about = JSON.parse(await sec.text(url)) as Submissions;
  const forms = new Set(about.filings.recent.form);
  if (!forms.has("10-Q") && !forms.has("10-K")) {
    if (forms.has("20-F") || forms.has("40-F") || forms.has("6-K"))
      throw new NoPage(
        `${name} (${ticker}) reports to the SEC as a foreign company. Its results come on Form 6-K and 20-F or 40-F, in formats this app can’t read yet.`,
      );
    throw new NoPage(
      `${name} (${ticker}) files no quarterly reports with the SEC, so there are no earnings to read. That’s usual for funds, and for companies that report only in another country.`,
    );
  }
  const month = yearEndMonth(about.fiscalYearEnd);
  return {
    ticker,
    cik,
    name,
    industry: about.sicDescription ?? "",
    fiscalYearEndMonth: (await namesYearByItsStart(sec, cik, month)) ? month + 12 : month,
  };
}

/** The listing that stands for a company, so that each company has one page however many kinds of shares it has. */
export const mainListing = (listings: Listing[], { cik }: Listing): Listing => {
  const checked = COMPANIES.find((c) => c.cik === cik);
  return checked ? { ticker: checked.ticker, cik, name: checked.name } : listings.find((l) => l.cik === cik)!;
};

export const unknownCompany = (query: string) =>
  new NoPage(
    `“${query}” isn’t in the SEC’s list of company tickers. Check the spelling. Most funds and companies that trade only outside the U.S. aren’t in it.`,
  );

/** Finds the company someone means. The checked ones need no lookup. */
export async function openCompany(query: string, sec: SecClient): Promise<Company> {
  const checked = findCompany(query);
  if (checked) return checked;
  const listings = readTickerList(await sec.text(TICKER_LIST));
  const found = findListing(listings, query);
  if (!found) throw unknownCompany(query);
  const listing = mainListing(listings, found);
  return COMPANIES.find((c) => c.cik === listing.cik) ?? generalCompany(await describeCompany(sec, listing));
}
