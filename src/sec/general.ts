import type { Company, Metric, Rule } from "./companies.ts";
import type { Cell, TableBlock } from "./html.ts";
import { type Period, readPeriod, samePeriod } from "./periods.ts";
import type { MetricValue } from "./release.ts";
import type { Row, Table } from "./tables.ts";

/** Reading instructions that fit most companies, for the ones without hand-checked ones. Labels vary, so these are
 * broad, and every whole-company figure is compared with what the company tagged for the SEC before it's shown. */

const SHARES = /weighted|shares (used|outstanding)|average|number of/;
const income = (label: RegExp): Rule => ({ label, in: "income" });
const cashflow = (label: RegExp): Rule => ({ label, in: "cashflow" });
const LOSS = "( ?/? ?\\(?(loss|losses|deficit)\\)?)?";

const usd = (id: string, name: string, concepts: string[], rules: Rule[], extra: Partial<Metric> = {}): Metric => ({
  id,
  name,
  unit: "USD",
  concepts,
  rules,
  ...extra,
});

const METRICS: Metric[] = [
  usd(
    "revenue",
    "Revenue",
    [
      "Revenues",
      "RevenuesNetOfInterestExpense",
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "RevenueFromContractWithCustomerIncludingAssessedTax",
    ],
    [
      income(/^total (net )?(operating )?(revenues?|(net )?sales)\b(?!.*(cost|expense(?!$)|deduction))/),
      income(/^(net )?(operating )?(revenues?|sales)(, net)?( of interest expense)?$/),
      income(/^(net )?(revenues?|sales)( and other income)?( \([^)]*\))?$/),
    ],
  ),
  usd(
    "cost_of_revenue",
    "Cost of revenue",
    ["CostOfRevenue", "CostOfGoodsAndServicesSold"],
    [
      income(/^total costs? of (net )?(revenues?|sales|goods|products?|services)\b/),
      income(/^costs? of (net )?(revenues?|sales|goods|products?|services)( sold)?( \([^)]*\))?$/),
    ],
  ),
  usd("gross_profit", "Gross profit", ["GrossProfit"], [income(/^(total )?gross (profit|margin)$/)]),
  usd(
    "net_interest_income",
    "Net interest income",
    ["InterestIncomeExpenseNet"],
    [income(/^(total )?net interest income$/)],
    {
      occasional: true,
    },
  ),
  usd(
    "credit_loss_provision",
    "Provision for credit losses",
    ["ProvisionForLoanLeaseAndOtherLosses", "ProvisionForCreditLosses", "ProvisionForLoanAndLeaseLosses"],
    [income(/^(total )?provision for (credit|loan)( and lease)?( losses)?\b/)],
    { occasional: true },
  ),
  usd(
    "operating_income",
    "Operating income",
    ["OperatingIncomeLoss"],
    [
      income(
        new RegExp(`^(total )?(operating (income|profit|earnings)|(income|profit|earnings) from operations)${LOSS}$`),
      ),
      income(/^(income|earnings) \(loss\) from operations$|^(operating loss|loss from operations)$/),
    ],
  ),
  usd(
    "net_income",
    "Net income",
    ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
    [
      income(
        new RegExp(
          `^net (income|earnings|loss)${LOSS} attributable to (?!.*(non-?controlling|common|ordinary|redeemable))`,
        ),
      ),
      income(new RegExp(`^(consolidated )?net (income|earnings|loss)${LOSS}$`)),
      income(/^profit( \(loss\))?( \d)?$/),
      income(/^net \(loss\)\/? ?(income|earnings)$/),
      income(
        new RegExp(`^net (income|earnings|loss)${LOSS} (attributable|available|applicable) to (?!.*non-?controlling)`),
      ),
    ],
  ),
  {
    id: "eps_diluted",
    name: "Diluted earnings per share (GAAP)",
    unit: "USD/share",
    concepts: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"],
    rules: [
      income(
        new RegExp(
          `^(?!.*(${SHARES.source}|adjusted|continuing)).*per .*(share|stock).*diluted|^(?!.*(${SHARES.source}|adjusted|continuing)).*diluted.* per .*(share|stock)`,
        ),
      ),
      {
        label: /^(assuming dilution|(basic and )?diluted)( \([^)]*\))?$/,
        section: /^(?!.*(weighted|average|shares (used|outstanding))).*per .*(share|stock)/,
        in: "income",
      },
    ],
  },
  usd(
    "operating_cash_flow",
    "Cash flow from operations",
    ["NetCashProvidedByUsedInOperatingActivities"],
    [
      cashflow(
        /^(total |net )*cash (flows? )?(\(?(provided|generated|used|from|required)\b).*operati(ng activities|ons)/,
      ),
      cashflow(/^net cash .*operating activities/),
    ],
  ),
  usd(
    "capex",
    "Capital expenditures (purchases of property and equipment)",
    ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    [
      cashflow(
        /^(?!.*(accrued|unpaid|payable|proceeds|non-?cash)).*(purchases?|acquisitions?|additions?|payments?|expenditures?|investments?)\b.*\b(property|equipment|premises|fixed assets)/,
      ),
      cashflow(/^capital expenditures?|^capital spending/),
    ],
    { outflow: true },
  ),
  usd(
    "depreciation",
    "Depreciation and amortization",
    ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet"],
    [cashflow(/^depreciation(,? depletion)?(,| and|$)/)],
  ),
  usd(
    "buybacks",
    "Share repurchases",
    ["PaymentsForRepurchaseOfCommonStock"],
    [
      cashflow(
        /^(?!.*(tax|withh|proceeds)).*(repurchases?|purchases?|repurchased|acquired|acquisitions?|buybacks?)\b.*\b(common (stock|shares)|treasury (stock|shares)|shares|stock)\b/,
      ),
      cashflow(/^(share|stock) repurchases?|^common stock repurchased/),
    ],
    { outflow: true, occasional: true },
  ),
  usd(
    "dividends",
    "Dividends paid",
    ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"],
    [cashflow(/^(?!.*(non-?controlling|received|declared|per share)).*\bdividends?\b/)],
    { outflow: true, occasional: true },
  ),
  usd(
    "long_term_debt",
    "Long-term debt",
    ["LongTermDebtNoncurrent", "LongTermDebt"],
    [
      {
        label: /^(total )?long-term (debt|borrowings|notes)\b(?!.*current (portion|maturities)( of|$))/,
        in: "balance",
      },
      { label: /^long-term debt/, in: "balance" },
    ],
    { occasional: true },
  ),
  usd(
    "cash",
    "Cash and cash equivalents",
    ["CashAndCashEquivalentsAtCarryingValue"],
    [{ label: /^cash and (cash )?equivalents\b/, in: "balance" }],
  ),
];

/** The ids a company without hand-checked instructions can have. */
export const GENERAL_METRICS = METRICS.map((metric) => metric.id);

export const generalCompany = (
  about: Pick<Company, "ticker" | "cik" | "name" | "fiscalYearEndMonth"> & { industry: string },
): Company => ({
  ...about,
  aliases: [],
  exhibits: [],
  metrics: METRICS,
  segments: [],
  growth: { metric: "revenue", title: "Revenue growth" },
  notReported: [],
  bestEffort: true,
});

/** Whether some rows give two different amounts for one period, as when a table has a column for each division. */
export function isAmbiguous(table: Table): boolean {
  const mixed = table.rows.filter((row) => {
    const amounts = row.values.filter((v) => v.period && !v.percent);
    return amounts.some((v, i) =>
      amounts.some((w, j) => j > i && samePeriod(v.period!, w.period!) && v.value !== w.value),
    );
  });
  return mixed.length > 1;
}

/** Deere and General Motors print a column for each division beside the whole company's. Only the whole counts. */
export function keepWholeCompany(table: Table): void {
  if (!isAmbiguous(table)) return;
  const whole = /consolidated|combined|total/i;
  if (!table.rows.some((row) => row.values.some((v) => whole.test(v.heading)))) return;
  for (const row of table.rows) for (const value of row.values) if (!whole.test(value.heading)) value.period = null;
}

const DATED = /\b20\d\d\b|\b[1-4]q ?'?\d\d\b|\bq[1-4] ?(fy)?'?\d\d\b/i;
const COMPARES = /change|percent|%|incr|decr|\bvs\b|variance|better|worse|constant/i;
const SPANS = /ended|months?\b|weeks|quarter|qtr|as of/i;

/** Some filings' headings don't sit over their columns, so that "2025" ends up under "Nine Months". When reading by
 * position on the grid fails, this counts instead: the second of four dates goes with the second of four amounts, and
 * the first of two spans covers the first half. */
export function alignPeriods(table: Table, block: TableBlock, fiscalYearEndMonth: number): void {
  const first = table.rows[0]?.values[0]?.at.row;
  if (!first) return;
  const isLabel = (cell: Cell) => cell.from === 0 && !DATED.test(cell.text);
  const heads = block.rows
    .slice(0, first)
    .map((cells) => cells.filter((cell) => !/^\(?unaudited\)?$/i.test(cell.text)));
  const count = (cells: Cell[]) => cells.filter((cell) => DATED.test(cell.text)).length;
  const dates = heads.reduce((best, cells) => (count(cells) >= Math.max(1, count(best)) ? cells : best), []);
  const columns = dates.filter((cell) => !isLabel(cell));
  const dated = columns.filter((cell) => DATED.test(cell.text) && !COMPARES.test(cell.text));
  if (!dated.length) return;

  const above = heads.map((cells) => {
    const spans = cells.filter((cell) => !COMPARES.test(cell.text) && SPANS.test(cell.text));
    // A span in the label column covers every date beside it.
    if (cells === dates) return spans.filter(isLabel).slice(0, 1);
    const over = spans.filter((cell) => !isLabel(cell));
    return over.length ? over : spans;
  });
  const periods = dated.map((cell, i) => {
    const spans = above.map((cells) =>
      dated.length % cells.length === 0 ? cells[Math.floor((i * cells.length) / dated.length)]!.text : "",
    );
    return readPeriod([...spans, cell.text].join(" "), fiscalYearEndMonth);
  });
  if (periods.some((period) => !period)) return;
  const key = (period: Period) => `${period.fiscalYear}Q${period.fiscalQuarter}/${period.months}`;
  const found = new Set(periods.map((period) => key(period!)));
  const known = new Set(table.rows.flatMap((row) => row.values.flatMap((v) => (v.period ? [key(v.period)] : []))));
  if (found.size < periods.length || (known.size >= found.size && !isAmbiguous(table))) return;

  for (const row of table.rows) {
    const amounts = row.values.filter((v) => !v.percent);
    for (const value of row.values) value.period = null;
    if (amounts.length === dated.length)
      amounts.forEach((value, i) => {
        value.period = periods[i]!;
      });
    else if (row.values.length === columns.length)
      row.values.forEach((value, i) => {
        value.period = periods[dated.indexOf(columns[i]!)] ?? null;
      });
  }
}

const LINES = {
  income: [
    /\b(revenues?|sales|interest income|premiums)\b/,
    /\bcosts? of\b|\bcosts and expenses\b/,
    /\bexpenses?\b/,
    /^(research|selling|general|marketing|salaries|compensation|depreciation)/,
    /\btax(es)?\b/,
    /before .*tax|before (provision|income)/,
    /^(consolidated )?net (income|loss|earnings|\(loss\))|^profit\b/,
    /per .*(share|stock)|^(basic|diluted)/,
  ],
  cashflow: [
    /net (income|loss|earnings)/,
    /operating activities|from operations/,
    /investing activities/,
    /financing activities/,
  ],
  balance: [/^total assets$/, /^total liabilities/, /^cash and/, /equity|deficit|capital/],
};

const NOT_A_STATEMENT = /non-gaap|reconcil|adjusted|pro forma|as a percent|guidance|outlook|supplemental/i;

/** Amounts the company has tagged for the SEC, in dollars, by the statement they belong to. A release repeats some of
 * them beside the new quarter's, which tells the company's own statements from a segment's. */
export type Anchors = Record<keyof typeof LINES, number[]>;

const SCALES = [1e6, 1e3, 1];

/** How many rows hold a tagged amount, and the scale at which they do. Small numbers would match by chance. */
function anchored(table: Table, amounts: number[]): { rows: number; scale: number } {
  const best = { rows: 0, scale: table.scale };
  for (const scale of new Set([table.scale, ...SCALES])) {
    const known = new Set(amounts.map((amount) => Math.round(Math.abs(amount) / scale)));
    const rows = table.rows.filter((row) =>
      row.values.some((v) => Math.abs(v.value) >= 100 && !v.percent && known.has(Math.round(Math.abs(v.value)))),
    ).length;
    if (rows > best.rows) Object.assign(best, { rows, scale });
  }
  return best;
}

/** Finds the three financial statements by how many of their usual lines a table has, and how many amounts the
 * company has tagged before. The first of the best wins, since the statements come before the tables that explain
 * them. */
export function pickStatements(tables: Table[], label: (row: Row) => string, anchors: Anchors) {
  const best = (
    kind: keyof typeof LINES,
    enough: number,
    length: number,
    columns: (months: number | undefined) => boolean,
  ) => {
    let winner: { table: Table; score: number; scale: number } | null = null;
    for (const table of tables) {
      if (table.rows.length < length || isAmbiguous(table)) continue;
      if (!table.rows.some((row) => row.values.some((v) => v.period && columns(v.period.months)))) continue;
      const labels = table.rows.map(label);
      const sections = table.rows.map((row) => row.section.toLowerCase());
      const found = LINES[kind].map((line) => labels.some((l) => line.test(l)) || sections.some((s) => line.test(s)));
      if (kind === "income" && !found[6]) continue;
      if (kind === "balance" && !found[0]) continue;
      const lines = found.filter(Boolean).length;
      if (lines < enough) continue;
      const { rows, scale } = anchored(table, anchors[kind]);
      const score = lines + 2 * Math.min(rows, 4) - (NOT_A_STATEMENT.test(table.caption) ? 2 : 0);
      if (score > (winner?.score ?? 0))
        winner = { table, score, scale: rows > (table.scale === 1 ? 0 : 1) ? scale : table.scale };
    }
    // Some tables state their scale in a picture or not at all. Tagged amounts settle it.
    if (winner) winner.table.scale = winner.scale;
    return winner?.table ?? null;
  };
  return {
    income: best("income", 5, 8, (months) => months === 3),
    cashflow: best("cashflow", 3, 8, (months) => months !== undefined && months > 0),
    balance: best("balance", 3, 6, (months) => months === 0),
  };
}

export interface BusinessLine {
  metric: Metric;
  values: MetricValue[];
}

const NEVER_NEGATIVE = ["revenue", "cost_of_revenue", "depreciation", "cash", "long_term_debt"];
/** A sign that a row was misread. */
export const isImpossible = (id: string, value: number) => value < 0 && NEVER_NEGATIVE.includes(id);

const NOT_A_LINE =
  /impact|acquisition of|effect of|cost|profit|margin|expense|earnings|loss|adjust|^income|operating income/;
const BY_BUSINESS = /segment|product|categor|business|division|brand|service|franchise|platform/;
const BY_PLACE = /geograph|region|country|americas|united states|domestic|international|asia|europe/;

/** What revenue is made of, found by arithmetic: a run of rows that adds up to a row that equals total revenue.
 * A split that doesn't add up isn't shown. */
export function readBusinessLines(
  tables: Table[],
  revenue: MetricValue | undefined,
  read: (metric: Metric, table: Table, row: Row, period: Period) => MetricValue | null,
  label: (row: Row) => string,
): BusinessLine[] {
  if (!revenue || revenue.value <= 0) return [];
  let best: { rows: Row[]; table: Table; score: number } | null = null;
  const probe: Metric = { id: "", name: "", unit: "USD", rules: [] };
  for (const table of tables) {
    if (table.scale === 1 || isAmbiguous(table)) continue;
    const amounts = table.rows.map((row) => read(probe, table, row, revenue.period));
    /** The rows from `end` up that add up to `total`, taking a subtotal in place of the rows it sums. */
    const partsAbove = (end: number, total: MetricValue, from = 0): Row[] | null => {
      const rows: Row[] = [];
      let sum = 0;
      for (let at = end - 1; at >= from && rows.length < 12; at--) {
        const amount = amounts[at];
        const name = label(table.rows[at]!);
        if (!amount || !name || (NOT_A_LINE.test(name) && !/^total/.test(name))) return null;
        rows.unshift(table.rows[at]!);
        sum += amount.value;
        if (rows.length > 1 && Math.abs(sum - total.value) <= (rows.length * total.precision) / 2 + 1) return rows;
        if (/^total/.test(name)) {
          const inside = partsAbove(at, amount, from);
          if (!inside) return null;
          at -= inside.length;
        }
      }
      return null;
    };
    table.rows.forEach((_, end) => {
      const total = amounts[end];
      if (!total || Math.abs(total.value - revenue.value) > Math.max(total.precision, revenue.precision)) return;
      const rows = partsAbove(end, total);
      if (!rows) return;
      const about = `${table.caption} ${rows[0]!.section} ${rows.map(label).join(" ")}`.toLowerCase();
      const score = (BY_BUSINESS.test(about) ? 4 : 0) - (BY_PLACE.test(about) ? 3 : 0) + rows.length / 10;
      if (!best || score > best.score) best = { rows, table, score };
    });
  }
  // The loop above assigns it inside a callback, which the compiler doesn't follow.
  const found = best as { rows: Row[]; table: Table } | null;
  if (!found) return [];
  const taken = new Set<string>();
  return found.rows.flatMap((row) => {
    const name = row.label
      .replace(/\s*(\(\w\)|\(note \d+\)|[*†:]+)+\s*$/i, "")
      .replace(/(?<=[a-z)])\d$/, "")
      .replace(/^total /i, "")
      .replace(/^(net )?(sales|revenues?)[:,–-]? (?=products?$|services?$)/i, "")
      .replace(/(?<=\w{4,}) (net )?(revenues?|sales)$/i, "")
      .replace(/^[a-z](?=[a-z])/, (letter) => letter.toUpperCase());
    // "Revenues from franchised restaurants" says what it is already.
    const full = /revenues?|sales/i.test(name) ? name : `${name} revenue`;
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    const id = `${slug.slice(0, 40)}_revenue`.replace(/revenues?_revenue$/, "revenue");
    if (taken.has(id)) return [];
    taken.add(id);
    const metric: Metric = { id, name: full, unit: "USD", rules: [] };
    const now = read(metric, found.table, row, revenue.period);
    const { fiscalYear } = revenue.period;
    const before = read(metric, found.table, row, { ...revenue.period, fiscalYear: fiscalYear - 1 });
    return now ? [{ metric, values: before ? [now, before] : [now] }] : [];
  });
}
