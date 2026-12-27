import { type Period, quarterIndex, toPeriod } from "./periods.ts";

/** One reported fact from data.sec.gov/api/xbrl/companyconcept. */
export interface Fact {
  start?: string;
  end: string;
  val: number;
  accn: string;
  form: string;
  filed: string;
}

export interface SeriesPoint {
  period: Period;
  value: number;
  /** True when the quarter is a subtraction of two reported totals. */
  derived: boolean;
  /** The filings the value came from. Two when derived. */
  accessions: string[];
}

const DAY = 86_400_000;

function monthsBetween(start: string, end: string): Period["months"] | null {
  const days = (Date.parse(end) - Date.parse(start)) / DAY;
  // 13 to 14 weeks for most, then each further quarter. A 53rd week adds seven days.
  for (const [months, low, high] of [
    // Retailers and food makers count in weeks: 12 or 16 to a quarter, 24 or 28 to a half.
    [3, 80, 120],
    [6, 165, 200],
    [9, 250, 285],
    [12, 350, 373],
  ] as const) {
    if (days >= low && days <= high) return months;
  }
  return null;
}

/** Turns raw facts into the last `count` fiscal quarters, as they were known on `asOf`.
 * Cash flow facts are year to date, and fiscal fourth quarters exist only inside the annual total, so those
 * quarters are found by subtraction. Per-share amounts don't subtract, because the share count changes. */
export function quarterlySeries(
  facts: Fact[],
  options: { fiscalYearEndMonth: number; count: number; asOf?: string; additive: boolean },
): SeriesPoint[] {
  // Proxy statements carry facts too, and Arista's 2026 one tags net income in millions as if it were dollars.
  const known = facts.filter((f) => /^10-[KQ]/.test(f.form) && (!options.asOf || f.filed <= options.asOf));

  // The same span is filed again a year later, sometimes restated. The latest filing wins.
  const latest = new Map<string, Fact>();
  for (const fact of known) {
    const key = `${fact.start ?? ""}/${fact.end}`;
    const other = latest.get(key);
    if (!other || fact.filed >= other.filed) latest.set(key, fact);
  }

  const instants = new Map<number, SeriesPoint>();
  const spans = new Map<string, { fact: Fact; period: Period }>();
  for (const fact of latest.values()) {
    const months = fact.start ? monthsBetween(fact.start, fact.end) : 0;
    if (months === null) continue;
    const period = toPeriod(fact.end, months, options.fiscalYearEndMonth);
    if (months === 0)
      instants.set(quarterIndex(period), { period, value: fact.val, derived: false, accessions: [fact.accn] });
    // A span counts as year to date only if it ends in the quarter its length implies.
    else if (months === 3 || months === period.fiscalQuarter * 3)
      spans.set(`${quarterIndex(period)}/${months}`, { fact, period });
  }

  const quarters = new Map<number, SeriesPoint>(instants);
  for (const { fact, period } of spans.values()) {
    const index = quarterIndex(period);
    const direct = spans.get(`${index}/3`);
    if (direct) {
      quarters.set(index, {
        period: direct.period,
        value: direct.fact.val,
        derived: false,
        accessions: [direct.fact.accn],
      });
      continue;
    }
    const before = spans.get(`${index - 1}/${period.months - 3}`);
    if (!before || !options.additive) continue;
    quarters.set(index, {
      period: { ...period, months: 3 },
      value: fact.val - before.fact.val,
      derived: true,
      accessions: [fact.accn, before.fact.accn],
    });
  }

  return [...quarters.entries()]
    .sort(([a], [b]) => b - a)
    .slice(0, options.count)
    .map(([, point]) => point);
}
