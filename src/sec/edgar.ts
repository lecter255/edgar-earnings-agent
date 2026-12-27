import type { SecClient } from "./client.ts";
import { SecError } from "./client.ts";
import type { Company } from "./companies.ts";
import type { Fact } from "./facts.ts";
import type { Anchors } from "./general.ts";
import { readBlocks } from "./html.ts";
import { type Period, quarterIndex, toPeriod } from "./periods.ts";
import { type MetricValue, type PrintedRow, type Release, readRelease } from "./release.ts";
import { readSections, type SectionId, type SectionPart } from "./sections.ts";
import type { Store } from "./store.ts";
import type { Location } from "./tables.ts";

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

export interface ParsedRelease extends Omit<Release, "blocks" | "main" | "starts"> {
  /** 8-K for a press release, or 10-Q or 10-K where the company's report stands in for one. */
  form: string;
  filed: string;
  accession: string;
  url: string;
}

/** Bump when a parser changes, so stored results are read again from the filing. */
export const PARSER = "p6";
const FILINGS_FRESH_MS = 5 * 60_000;
const FACTS_FRESH_MS = 60 * 60_000;
const DAY = 86_400_000;
/** More blocks than any release has. */
const REPORT_OFFSET = 100_000;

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

/** The last six years, which is more than any answer needs. */
function recentFacts(facts: Fact[]): Fact[] {
  const recent = new Date(Date.now() - 6 * 365 * DAY).toISOString().slice(0, 10);
  return facts
    .filter((f) => f.end >= recent && /^10-[KQ]/.test(f.form))
    .map(({ start, end, val, accn, form, filed }) => ({ ...(start ? { start } : {}), end, val, accn, form, filed }));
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
    const { fiscalYearEndMonth, bestEffort } = this.company;
    const candidates = (await this.releaseFilings(asOf)).filter((f) => {
      const guess = reportedQuarter(f.filed, fiscalYearEndMonth);
      // A quarter counted in weeks can end up to a month before the calendar's does.
      return guess === quarter || (bestEffort && guess === quarter - 1);
    });
    for (const filing of candidates) {
      const release = await this.releaseIn(filing);
      if (!release || quarterIndex(release.period) !== quarter) continue;
      return bestEffort && release.statements.length < 3 ? this.withReport(release, asOf) : release;
    }
    if (!bestEffort) return null;
    return (await this.reportFor(quarter, asOf)) ?? this.taggedOnly(quarter, asOf);
  }

  /** The quarterly report itself, read like a release. It comes later and has no guidance, but every company files one. */
  private async reportFor(quarter: number, asOf?: string): Promise<ParsedRelease | null> {
    const filing = (await this.filings(asOf)).find(
      (f) => f.form === "10-Q" && quarterIndex(toPeriod(f.reportDate, 3, this.company.fiscalYearEndMonth)) === quarter,
    );
    return filing ? this.releaseIn(filing) : null;
  }

  /** An empty release for a report whose tables can't be read. The figures the company tagged in it still can. */
  private async taggedOnly(quarter: number, asOf?: string): Promise<ParsedRelease | null> {
    const periodOf = (f: Filing) => toPeriod(f.reportDate, 3, this.company.fiscalYearEndMonth);
    const filing = (await this.filings(asOf)).find(
      (f) => /^10-[KQ]$/.test(f.form) && quarterIndex(periodOf(f)) === quarter,
    );
    if (!filing) return null;
    const { form, filed, accession, url } = filing;
    const nothing = { values: [], missing: [], statements: [], guidance: [], unusual: [] };
    return { ...nothing, period: periodOf(filing), form, filed, accession, url };
  }

  /** Adds the statements a release leaves out from the quarterly report, once that's filed. */
  private async withReport(release: ParsedRelease, asOf?: string): Promise<ParsedRelease> {
    const report = await this.reportFor(quarterIndex(release.period), asOf);
    if (!report) return release;
    const added = report.statements.filter((s) => !release.statements.some((own) => own.kind === s.kind));
    const metrics = this.company.metrics.filter((m) => m.rules.some((r) => added.some((s) => s.kind === r.in)));
    const { url, filed } = report;
    // Both documents number their blocks from zero, and a row's id has to name one row.
    const moved = (at: Location) => ({ ...at, block: at.block + REPORT_OFFSET });
    const movedRow = (row: PrintedRow) => ({
      ...row,
      id: row.id.replace(/^\d+/, (block) => String(Number(block) + REPORT_OFFSET)),
    });
    return {
      ...release,
      statements: [
        ...release.statements,
        ...added.map((s) => ({ ...s, rows: s.rows.map(movedRow), report: { url, filed } })),
      ],
      values: [
        ...release.values,
        ...report.values
          .filter((v) => metrics.some((m) => m.id === v.metric))
          .map((v) => ({ ...v, at: moved(v.at), url })),
      ],
      missing: release.missing.filter((m) => !metrics.some((metric) => metric.id === m.metric)),
    };
  }

  /** The documents in a filing that may hold results, the most likely first. */
  private async documentsOf(filing: Filing): Promise<string[]> {
    if (filing.form === "10-Q") return [filing.url];
    const { cik, exhibits, bestEffort } = this.company;
    const folder = folderUrl(cik, filing.accession);
    if (bestEffort) {
      // The filing's own index says which exhibit is which. File names don't.
      const rows = readBlocks(await this.sec.text(indexUrl(cik, filing.accession)))
        .flatMap((block) => (block.kind === "table" ? block.rows : []))
        .map((row) => row.map((cell) => cell.text));
      return rows
        .flatMap((cells) => {
          const type = cells.find((text) => /^EX-99/i.test(text) && !/\.htm/i.test(text));
          const name = cells.map((text) => text.match(/^[\w.-]+\.html?\b/)?.[0]).find(Boolean);
          return type && name ? [{ type, name }] : [];
        })
        .sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }))
        .slice(0, 4)
        .map(({ name }) => `${folder}/${name}`);
    }
    const listing = JSON.parse(await this.sec.text(`${folder}/index.json`)) as {
      directory: { item: { name: string }[] };
    };
    const names = listing.directory.item.map((item) => item.name).filter((name) => /\.html?$/.test(name));
    return exhibits.flatMap((wanted) => names.filter((name) => wanted.test(name))).map((name) => `${folder}/${name}`);
  }

  /** The parsed release in an 8-K, or null when the filing has no income statement. */
  releaseIn(filing: Filing): Promise<ParsedRelease | null> {
    return this.cached(`${PARSER}/release/${filing.accession}`, Number.POSITIVE_INFINITY, async () => {
      const urls = await this.documentsOf(filing);
      if (!urls.length) return null;
      const exhibits: string[] = [];
      for (const url of urls) exhibits.push(await this.sec.text(url));
      // A page cut short in transit would otherwise be remembered as a filing without results.
      if (exhibits.some((page) => !/<\/html>|<\/document>/i.test(page.slice(-2000))))
        throw new SecError("The SEC sent an incomplete document. Try again in a minute.", 502);
      const anchors = this.company.bestEffort ? await this.anchors() : undefined;
      let read: Release;
      try {
        read = readRelease(this.company, exhibits, anchors);
      } catch {
        // An early estimate or a notice under Item 2.02 has no income statement.
        return null;
      }
      const { blocks: _, main, starts, ...release } = read;
      const about = { form: filing.form, filed: filing.filed, accession: filing.accession };
      if (!this.company.bestEffort) return { ...release, ...about, url: urls[0]! };
      // Banks often put the statements in a second exhibit, so each figure links to the one it's in.
      const url = urls[main]!;
      const linked = (value: MetricValue): MetricValue => {
        const from = urls[starts.findLastIndex((start) => start <= value.at.block)]!;
        return from === url ? value : { ...value, url: from };
      };
      return {
        ...release,
        ...about,
        url,
        values: [...release.values, ...(release.lines ?? []).flatMap((line) => line.values)].map(linked),
        // A quarterly report is full of expectations and one-time items from other periods.
        ...(filing.form === "10-Q" ? { guidance: [], unusual: [] } : {}),
      };
    });
  }

  /** What the company has tagged so far, for telling its statements apart from other tables. */
  private async anchors(): Promise<Anchors> {
    const facts = await this.allFacts();
    const of = (kind: keyof Anchors) =>
      this.company.metrics
        .filter((metric) => metric.unit === "USD" && metric.rules.some((rule) => rule.in === kind))
        .flatMap((metric) => metric.concepts ?? [])
        .flatMap((concept) => (facts[concept] ?? []).map((fact) => fact.val));
    return { income: of("income"), cashflow: of("cashflow"), balance: of("balance") };
  }

  /** One request for every concept the general instructions use, instead of one for each. */
  private async allFacts(): Promise<Record<string, Fact[]>> {
    return this.cached(`${PARSER}/facts`, FACTS_FRESH_MS, async () => {
      const cik = String(this.company.cik).padStart(10, "0");
      const concepts = this.company.metrics.flatMap((metric) => metric.concepts ?? []);
      try {
        const body = JSON.parse(await this.sec.text(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`)) as {
          facts: { "us-gaap"?: Record<string, { units: Record<string, Fact[]> }> };
        };
        const tagged = body.facts["us-gaap"] ?? {};
        return Object.fromEntries(
          concepts.map((concept) => {
            const units = tagged[concept]?.units ?? {};
            return [concept, recentFacts(units.USD ?? units["USD/shares"] ?? [])];
          }),
        );
      } catch (error) {
        if (error instanceof SecError && error.status === 404) return {};
        throw error;
      }
    });
  }

  /** Every value the company has tagged with one accounting concept, from its 10-K and 10-Q filings. */
  async facts(concept: string): Promise<Fact[]> {
    if (this.company.bestEffort) return (await this.allFacts())[concept] ?? [];
    return this.cached(`${PARSER}/facts/${concept}`, FACTS_FRESH_MS, async () => {
      const cik = String(this.company.cik).padStart(10, "0");
      try {
        const body = JSON.parse(
          await this.sec.text(`https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/us-gaap/${concept}.json`),
        ) as {
          units: Record<string, Fact[]>;
        };
        return recentFacts(Object.values(body.units)[0] ?? []);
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
