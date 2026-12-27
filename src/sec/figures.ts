import { checkedFigures } from "./checks.ts";
import type { Company, Metric, Unit } from "./companies.ts";
import type { Edgar, ParsedRelease } from "./edgar.ts";
import { type Period, quarterIndex } from "./periods.ts";
import type { MetricValue } from "./release.ts";
import type { Location } from "./tables.ts";

/** One metric for one quarter, with what's needed to compare and cite it. */
export interface Figure {
  id: string;
  name: string;
  unit: Unit;
  value: number;
  precision: number;
  /** The same quarter a year earlier, as the same release shows it, or else as the release from that quarter does. For a balance, the last fiscal year end. */
  before: {
    value: number;
    label: "year_ago" | "last_fiscal_year_end";
    /** True when this release doesn't print it and it was read from the one a year earlier. */
    fromOlderRelease?: boolean;
  } | null;
  /** Total from the start of the fiscal year, when the release prints one. */
  yearToDate: number | null;
  /** How the value was worked out, when the filing doesn't print it. */
  formula?: string;
  /** The figures it was worked out from. */
  parts?: string[];
  row?: string;
  /** The cell it was read from, in the release it was read from. Absent when worked out from other figures. */
  at?: Location;
  note?: string;
  urls: string[];
  /** For a company read with general instructions: whether the SEC's data API has the same figure, for this quarter
   * or for the year-ago one beside it. */
  checked?: boolean;
  /** Taken from the SEC's data API, because the release doesn't show it. */
  tagged?: boolean;
}

/** Subtract the rest from the first, take the first as a share of the second, or take what's left of that share. */
type Kind = "difference" | "share" | "remaining share";

export interface Computed {
  id: string;
  name: string;
  kind: Kind;
  parts: string[];
}

const margin = (segment: string, name: string): Computed => ({
  id: `${segment}_operating_margin`,
  name: `${name} operating margin`,
  kind: "share",
  parts: [`${segment}_operating_income`, `${segment}_revenue`],
});

/** Figures worked out from others, so that the model never does arithmetic. */
const COMPUTED: Computed[] = [
  {
    id: "free_cash_flow",
    name: "Free cash flow (operating cash flow less capital expenditures)",
    kind: "difference",
    parts: ["operating_cash_flow", "capex"],
  },
  { id: "operating_margin", name: "Operating margin", kind: "share", parts: ["operating_income", "revenue"] },
  { id: "gross_margin", name: "Gross margin (GAAP)", kind: "remaining share", parts: ["cost_of_revenue", "revenue"] },
  {
    id: "operating_expenses",
    name: "Operating expenses other than cost of revenue",
    kind: "difference",
    parts: ["revenue", "cost_of_revenue", "operating_income"],
  },
  {
    id: "capex_share_of_operating_cash_flow",
    name: "Capital expenditures as a share of operating cash flow",
    kind: "share",
    parts: ["capex", "operating_cash_flow"],
  },
  {
    id: "capex_share_of_revenue",
    name: "Capital expenditures as a share of revenue",
    kind: "share",
    parts: ["capex", "revenue"],
  },
  margin("cloud", "Cloud"),
  margin("intelligent_cloud", "Intelligent Cloud"),
  margin("agents_infra", "Agents and Infra"),
  margin("devices_consumer", "Devices and Consumer"),
  margin("data_center", "Data Center"),
  margin("productivity", "Productivity and Business Processes"),
  margin("services", "Google Services"),
  margin("north_america", "North America"),
  margin("international", "International"),
  margin("family_of_apps", "Family of Apps"),
  margin("client_gaming", "Client and Gaming"),
  margin("embedded", "Embedded"),
];

export const computedMetrics = (company: Company) =>
  COMPUTED.filter((c) => c.parts.every((part) => company.metrics.some((m) => m.id === part)));

export const formulaOf = ({ kind, parts }: Computed) => {
  if (kind === "difference") return parts.join(" − ");
  return kind === "share" ? parts.join(" ÷ ") : `1 − ${parts.join(" ÷ ")}`;
};

function compute(kind: Kind, values: (number | null)[]): number | null {
  const [first, ...rest] = values as number[];
  if (first === undefined || values.includes(null)) return null;
  if (kind === "difference") return rest.reduce((left, value) => left - value, first);
  const whole = rest[0]!;
  if (whole <= 0) return null;
  const share = (first / whole) * 100;
  return Number((kind === "share" ? share : 100 - share).toFixed(1));
}

const covers = (value: MetricValue, quarter: number, months: Period["months"]) =>
  value.period.months === months && quarterIndex(value.period) === quarter;

/** Every figure one release gives for the quarter it reports. Year-to-date cash flows are turned into the
 * quarter by subtracting the total in the release before, which `edgar` fetches when it's needed. */
export async function quarterFigures(edgar: Edgar, release: ParsedRelease, asOf?: string): Promise<Figure[]> {
  const quarter = quarterIndex(release.period);
  const toDate = (release.period.fiscalQuarter * 3) as Period["months"];
  const read = (from: ParsedRelease, metric: Metric, index: number, months: Period["months"]) =>
    from.values.find((v) => v.metric === metric.id && covers(v, index, months)) ?? null;

  let previous: ParsedRelease | null | undefined;
  let figures: Figure[] = [];
  const { bestEffort, metrics } = edgar.company;
  for (const metric of [...metrics, ...(release.lines ?? []).map((line) => line.metric)]) {
    const base = { id: metric.id, name: metric.name, unit: metric.unit, ...(metric.note ? { note: metric.note } : {}) };
    const total = toDate > 3 ? read(release, metric, quarter, toDate) : null;
    const direct = read(release, metric, quarter, 3);
    if (direct) {
      let yearAgo = read(release, metric, quarter - 4, 3);
      const printed = yearAgo !== null;
      // Azure's growth rate is printed without last year's, which the release from a year ago has. So is a figure
      // that stands in a sentence.
      if (!yearAgo && (metric.unit === "percent" || metric.rules.some((rule) => rule.sentence))) {
        const older = await edgar.release(quarter - 4, asOf);
        yearAgo = older && read(older, metric, quarter - 4, 3);
      }
      figures.push({
        ...base,
        value: direct.value,
        precision: direct.precision,
        before: yearAgo && { value: yearAgo.value, label: "year_ago", ...(printed ? {} : { fromOlderRelease: true }) },
        yearToDate: total?.value ?? null,
        row: direct.row,
        at: direct.at,
        urls: [direct.url ?? release.url],
      });
      continue;
    }

    const balance = read(release, metric, quarter, 0);
    if (balance) {
      const other = release.values.find(
        (v) => v.metric === metric.id && v.period.months === 0 && quarterIndex(v.period) < quarter,
      );
      figures.push({
        ...base,
        value: balance.value,
        precision: balance.precision,
        before: other ? { value: other.value, label: "last_fiscal_year_end" } : null,
        yearToDate: null,
        row: balance.row,
        at: balance.at,
        urls: [balance.url ?? release.url],
      });
      continue;
    }

    if (!total || metric.unit !== "USD") continue;
    previous ??= await edgar.release(quarter - 1, asOf);
    const earlier = previous && read(previous, metric, quarter - 1, (toDate - 3) as Period["months"]);
    if (!previous || !earlier) continue;
    const totalYearAgo = read(release, metric, quarter - 4, toDate);
    const earlierYearAgo = read(previous, metric, quarter - 5, (toDate - 3) as Period["months"]);
    figures.push({
      ...base,
      value: total.value - earlier.value,
      precision: Math.max(total.precision, earlier.precision),
      before: totalYearAgo && earlierYearAgo && { value: totalYearAgo.value - earlierYearAgo.value, label: "year_ago" },
      yearToDate: total.value,
      formula: `first ${toDate} months less first ${toDate - 3} months`,
      row: total.row,
      at: total.at,
      urls: [total.url ?? release.url, earlier.url ?? previous.url],
    });
  }

  if (bestEffort) figures = await checkedFigures(edgar, release, figures, asOf);

  for (const computed of computedMetrics(edgar.company)) {
    const parts = computed.parts.map((id) => figures.find((f) => f.id === id)).filter((f) => f !== undefined);
    if (parts.length < computed.parts.length) continue;
    const from = (pick: (f: Figure) => number | null) => compute(computed.kind, parts.map(pick));
    const value = from((f) => f.value);
    if (value === null) continue;
    const before = from((f) => f.before?.value ?? null);
    const inDollars = computed.kind === "difference";
    figures.push({
      id: computed.id,
      name: computed.name,
      unit: inDollars ? "USD" : "percent",
      value,
      precision: inDollars ? Math.max(...parts.map((f) => f.precision)) : 0.1,
      before: before === null ? null : { value: before, label: "year_ago" },
      yearToDate: from((f) => f.yearToDate),
      formula: formulaOf(computed),
      parts: computed.parts,
      ...(bestEffort ? { checked: parts.every((f) => f.checked) } : {}),
      urls: [...new Set(parts.flatMap((f) => f.urls))],
    });
  }
  return figures;
}
