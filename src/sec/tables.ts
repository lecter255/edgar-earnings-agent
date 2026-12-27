import type { Block, Cell, TableBlock } from "./html.ts";
import { type Period, readPeriod, samePeriod } from "./periods.ts";

/** Where a value sits in the document: which block, which row of that table, and which cell. */
export interface Location {
  block: number;
  row: number;
  cell: number;
}

export interface Value {
  at: Location;
  value: number;
  /** As printed, such as "(33,942)". */
  printed: string;
  percent: boolean;
  /** The heading above the column, joined from top to bottom. */
  heading: string;
  period: Period | null;
}

export interface Row {
  label: string;
  /** The nearest label row above that had no numbers, such as "AWS" above "Net sales". */
  section: string;
  values: Value[];
}

export interface Table {
  /** Text just before the table plus any title rows inside it. */
  caption: string;
  /** What to multiply plain amounts by to get dollars. */
  scale: number;
  /** Whether a title or a line of text comes first. The rest of a page-broken table has neither. */
  introduced: boolean;
  rows: Row[];
}

const NUMBER = /^([-−])?\s*\$?\s*(\()?\s*\$?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(\))?\s*(%)?\s*\)?$/;
const YEAR = /^20[1-4]\d$/;
const HEADING =
  /ended|year to date|as of|january|february|march|april|may \d|june|july|august|september|october|november|december|\b(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.? \d|\bq[1-4]\b|\b[1-4]q\d\d|\d\/\d\d?\/\d\d|(?:\d\d?|three|six|nine|twelve) (?:weeks|months)|(?:first|second|third|fourth)[ -]quarter|\d(?:st|nd|rd|th) qtr|[a-z]+-month period|percent$|\bincr|\bdecr|change|y\/y|q\/q|constant|impact|effect|reported|adjusted|gaap|unaudited|outlook|ttm|%/i;

function readNumber(text: string): { value: number; percent: boolean } | null {
  if (text === "—" || text === "–" || text === "$—") return { value: 0, percent: false };
  const match = text.match(NUMBER);
  if (!match) return null;
  const value = Number(match[3]!.replaceAll(",", ""));
  return { value: match[1] || match[2] ? -value : value, percent: Boolean(match[5]) };
}

function isHeadingRow(cells: Cell[], sawData: boolean): boolean {
  const first = cells[0]!;
  const rest = first.from === 0 ? cells.slice(1) : cells;
  const columns = rest.length ? rest : cells;
  if (rest.length === 0) return !sawData && HEADING.test(first.text) && !/^(net|total)/i.test(first.text);
  if (columns.every((c) => YEAR.test(c.text) || (HEADING.test(c.text) && !readNumber(c.text)))) return true;
  return false;
}

/** The heading cells over a number. Filers sometimes stop a spanning heading short of its last column, so a date
 * or duration that sits over nothing goes to the nearest column. */
function headingsAbove(row: Cell[], cell: Cell): Cell[] {
  const over = row.filter((h) => h.from < cell.to && h.to > cell.from);
  if (over.length || !row.every((h) => /ended|year to date/i.test(h.text))) return over;
  const gap = (h: Cell) => Math.max(h.from - cell.to, cell.from - h.to);
  return row.length ? [row.reduce((best, h) => (gap(h) < gap(best) ? h : best))] : [];
}

function readScale(text: string): number | null {
  if (/in billions|\$b\b/i.test(text)) return 1e9;
  if (/in millions|\(millions|\$m\b|millions\)/i.test(text)) return 1e6;
  if (/in thousands/i.test(text)) return 1e3;
  if (/\bmillions\b/i.test(text)) return 1e6;
  if (/\bthousands\b|\(000[’']?s\b|\b000[’']?s omitted/i.test(text)) return 1e3;
  return null;
}

export function readTable(block: TableBlock, before: string, fiscalYearEndMonth: number, position = 0): Table {
  const titles: string[] = [];
  let headings: Cell[][] = [];
  let sawData = false;
  let section = "";
  const rows: Row[] = [];

  for (const [rowNumber, cells] of block.rows.entries()) {
    if (isHeadingRow(cells, sawData)) {
      // A heading below data starts a new block of columns, as in Alphabet's TTM tables.
      if (sawData && rows.length && headings.length && !cells.every((c) => YEAR.test(c.text))) headings = [];
      if (cells[0]!.from === 0 && !HEADING.test(cells[0]!.text)) titles.push(cells[0]!.text);
      headings.push(cells);
      continue;
    }

    const first = cells[0]!;
    const hasLabel = first.from === 0 || readNumber(first.text) === null;
    const label = hasLabel ? first.text : "";
    const values: Value[] = [];
    for (const cell of hasLabel ? cells.slice(1) : cells) {
      if (cell.text === "$") continue;
      if (/^\)?\s*%\)?$/.test(cell.text)) {
        const last = values.at(-1);
        if (last) last.percent = true;
        continue;
      }
      const number = readNumber(cell.text);
      if (!number) continue;
      const heading = headings
        .flatMap((row) =>
          headingsAbove(
            row.filter((h) => h.from >= first.to),
            cell,
          ),
        )
        .map((h) => h.text)
        .join(" ");
      values.push({
        ...number,
        printed: cell.text.replace(/^\$\s*/, ""),
        at: { block: position, row: rowNumber, cell: cells.indexOf(cell) },
        heading,
        period: null,
      });
    }
    if (values.length) {
      sawData = true;
      rows.push({ label, section, values });
    } else if (label) {
      if (!sawData && !headings.length) titles.push(cells.map((c) => c.text).join(" "));
      section = label.replace(/:$/, "");
    }
  }

  // "Three Months Ended September 30," sometimes sits in the label column, above the years.
  const shared = headings
    .flat()
    .filter((c) => c.from === 0 && /ended/i.test(c.text))
    .map((c) => c.text)
    .join(" ");
  for (const row of rows) {
    for (const value of row.values) {
      value.period = readPeriod(value.heading, fiscalYearEndMonth);
      if (!value.period && shared) value.period = readPeriod(`${shared} ${value.heading}`, fiscalYearEndMonth);
    }
  }

  // Or in the title, above columns that say only "2026" and "2025". It has to name one span, or it could be the wrong one.
  const title = [before, ...titles].join(" ");
  const spans = new Set(title.toLowerCase().match(/(?:months|weeks|quarters?|years?) ended/g));
  if (spans.size === 1)
    for (const value of rows.flatMap((row) => row.values))
      if (!value.period && YEAR.test(value.heading))
        value.period = readPeriod(`${title} ${value.heading}`, fiscalYearEndMonth);

  const labels = headings
    .flat()
    .map((c) => c.text)
    .join(" ");
  const caption = [before, ...titles].join(" · ");
  const scale = readScale([...titles, labels].join(" ")) ?? readScale(before) ?? 1;
  return { caption, scale, introduced: titles.length > 0 || /[a-z]{4}/i.test(before), rows };
}

/** A statement that runs over a page break comes back as a second table. Its rows join the table above, but only
 * when every row has the same number of columns, and any headings it repeats name the same periods. */
function continuesTable(previous: Table, table: Table): boolean {
  const model = previous.rows.at(-1)?.values;
  if (!table.rows.length || !model?.length || !model.every((v) => v.period)) return false;
  if (table.rows.some((row) => row.values.length !== model.length)) return false;
  const hasHeadings = table.rows.some((row) => row.values.some((v) => v.heading));
  if (hasHeadings) {
    const samePeriods = (row: Row) => row.values.every((v, i) => v.period && samePeriod(v.period, model[i]!.period!));
    if (table.introduced || !table.rows.every(samePeriods)) return false;
  }
  for (const row of table.rows) {
    row.values.forEach((value, i) => {
      value.period = model[i]!.period;
    });
  }
  previous.rows.push(...table.rows);
  return true;
}

/** Every table in the document, each with the few lines of text that introduce it. `repair` gets each one before the
 * pieces of a page-broken table are joined. */
export function readTables(
  blocks: Block[],
  fiscalYearEndMonth: number,
  offset = 0,
  repair?: (table: Table, block: TableBlock) => void,
): Table[] {
  const tables: Table[] = [];
  let before: string[] = [];
  for (const [index, block] of blocks.entries()) {
    if (block.kind === "text") {
      before.push(block.text.slice(0, 200));
      before = before.slice(-4);
    } else {
      const table = readTable(block, before.join(" · "), fiscalYearEndMonth, offset + index);
      repair?.(table, block);
      const previous = tables.at(-1);
      if (!previous || !continuesTable(previous, table)) tables.push(table);
      before = [];
    }
  }
  return tables;
}
