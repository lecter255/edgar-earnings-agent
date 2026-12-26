import type { SecClient } from "./client.ts";
import { SecError } from "./client.ts";
import type { Company } from "./companies.ts";
import type { Fact } from "./facts.ts";
import { type Cell, readBlocks } from "./html.ts";
import { type Period, quarterIndex, toPeriod } from "./periods.ts";
import { type Release, readRelease } from "./release.ts";
import { readSections, type SectionId, type SectionPart } from "./sections.ts";
import type { Store } from "./store.ts";

export interface Filing {
  form: string;
  accession: string;
  filed: string;
  /** The period a 10-K or 10-Q covers, or the date of the event for an 8-K. */
  reportDate: string;
  /** 8-K item numbers. Item 2.02 is "Results of Operations", which carries the earnings release. */
  items: string[];
  url: string;
}

export interface ParsedRelease extends Omit<Release, "blocks"> {
  /** Every table with figures for a period, as printed, by block number. */
  tables: Record<number, Cell[][]>;
  filed: string;
  accession: string;
  url: string;
}

/** Bump when a parser changes, so stored results are read again from the filing. */
export const PARSER = "p1";
const FILINGS_FRESH_MS = 5 * 60_000;
const FACTS_FRESH_MS = 60 * 60_000;
const DAY = 86_400_000;

interface Submissions {
  filings: {
    recent: Record<"accessionNumber" | "filingDate" | "reportDate" | "form" | "items" | "primaryDocument", string[]>;
  };
}

export const folderUrl = (cik: number, accession: string) =>
  `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replaceAll("-", "")}`;
export const indexUrl = (cik: number, accession: string) => `${folderUrl(cik, accession)}/${accession}-index.htm`;

/** The fiscal quarter a release filed on this day reports: the last one that had ended by then. */
export function reportedQuarter(filed: string, fiscalYearEndMonth: number): number {
  const [year, month] = filed.split("-").map(Number) as [number, number];
  // Every company covered here ends its quarters within a week of a month end.
  let monthsBack = 1;
  while ((((month - monthsBack - fiscalYearEndMonth) % 3) + 3) % 3 !== 0) monthsBack++;
  const end = new Date(Date.UTC(year, month - monthsBack, 0)).toISOString().slice(0, 10);
  return quarterIndex(toPeriod(end, 3, fiscalYearEndMonth));
}

/** Reads one company's filings: what exists, and what is in them. */
export class Edgar {
  constructor(
    readonly company: Company,
    private readonly sec: SecClient,
    private readonly store: Store,
  ) {}

  /** Reads under way, so that two questions about the same filing fetch it once. */
  private readonly reading = new Map<string, Promise<unknown>>();

  private cached<T>(key: string, freshFor: number, read: () => Promise<T>): Promise<T> {
    const underWay = this.reading.get(key) as Promise<T> | undefined;
    if (underWay) return underWay;
    const result = this.readThrough(key, freshFor, read).finally(() => this.reading.delete(key));
    this.reading.set(key, result);
    return result;
  }

  private async readThrough<T>(key: string, freshFor: number, read: () => Promise<T>): Promise<T> {
    const saved = await this.store.get<T>(key);
    if (saved && Date.now() - saved.savedAt < freshFor) return saved.value;
    try {
      const value = await read();
      await this.store.put(key, value);
      return value;
    } catch (error) {
      // An older list of filings beats none when the SEC is down.
      if (saved && error instanceof SecError) return saved.value;
      throw error;
    }
  }

  /** 10-K, 10-Q and 8-K filings, newest first, as they stood at the end of `asOf`. */
  async filings(asOf?: string): Promise<Filing[]> {
    const { cik } = this.company;
    const all = await this.cached(`${PARSER}/filings`, FILINGS_FRESH_MS, async () => {
      const url = `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`;
      const { recent } = (JSON.parse(await this.sec.text(url)) as Submissions).filings;
      const filings: Filing[] = [];
      recent.form.forEach((form, i) => {
        if (!/^(10-[KQ]|8-K)(\/A)?$/.test(form)) return;
        const accession = recent.accessionNumber[i]!;
        filings.push({
          form,
          accession,
          filed: recent.filingDate[i]!,
          reportDate: recent.reportDate[i]!,
          items: recent.items[i]!.split(",").filter(Boolean),
          url: `${folderUrl(cik, accession)}/${recent.primaryDocument[i]}`,
        });
      });
      return filings;
    });
    return asOf ? all.filter((f) => f.filed <= asOf) : all;
  }

  /** Filings that announce results. A company can file more than one in a quarter, such as an early estimate. */
  async releaseFilings(asOf?: string): Promise<Filing[]> {
    return (await this.filings(asOf)).filter((f) => f.form === "8-K" && f.items.includes("2.02"));
  }

  /** The release for one fiscal quarter (see `quarterIndex`), or null if none was filed by `asOf`. */
  async release(quarter: number, asOf?: string): Promise<ParsedRelease | null> {
    const candidates = (await this.releaseFilings(asOf)).filter(
      (f) => reportedQuarter(f.filed, this.company.fiscalYearEndMonth) === quarter,
    );
    for (const filing of candidates) {
      const release = await this.releaseIn(filing);
      if (release && quarterIndex(release.period) === quarter) return release;
    }
    return null;
  }

  /** The parsed release in an 8-K, or null when the filing has no income statement. */
  releaseIn(filing: Filing): Promise<ParsedRelease | null> {
    return this.cached(`${PARSER}/release/${filing.accession}`, Number.POSITIVE_INFINITY, async () => {
      const folder = folderUrl(this.company.cik, filing.accession);
      const listing = JSON.parse(await this.sec.text(`${folder}/index.json`)) as {
        directory: { item: { name: string }[] };
      };
      const names = listing.directory.item.map((item) => item.name).filter((name) => /\.html?$/.test(name));
      const urls = this.company.exhibits
        .flatMap((wanted) => names.filter((name) => wanted.test(name)))
        .map((name) => `${folder}/${name}`);
      if (!urls.length) return null;
      const exhibits: string[] = [];
      for (const url of urls) exhibits.push(await this.sec.text(url));
      try {
        const { blocks, ...release } = readRelease(this.company, exhibits);
        const tables: ParsedRelease["tables"] = {};
        for (const id of release.statements.flatMap((s) => s.blocks)) {
          const block = blocks[id]!;
          if (block.kind === "table") tables[id] = block.rows;
        }
        return { ...release, tables, filed: filing.filed, accession: filing.accession, url: urls[0]! };
      } catch {
        // An early estimate or a notice under Item 2.02 has no income statement.
        return null;
      }
    });
  }

  /** Every value the company has tagged with one accounting concept, from its 10-K and 10-Q filings. */
  async facts(concept: string): Promise<Fact[]> {
    return this.cached(`${PARSER}/facts/${concept}`, FACTS_FRESH_MS, async () => {
      const cik = String(this.company.cik).padStart(10, "0");
      try {
        const body = JSON.parse(
          await this.sec.text(`https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/us-gaap/${concept}.json`),
        ) as {
          units: Record<string, Fact[]>;
        };
        const facts = Object.values(body.units)[0] ?? [];
        const recent = new Date(Date.now() - 6 * 365 * DAY).toISOString().slice(0, 10);
        return facts
          .filter((f) => f.end >= recent && /^10-[KQ]/.test(f.form))
          .map(({ start, end, val, accn, form, filed }) => ({
            ...(start ? { start } : {}),
            end,
            val,
            accn,
            form,
            filed,
          }));
      } catch (error) {
        if (error instanceof SecError && error.status === 404) return [];
        throw error;
      }
    });
  }

  async section(filing: Filing, section: SectionId): Promise<SectionPart[] | null> {
    const key = (id: string) => `${PARSER}/section/${filing.accession}/${id}`;
    // One read of the document stores every section, each under its own key.
    await this.cached(key("read"), Number.POSITIVE_INFINITY, async () => {
      const sections = readSections(readBlocks(await this.sec.text(filing.url)));
      for (const [id, parts] of Object.entries(sections)) await this.store.put(key(id), parts);
      return true;
    });
    return (await this.store.get<SectionPart[]>(key(section)))?.value ?? null;
  }
}

export const quarterOf = (index: number) => ({
  fiscalYear: Math.floor(index / 4),
  fiscalQuarter: ((index % 4) + 1) as Period["fiscalQuarter"],
});
