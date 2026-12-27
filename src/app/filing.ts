import { change, short } from "../format.ts";
import type { Edgar, ParsedRelease } from "../sec/edgar.ts";
import { computedMetrics, type Figure, quarterFigures } from "../sec/figures.ts";
import { type Period, periodLabel, quarterIndex } from "../sec/periods.ts";
import { type PrintedStatement, type PrintedValue, rowId } from "../sec/release.ts";
import { latestRelease } from "../sec/series.ts";
import { coverageOf, missingFrom, refFor } from "../tools/tools.ts";

export type TabId = "key" | "income" | "segments" | "cashflow" | "balance" | "guidance";

export interface TableRow {
  id: string;
  label: string;
  /** Empty strings in a row that only names a group. */
  now: string;
  before: string;
  change: string;
  calculated?: boolean;
  /** The year-ago value comes from the release a year earlier. */
  older?: boolean;
  heading?: boolean;
  /** Taken from what the company tagged for the SEC, because the release doesn't show it. */
  tagged?: boolean;
}

export interface TableTab {
  id: Exclude<TabId, "guidance">;
  title: string;
  caption: string;
  /** What the first column's heading says, such as "Three months ended". */
  span: string;
  now: string;
  before: string;
  rows: TableRow[];
}

/** An earnings release as the page shows it: the tables an analyst reads, and the row behind each figure. */
export interface FilingView {
  company: string;
  ticker: string;
  period: string;
  /** See `quarterIndex`. */
  quarter: number;
  periodEnd: string;
  filed: string;
  url: string;
  /** 8-K for a press release, or the report that stands in for one. */
  form: string;
  /** For a company nobody has checked by hand: how many of its figures match what it tagged for the SEC, and which
   * of the usual ones weren't found. */
  bestEffort?: { confirmed: number; total: number; missing: string[] };
  tabs: TableTab[];
  guidance: {
    now: { id: string; text: string }[];
    /** The quarter before, to compare wording. */
    before: { period: string; url: string; quotes: string[] } | null;
    /** Why there may be none. */
    note: string | null;
  };
  /** Citation ref to every row that shows its figure. The first is the best evidence: the printed statement. */
  marks: Record<string, { tab: TabId; row: string }[]>;
}

/** Ids whose place is the first tab, in reading order. The company's growth line goes after earnings per share. */
const KEY_BEFORE_GROWTH = [
  "revenue",
  "gross_margin",
  "operating_income",
  "operating_margin",
  "eps_diluted",
  "eps_non_gaap",
];
const KEY_AFTER_GROWTH = ["operating_cash_flow", "capex", "free_cash_flow"];
/** The same for a company read with general instructions, where a bank has lines of its own. */
const KEY_GENERAL = [
  "revenue",
  "net_interest_income",
  "credit_loss_provision",
  "gross_margin",
  "operating_income",
  "operating_margin",
  "net_income",
  "eps_diluted",
  "operating_cash_flow",
  "capex",
  "free_cash_flow",
];
/** Worked-out rows added under the printed statement they belong to. */
const ADDED: Partial<Record<TabId, string[]>> = {
  income: ["gross_margin", "operating_margin", "operating_expenses"],
  cashflow: ["free_cash_flow", "capex_share_of_operating_cash_flow", "capex_share_of_revenue"],
};
const TITLES = { income: "Income statement", cashflow: "Cash flow statement", balance: "Balance sheet" };
const SCALES: Record<number, string> = { 1e9: "In billions", 1e6: "In millions", 1e3: "In thousands" };

const date = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

const heading = (period: Period | null) => (!period ? "" : period.end ? date(period.end) : periodLabel(period));

function spanOf({ months }: Period): string {
  if (months === 0) return "As of";
  if (months === 12) return "Year ended";
  return `${{ 3: "Three", 6: "Six", 9: "Nine" }[months]} months ended`;
}

/** Figures that go under a printed statement are written like the rows above them. */
const inScale = (scale: number) => (value: number) => {
  const size = (Math.abs(value) / scale).toLocaleString("en-US", { maximumFractionDigits: 1 });
  return value < 0 ? `(${size})` : size;
};

function figureRow(f: Figure, ref: string, scale?: number): TableRow {
  const show = (value: number) =>
    scale && f.unit === "USD" ? inScale(scale)(value) : short(value, f.unit, f.precision);
  return {
    id: ref,
    label: f.name
      .replace(/ \((purchases of property|operating cash flow less).*\)$/, "")
      .replace(/, year over year$/, ""),
    now: show(f.value),
    before: f.before ? show(f.before.value) : "",
    change: f.before ? (change(f.value, f.before.value, f.unit, f.precision) ?? "") : "",
    ...(f.formula ? { calculated: true } : {}),
    ...(f.tagged ? { tagged: true } : {}),
    ...(f.before?.fromOlderRelease ? { older: true } : {}),
  };
}

/** Spending is printed as a negative number, so compare sizes when both sides have the same sign. */
function printedChange(now: PrintedValue | null, before: PrintedValue | null): string {
  if (!now || !before) return "";
  if (now.percent) return change(now.value, before.value, "percent") ?? "";
  if (Math.sign(now.value) !== Math.sign(before.value)) return "";
  // From 2 to 2,253 is a change, but "+112550%" tells nobody anything.
  if (Math.abs(now.value) > Math.abs(before.value) * 10) return "";
  return change(Math.abs(now.value), Math.abs(before.value), "USD") ?? "";
}

function printedTab(statement: PrintedStatement, added: TableRow[]): TableTab {
  const show = (value: PrintedValue | null) =>
    value ? value.printed + (value.percent && !value.printed.includes("%") ? "%" : "") : "";
  const rows: TableRow[] = statement.rows.map((row) => ({
    id: row.id,
    label: row.label,
    now: show(row.now),
    before: show(row.before),
    change: printedChange(row.now, row.before),
    ...(row.now || row.before ? {} : { heading: true }),
  }));
  if (added.length)
    rows.push(
      {
        id: `${statement.kind}-added`,
        label: statement.now.months === 3 ? "Calculated" : "Calculated for the three months",
        now: "",
        before: "",
        change: "",
        heading: true,
      },
      ...added,
    );
  return {
    id: statement.kind,
    title: TITLES[statement.kind],
    caption: `${SCALES[statement.scale] ?? "In dollars"}${statement.kind === "income" ? ", except per share amounts" : ""}. Unaudited.${statement.report ? " From the quarterly report, because the release leaves it out." : ""}`,
    span: spanOf(statement.now),
    now: heading(statement.now),
    before: heading(statement.before),
    rows,
  };
}

/** The release for one quarter, or the newest. Null when there is none. */
export async function filingView(edgar: Edgar, quarter?: number): Promise<FilingView | null> {
  const { bestEffort } = edgar.company;
  const release: ParsedRelease | null =
    quarter === undefined ? await latestRelease(edgar) : await edgar.release(quarter);
  if (!release) return null;
  const { ticker, name, growth, segments, metrics, notReported } = edgar.company;
  const index = quarterIndex(release.period);
  const figures = await quarterFigures(edgar, release);
  if (!figures.length) return null;
  const ref = (id: string) => refFor(ticker, index, id);
  const rowsFor = (ids: string[], scale?: number) =>
    ids.flatMap((id) => {
      const figure = figures.find((f) => f.id === id);
      return figure ? [figureRow(figure, ref(id), scale)] : [];
    });

  const keyIds = bestEffort
    ? KEY_GENERAL
    : [...KEY_BEFORE_GROWTH, ...(growth.metric === "revenue" ? [] : [growth.metric]), ...KEY_AFTER_GROWTH];
  const income = release.statements.find((s) => s.kind === "income");
  const tabs: TableTab[] = [];
  const quarterTab = (id: "key" | "segments", title: string, caption: string, rows: TableRow[]) => {
    if (!rows.length) return;
    tabs.push({
      id,
      title,
      caption,
      span: "Three months ended",
      now: heading(release.period),
      before: heading(income?.before ?? null) || (rows.some((row) => row.before) ? "Year earlier" : ""),
      rows,
    });
  };
  const statement = (kind: PrintedStatement["kind"]) => {
    const printed = release.statements.find((s) => s.kind === kind);
    // Arista prints cash flow for the year to date only, so its quarter is worked out and gets rows of its own. So
    // does a figure that only the company's tags have.
    const ownRow = metrics
      .filter((m) => m.rules.some((rule) => rule.in === kind))
      .filter((m) => figures.some((f) => f.id === m.id && (f.formula || f.tagged)))
      .map((m) => m.id);
    const added = [...ownRow, ...(ADDED[kind] ?? [])];
    if (!printed) {
      const now = kind === "balance" ? { ...release.period, months: 0 as const } : release.period;
      const rows = rowsFor(added);
      if (bestEffort && ownRow.length)
        tabs.push({
          id: kind,
          title: TITLES[kind],
          caption: "The main lines, as the company tagged them for the SEC. The full table couldn’t be read.",
          span: spanOf(now),
          now: heading(now),
          before: rows.some((row) => row.before) ? "Year earlier" : "",
          rows,
        });
      return;
    }
    tabs.push(printedTab(printed, rowsFor(added, printed.scale)));
  };

  // Everything the statements don't hold: business lines, their profit and margins, and growth given only in percent.
  const statementMetrics = new Set(
    metrics.filter((m) => m.rules.some((r) => r.in) && !segments.includes(m.id)).map((m) => m.id),
  );
  const worked = new Set([...Object.values(ADDED).flat(), "operating_expenses"]);
  const businessLines = figures.filter(
    (f) => !statementMetrics.has(f.id) && !worked.has(f.id) && f.id !== "eps_non_gaap",
  );
  const group = (label: string, wanted: (f: Figure) => boolean): TableRow[] => {
    const rows = rowsFor(businessLines.filter(wanted).map((f) => f.id));
    return rows.length
      ? [{ id: `group-${label}`, label, now: "", before: "", change: "", heading: true }, ...rows]
      : [];
  };
  const isMargin = (f: Figure) => computedMetrics(edgar.company).some((c) => c.id === f.id);
  const isProfit = (f: Figure) => f.id.endsWith("_operating_income");

  quarterTab("key", "Key figures", "What analysts check first", rowsFor(keyIds));
  statement("income");
  statement("cashflow");
  statement("balance");
  quarterTab("segments", "Business lines", "As the company splits them", [
    ...group("Revenue", (f) => f.unit === "USD" && !isProfit(f)),
    ...group("Operating income", isProfit),
    ...group("Operating margin", isMargin),
    ...group("Growth from a year earlier", (f) => f.unit === "percent" && !isMargin(f)),
  ]);

  const previous = await edgar.release(index - 1);
  const marks: FilingView["marks"] = {};
  for (const figure of figures) {
    const id = ref(figure.id);
    // A figure worked out from year-to-date amounts isn't printed anywhere, so its own row is the place to look.
    const printed = figure.at && !figure.formula && rowId(figure.at);
    const places = tabs.flatMap((tab) =>
      tab.rows.filter((row) => row.id === id || row.id === printed).map((row) => ({ tab: tab.id, row: row.id })),
    );
    if (places.length) marks[id] = places.sort((a, b) => Number(a.tab === "key") - Number(b.tab === "key"));
  }
  release.guidance.forEach((_, i) => {
    const id = ref(`guidance.${i + 1}`);
    marks[id] = [{ tab: "guidance", row: id }];
  });

  return {
    company: name,
    ticker,
    period: periodLabel(release.period),
    quarter: index,
    periodEnd: release.period.end ?? "",
    filed: release.filed,
    url: release.url,
    form: release.form,
    ...(bestEffort ? { bestEffort: { ...coverageOf(figures), missing: missingFrom(edgar, figures) } } : {}),
    tabs,
    guidance: {
      now: release.guidance.map((text, i) => ({ id: ref(`guidance.${i + 1}`), text })),
      before: previous?.guidance.length
        ? { period: periodLabel(previous.period), url: previous.url, quotes: previous.guidance }
        : null,
      note: notReported.find((n) => n.topic === "Guidance")?.note ?? null,
    },
    marks,
  };
}
