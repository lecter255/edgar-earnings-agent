import type { Company, Metric, Rule, Statement } from "./companies.ts";
import { type Block, readBlocks } from "./html.ts";
import { type Period, quarterIndex, samePeriod } from "./periods.ts";
import { type Location, type Row, readTables, type Table, type Value } from "./tables.ts";

export interface MetricValue {
  metric: string;
  name: string;
  /** Dollars, dollars per share, or percentage points. */
  value: number;
  unit: Metric["unit"];
  period: Period;
  /** The row it was read from, so a person can find it in the filing. */
  row: string;
  at: Location;
  /** The smallest step the filing prints, in the same unit as `value`. */
  precision: number;
}

export interface PrintedValue {
  printed: string;
  value: number;
  percent: boolean;
}

export interface PrintedRow {
  /** Made from where the row sits, so a figure's location leads to its row. */
  id: string;
  label: string;
  /** Null in a row that only names a group of rows. */
  now: PrintedValue | null;
  before: PrintedValue | null;
}

/** One of the three financial statements, cut down to the quarter and what it's compared with. */
export interface PrintedStatement {
  kind: "income" | "cashflow" | "balance";
  /** What the plain amounts are in. */
  scale: number;
  now: Period;
  before: Period | null;
  rows: PrintedRow[];
}

export const rowId = ({ block, row }: Location) => `${block}-${row}`;

export interface Release {
  period: Period;
  values: MetricValue[];
  /** Metrics in the company's map that this release doesn't show, or shows in two ways that disagree. */
  missing: { metric: string; name: string; reason: "not found" | "conflicting values" }[];
  guidance: string[];
  /** Sentences about one-time charges or gains that make the quarter hard to compare. */
  unusual: string[];
  statements: PrintedStatement[];
  blocks: Block[];
}

const has = (table: Table, label: RegExp) => table.rows.some((row) => label.test(normal(row.label)));

/** Labels vary in curly quotes, footnote marks and case between quarters. */
function normal(label: string): string {
  return label
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\s*\((\d|\*)\)\s*$/, "")
    .replace(/\s*[*†:]+$/, "")
    .trim();
}

function statementOf(table: Table): Statement {
  if (has(table, /^total assets$/)) return "balance";
  if (has(table, /^(research and development|technology and infrastructure)$/) && has(table, /^income .*before/))
    return "income";
  if (
    has(table, /property(,| and) equipment/) &&
    has(table, /net income/) &&
    has(table, /operating activities|from operations/)
  )
    return "cashflow";
  return "any";
}

function readRow(rule: Rule, metric: Metric, row: Row): boolean {
  if (!rule.label.test(normal(row.label))) return false;
  if (rule.section && !rule.section.test(normal(row.section))) return false;
  return metric.unit !== "percent" || row.values[0]?.percent === true;
}

function decimals(value: number): number {
  return String(value).split(".")[1]?.length ?? 0;
}

function toMetricValue(metric: Metric, table: Table, row: Row, value: Value, period: Period): MetricValue {
  const scale = metric.unit === "USD" ? table.scale : 1;
  // Trailing zeros are lost once "57.0" is a number, so take the row's finest value.
  const step = Math.max(
    ...row.values.filter((v) => !v.percent || metric.unit === "percent").map((v) => decimals(v.value)),
  );
  const signed = metric.outflow ? -value.value : value.value;
  return {
    metric: metric.id,
    name: metric.name,
    value: Number((signed * scale).toFixed(4)) + 0,
    unit: metric.unit,
    period,
    row: row.section ? `${row.section} › ${row.label}` : row.label,
    at: value.at,
    precision: Number((scale * 10 ** -step).toPrecision(1)),
  };
}

function findMetric(
  metric: Metric,
  tables: { table: Table; kind: Statement }[],
  current: Period,
): MetricValue[] | "conflict" {
  for (const rule of metric.rules) {
    const found: MetricValue[] = [];
    for (const { table, kind } of tables) {
      if (rule.in && rule.in !== "any" && kind !== rule.in) continue;
      if (rule.table && !rule.table.test(table.caption)) continue;
      if (metric.unit === "USD" && table.scale === 1) continue;
      for (const row of table.rows) {
        if (!readRow(rule, metric, row)) continue;
        if (metric.unit === "percent") {
          // The first percentage in the row is reported growth. Constant currency comes after it.
          const first = row.values[0]!;
          if (!found.length) found.push(toMetricValue(metric, table, row, first, current));
          continue;
        }
        for (const value of row.values) {
          if (!value.period || value.percent) continue;
          if (rule.heading && !rule.heading.test(value.heading)) continue;
          const read = toMetricValue(metric, table, row, value, value.period);
          const known = found.findIndex((f) => samePeriod(f.period, read.period));
          if (known < 0) found.push(read);
          else {
            const other = found[known]!;
            // The same label twice in one statement is continuing and discontinued operations. The first counts.
            const tolerance = Math.max(other.precision, read.precision);
            if (Math.abs(other.value - read.value) > tolerance) {
              if (rule.in) continue;
              return "conflict";
            }
            if (read.precision < other.precision) found[known] = read;
          }
        }
      }
    }
    if (found.length) return found;
  }
  return [];
}

const FORWARD =
  /\b(expects?|anticipates?|anticipated|guidance|outlook|will be in the range|(?:is|are) expected|estimates?|plan to|increasing our investment)\b/i;
const CAPEX = /\b(capital expenditures?|capex)\b/i;
const BOILERPLATE =
  /forward-looking statements|risks and uncertainties|webcast|conference call|non-gaap financial measures? (?:is|are|used)|could cause|may differ|tax law/i;

const sentences = (text: string) => text.split(/(?<=[a-z%)][.!?]["”]?)\s+(?=["“]?[A-Z])/);

/** What the company says it expects, with a number in it: everything under an outlook heading, plus any sentence
 * elsewhere that gives a capital spending target. Chief executives often put that one in their opening quote. */
export function readGuidance(blocks: Block[]): string[] {
  const quotes = new Set<string>();
  let inOutlook = false;
  for (const block of blocks) {
    if (block.kind !== "text") continue;
    const text = block.text.replace(/^•\s*/, "");
    if (text.length < 90 && /outlook|guidance/i.test(text)) {
      inOutlook = true;
      continue;
    }
    if (/^(forward-looking statements|about |webcast|conference call|highlights|quarterly highlights)/i.test(text))
      inOutlook = false;
    if (!/\d/.test(text) || BOILERPLATE.test(text)) continue;
    if (inOutlook) {
      if (FORWARD.test(text) || (text.length < 200 && /[$%]/.test(text))) quotes.add(text);
      continue;
    }
    for (const sentence of sentences(text)) {
      if (CAPEX.test(sentence) && FORWARD.test(sentence) && /\$\d/.test(sentence)) quotes.add(sentence);
    }
  }
  return [...quotes].slice(0, 14);
}

const UNUSUAL =
  /\b(special charges?|pre-?tax (?:gains?|other income)|one-time|severance|impairments?|valuation allowance|export controls?|fines?|compensation charge|charges? (?:for|related to)|legal settlement|settlement of|discrete items|restructuring charges?|gains? (?:from|on) (?:our |its |an? )?(?:investments?|stakes?|equity))\b/i;

/** What the company itself calls out as unusual in the quarter, with an amount. Taken from the text before the
 * outlook, so that guidance and definitions stay out. */
export function readUnusual(blocks: Block[]): string[] {
  const quotes = new Set<string>();
  for (const block of blocks) {
    if (block.kind !== "text") continue;
    const text = block.text.replace(/^•\s*/, "");
    if (
      /^(forward-looking statements|about |webcast|(?:use of )?non-gaap (?:financial measures|definition))/i.test(text)
    )
      break;
    if (BOILERPLATE.test(text)) continue;
    for (const sentence of sentences(text)) {
      if (UNUSUAL.test(sentence) && /\$\d/.test(sentence) && !FORWARD.test(sentence.replace(/than[- ]expected/gi, "")))
        quotes.add(sentence);
    }
  }
  return [...quotes].slice(0, 5);
}

function printStatement(kind: PrintedStatement["kind"], table: Table, quarter: Period): PrintedStatement | null {
  const periods = table.rows.flatMap((row) => row.values.map((v) => v.period)).filter((p) => p !== null);
  const index = quarterIndex(quarter);
  // Arista's cash flow statement has only the year to date, so take the longest span that ends this quarter.
  const lengths = kind === "balance" ? [0] : [3, quarter.fiscalQuarter * 3];
  const now = lengths.flatMap(
    (months) => periods.find((p) => quarterIndex(p) === index && p.months === months) ?? [],
  )[0];
  if (!now) return null;
  const before =
    periods.find((p) =>
      kind === "balance" ? quarterIndex(p) < index : quarterIndex(p) === index - 4 && p.months === now.months,
    ) ?? null;

  const rows: PrintedRow[] = [];
  let section = "";
  for (const row of table.rows) {
    const pick = (period: Period | null): PrintedValue | null => {
      const value = period && row.values.find((v) => v.period && samePeriod(v.period, period));
      return value ? { printed: value.printed, value: value.value, percent: value.percent } : null;
    };
    const current = pick(now);
    if (!current && !pick(before)) continue;
    if (row.section !== section) {
      section = row.section;
      rows.push({ id: `${rowId(row.values[0]!.at)}-heading`, label: section, now: null, before: null });
    }
    rows.push({ id: rowId(row.values[0]!.at), label: row.label, now: current, before: pick(before) });
  }
  return { kind, scale: table.scale, now, before, rows };
}

/** Reads one earnings release: its exhibits in order, press release first. */
export function readRelease(company: Company, exhibits: string[]): Release {
  const documents = exhibits.map(readBlocks);
  let offset = 0;
  const tables = documents
    .flatMap((blocks) => {
      const read = readTables(blocks, company.fiscalYearEndMonth, offset);
      offset += blocks.length;
      return read;
    })
    .map((table) => ({ table, kind: statementOf(table) }));

  const quarters = tables
    .filter((t) => t.kind === "income")
    .flatMap((t) => t.table.rows.flatMap((row) => row.values.map((v) => v.period)))
    .filter((p): p is Period => p?.months === 3 && p.end !== null)
    .sort((a, b) => quarterIndex(b) - quarterIndex(a));
  const period = quarters[0];
  if (!period) throw new Error(`No quarterly income statement found in ${company.ticker}'s release`);

  const values: MetricValue[] = [];
  const missing: Release["missing"] = [];
  for (const metric of company.metrics) {
    const found = findMetric(metric, tables, period);
    if (found === "conflict") missing.push({ metric: metric.id, name: metric.name, reason: "conflicting values" });
    else if (!found.length) missing.push({ metric: metric.id, name: metric.name, reason: "not found" });
    else values.push(...found);
  }
  return {
    period,
    values,
    missing,
    guidance: readGuidance(documents[0]!),
    unusual: readUnusual(documents[0]!),
    statements: (["income", "cashflow", "balance"] as const).flatMap((kind) => {
      const table = tables.find((t) => t.kind === kind)?.table;
      return (table && printStatement(kind, table, period)) || [];
    }),
    blocks: documents.flat(),
  };
}
