import { z } from "zod";
import { COMPANIES, type Company, findCompany, type Metric } from "../sec/companies.ts";
import { type Edgar, type Filing, indexUrl, quarterOf } from "../sec/edgar.ts";
import { type Fact, quarterlySeries, type SeriesPoint } from "../sec/facts.ts";
import { computedMetrics, type Figure, formulaOf, quarterFigures } from "../sec/figures.ts";
import { periodLabel, quarterIndex, toPeriod } from "../sec/periods.ts";
import { SECTIONS, type SectionId } from "../sec/sections.ts";
import { change, display } from "./format.ts";

/** A mistake the caller can fix. The message says how. */
export class ToolError extends Error {}

const TICKERS = COMPANIES.map((c) => c.ticker).join(", ");

const company = z.string().max(60).describe(`Company name or ticker. Covered: ${TICKERS}.`);
const asOf = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .optional()
  .describe("Only use filings made on or before this date (YYYY-MM-DD). Leave out for today.");
const quarter = z
  .string()
  .max(20)
  .describe(
    '"latest", or a quarter in the company’s own fiscal calendar such as "Q3 FY2026". Microsoft’s fiscal year ends in June and NVIDIA’s in January.',
  );

const metricIds = [...new Set(COMPANIES.flatMap((c) => [...c.metrics, ...computedMetrics(c)].map((m) => m.id)))] as [
  string,
  ...string[],
];

export const TOOLS = {
  find_filings: {
    title: "Find filings",
    description:
      "Lists a company’s SEC filings, newest first, with dates and links. Use it to check what has been filed or when. For the numbers in an earnings release, call get_earnings_release directly.",
    input: z.strictObject({
      company,
      form: z
        .enum(["10-K", "10-Q", "8-K", "earnings_release"])
        .optional()
        .describe("Leave out for all of them. earnings_release means 8-Ks that announce results."),
      limit: z.int().optional().describe("How many to list, 1 to 20. Default 8."),
      as_of: asOf,
    }),
  },
  get_earnings_release: {
    title: "Read an earnings release",
    description:
      "Reads the numbers from one quarter’s earnings release: totals, segments, cash flow, capital spending, year-over-year changes, margins, and any guidance sentences the company printed. This is the first source to have a new quarter’s numbers. It also lists what the release doesn’t give.",
    input: z.strictObject({ company, quarter, as_of: asOf }),
  },
  get_financial_series: {
    title: "Get a metric over time",
    description:
      "Gives one metric for the last several quarters with year-over-year changes, oldest first. Use it for trends. Each company has only some of the metrics, and an unknown one returns the list it does have.",
    input: z.strictObject({
      company,
      metric: z.enum(metricIds),
      quarters: z.int().optional().describe("How many quarters, 1 to 12. Default 8."),
      as_of: asOf,
    }),
  },
  get_filing_section: {
    title: "Read a filing section",
    description:
      "Reads the text of a 10-K or 10-Q section, for explanations that numbers don’t give: why something changed, risks, commitments, legal matters. Sections come in parts. The first part also lists the headings in every part, so you can go straight to the one you need.",
    input: z.strictObject({
      company,
      form: z.enum(["10-K", "10-Q"]),
      section: z.enum(Object.keys(SECTIONS) as [SectionId, ...SectionId[]]),
      part: z.int().optional().describe("Which part to read, from 1. Default 1."),
      accession: z
        .string()
        .max(25)
        .optional()
        .describe("A specific filing from find_filings. Leave out for the newest."),
      as_of: asOf,
    }),
  },
} as const;

export type ToolName = keyof typeof TOOLS;
export type ToolInput<T extends ToolName> = z.infer<(typeof TOOLS)[T]["input"]>;
export type EdgarFor = (company: Company) => Edgar;

export const isToolName = (name: string): name is ToolName => Object.hasOwn(TOOLS, name);

export function requireCompany(query: string): Company {
  const found = findCompany(query);
  if (!found)
    throw new ToolError(
      `“${query}” isn’t covered. This app covers ${COMPANIES.map((c) => `${c.name} (${c.ticker})`).join(", ")}.`,
    );
  return found;
}

const clamp = (value: number | undefined, fallback: number, max: number) =>
  Math.min(max, Math.max(1, value ?? fallback));

/** The short id a citation uses, such as MSFT.2027Q1.revenue. */
export const refFor = (ticker: string, quarterNumber: number, id: string) => {
  const { fiscalYear, fiscalQuarter } = quarterOf(quarterNumber);
  return `${ticker}.${fiscalYear}Q${fiscalQuarter}.${id}`;
};

const label = (quarterNumber: number) => periodLabel({ ...quarterOf(quarterNumber), months: 3, end: null });

async function findFilings(edgar: Edgar, input: ToolInput<"find_filings">) {
  const { ticker, name, fiscalYearEndMonth } = edgar.company;
  const all =
    input.form === "earnings_release" ? await edgar.releaseFilings(input.as_of) : await edgar.filings(input.as_of);
  const wanted = input.form && input.form !== "earnings_release" ? all.filter((f) => f.form === input.form) : all;
  return {
    company: `${name} (${ticker})`,
    filings: wanted.slice(0, clamp(input.limit, 8, 20)).map((f) => ({
      form: f.form,
      accession: f.accession,
      filed: f.filed,
      ...(f.form.startsWith("10-")
        ? {
            period: periodLabel(toPeriod(f.reportDate, f.form.startsWith("10-K") ? 12 : 3, fiscalYearEndMonth)),
            period_end: f.reportDate,
          }
        : {}),
      ...(f.items.includes("2.02") ? { announces_results: true } : {}),
      source_url: f.url,
    })),
    more: wanted.length > clamp(input.limit, 8, 20),
  };
}

/** The newest quarter with a readable release. Companies sometimes file an early estimate first. */
async function latestRelease(edgar: Edgar, asOfDate?: string) {
  const [newest] = await edgar.releaseFilings(asOfDate);
  if (!newest)
    throw new ToolError(`No earnings release found for ${edgar.company.name}${asOfDate ? ` by ${asOfDate}` : ""}.`);
  const index = quarterIndex(toPeriod(newest.filed, 3, edgar.company.fiscalYearEndMonth));
  for (let back = 0; back < 4; back++) {
    const release = await edgar.release(index - back, asOfDate);
    if (release) return release;
  }
  throw new ToolError(`Couldn’t read a recent earnings release for ${edgar.company.name}.`);
}

function parseQuarter(text: string): number | "latest" {
  if (/latest|newest|last|recent/i.test(text)) return "latest";
  const match = text.match(/q([1-4])\D*((?:20)?\d\d)\b/i) ?? text.match(/(20\d\d)\D*q([1-4])/i);
  if (!match) throw new ToolError(`Couldn’t read “${text}” as a quarter. Use "latest" or a form like "Q3 FY2026".`);
  const quarterFirst = /^q/i.test(match[0]);
  const year = Number(quarterFirst ? match[2] : match[1]);
  const number = Number(quarterFirst ? match[1] : match[2]);
  return (year < 100 ? 2000 + year : year) * 4 + number - 1;
}

const describe = (ticker: string, quarterNumber: number, f: Figure) => ({
  ref: refFor(ticker, quarterNumber, f.id),
  name: f.name,
  value: display(f.value, f.unit, f.precision),
  ...(f.before
    ? {
        [f.before.label]: display(f.before.value, f.unit, f.precision),
        ...(f.before.label === "year_ago"
          ? { change: change(f.value, f.before.value, f.unit) ?? "not meaningful" }
          : {}),
      }
    : {}),
  ...(f.yearToDate === null ? {} : { fiscal_year_to_date: display(f.yearToDate, f.unit, f.precision) }),
  ...(f.formula ? { formula: f.formula } : {}),
  ...(f.note ? { note: f.note } : {}),
});

async function getEarningsRelease(edgar: Edgar, input: ToolInput<"get_earnings_release">) {
  const { ticker, name, notReported, segments } = edgar.company;
  const wanted = parseQuarter(input.quarter);
  const release =
    wanted === "latest" ? await latestRelease(edgar, input.as_of) : await edgar.release(wanted, input.as_of);
  if (!release) {
    const latest = await latestRelease(edgar, input.as_of);
    throw new ToolError(
      `No earnings release for ${label(wanted as number)} was found${input.as_of ? ` by ${input.as_of}` : ""}. The newest is ${periodLabel(latest.period)}, filed ${latest.filed}.`,
    );
  }
  const index = quarterIndex(release.period);
  const figures = await quarterFigures(edgar, release, input.as_of);
  // Segments the company has renamed or not created yet aren't gaps, as long as it reports others.
  const otherSegments = segments
    .filter((id) => !figures.some((f) => f.id === id))
    .map((id) => id.replace(/_revenue$/, ""));
  const missing = release.missing.filter(
    (m) => !figures.some((f) => f.id === m.metric) && !otherSegments.some((s) => m.metric.startsWith(`${s}_`)),
  );
  return {
    company: `${name} (${ticker})`,
    fiscal_period: periodLabel(release.period),
    period_end: release.period.end,
    filed: release.filed,
    source_url: release.url,
    metrics: figures
      .filter((f) => !computedMetrics(edgar.company).some((c) => c.id === f.id))
      .map((f) => describe(ticker, index, f)),
    computed: figures
      .filter((f) => computedMetrics(edgar.company).some((c) => c.id === f.id))
      .map((f) => describe(ticker, index, f)),
    guidance: release.guidance.length
      ? release.guidance.map((text, i) => ({ ref: refFor(ticker, index, `guidance.${i + 1}`), text }))
      : "The release gives no guidance figures. Guidance given on the earnings call isn’t filed with the SEC.",
    not_in_this_release: missing.map((m) =>
      m.reason === "not found" ? m.name : `${m.name} (the release shows two different values)`,
    ),
    about_this_company: notReported.map((n) => `${n.topic}: ${n.note}`),
  };
}

interface Point {
  quarter: number;
  value: number;
  precision: number;
  before: number | null;
  url: string;
  derived: boolean;
}

/** The SEC's data API is one request for years of history, but it has whole-company figures only, and only
 * once the 10-Q is filed. */
async function pointsFromFacts(edgar: Edgar, metric: Metric, count: number, asOfDate?: string): Promise<Point[]> {
  if (!metric.concepts) return [];
  const byConcept: Fact[][] = [];
  for (const concept of metric.concepts) byConcept.push(await edgar.facts(concept));
  const options = {
    fiscalYearEndMonth: edgar.company.fiscalYearEndMonth,
    count: count + 5,
    additive: metric.unit === "USD",
    ...(asOfDate ? { asOf: asOfDate } : {}),
  };
  // Companies switch concepts now and then. The first in the list to have a quarter supplies it.
  const points = new Map<number, SeriesPoint>();
  for (const facts of byConcept) {
    for (const point of quarterlySeries(facts, options)) {
      const index = quarterIndex(point.period);
      if (!points.has(index)) points.set(index, point);
    }
  }
  return [...points].map(([index, point]) => ({
    quarter: index,
    value: point.value,
    precision: metric.unit === "USD" ? 1e6 : 0.01,
    before: points.get(index - 4)?.value ?? null,
    url: indexUrl(edgar.company.cik, point.accessions[0]!),
    derived: point.derived,
  }));
}

async function getFinancialSeries(edgar: Edgar, input: ToolInput<"get_financial_series">) {
  const { company: about } = edgar;
  const metric = about.metrics.find((m) => m.id === input.metric);
  const computed = computedMetrics(about).find((m) => m.id === input.metric);
  if (!metric && !computed) {
    const has = [...about.metrics, ...computedMetrics(about)].map((m) => m.id).join(", ");
    const why = about.notReported.map((n) => `${n.topic}: ${n.note}`).join(" ");
    throw new ToolError(`${about.name} has no “${input.metric}”. It has: ${has}. ${why}`.trim());
  }

  const count = clamp(input.quarters, 8, 12);
  const newest = quarterIndex((await latestRelease(edgar, input.as_of)).period);
  const fromFacts = metric ? await pointsFromFacts(edgar, metric, count, input.as_of) : [];
  const points: Point[] = [];
  const unavailable: string[] = [];
  let unit = metric?.unit ?? "percent";
  for (let q = newest; q > newest - count; q--) {
    const fact = fromFacts.find((p) => p.quarter === q);
    if (fact) {
      points.push(fact);
      continue;
    }
    const release = await edgar.release(q, input.as_of);
    const figure = release && (await quarterFigures(edgar, release, input.as_of)).find((f) => f.id === input.metric);
    if (!figure) {
      unavailable.push(label(q));
      continue;
    }
    unit = figure.unit;
    points.push({
      quarter: q,
      value: figure.value,
      precision: figure.precision,
      before: figure.before?.label === "year_ago" ? figure.before.value : null,
      url: figure.urls[0]!,
      derived: Boolean(metric && figure.formula),
    });
  }
  return {
    company: `${about.name} (${about.ticker})`,
    metric: metric?.name ?? computed!.name,
    ...(computed
      ? {
          formula: formulaOf(computed),
        }
      : {}),
    points: points.reverse().map((p) => ({
      ref: refFor(about.ticker, p.quarter, input.metric),
      period: label(p.quarter),
      value: display(p.value, unit, p.precision),
      change: p.before === null ? null : change(p.value, p.before, unit),
      ...(p.derived ? { derived: "found by subtracting year-to-date totals" } : {}),
      source_url: p.url,
    })),
    ...(unavailable.length ? { not_available: `No figure for ${unavailable.reverse().join(", ")}.` } : {}),
    ...(metric?.note ? { note: metric.note } : {}),
  };
}

async function getFilingSection(edgar: Edgar, input: ToolInput<"get_filing_section">) {
  const { ticker, name, fiscalYearEndMonth } = edgar.company;
  const filings = (await edgar.filings(input.as_of)).filter((f) => f.form === input.form);
  const filing: Filing | undefined = input.accession
    ? filings.find((f) => f.accession === input.accession)
    : filings[0];
  if (!filing)
    throw new ToolError(
      `No ${input.form} ${input.accession ? `with accession number ${input.accession} ` : ""}found for ${name}. Call find_filings to see what there is.`,
    );
  const parts = await edgar.section(filing, input.section);
  if (!parts?.length)
    throw new ToolError(
      `${name}’s ${input.form} filed ${filing.filed} has no readable “${SECTIONS[input.section].name}” section. Try another section.`,
    );
  const number = clamp(input.part, 1, parts.length);
  const part = parts[number - 1]!;
  const index = quarterIndex(toPeriod(filing.reportDate, 3, fiscalYearEndMonth));
  return {
    company: `${name} (${ticker})`,
    filing: `${filing.form} filed ${filing.filed}, period ended ${filing.reportDate}`,
    section: SECTIONS[input.section].name,
    ref: refFor(ticker, index, `${filing.form}.${input.section}.${number}`),
    part: `${number} of ${parts.length}`,
    ...(number === 1 && parts.length > 1
      ? { headings_by_part: Object.fromEntries(parts.map((p, i) => [i + 1, p.headings.slice(0, 12)])) }
      : {}),
    source_url: filing.url,
    text: part.text,
  };
}

/** Runs one tool on input that already matches its schema. */
export async function runTool<T extends ToolName>(name: T, input: ToolInput<T>, edgarFor: EdgarFor): Promise<object> {
  const edgar = edgarFor(requireCompany(input.company));
  switch (name) {
    case "find_filings":
      return findFilings(edgar, input as ToolInput<"find_filings">);
    case "get_earnings_release":
      return getEarningsRelease(edgar, input as ToolInput<"get_earnings_release">);
    case "get_financial_series":
      return getFinancialSeries(edgar, input as ToolInput<"get_financial_series">);
    default:
      return getFilingSection(edgar, input as ToolInput<"get_filing_section">);
  }
}
