import type { Metric, Unit } from "./companies.ts";
import { type Edgar, indexUrl, type ParsedRelease } from "./edgar.ts";
import { type Fact, quarterlySeries, type SeriesPoint } from "./facts.ts";
import { quarterFigures } from "./figures.ts";
import { quarterIndex, toPeriod } from "./periods.ts";

/** One quarter of one metric. */
export interface Point {
  quarter: number;
  value: number;
  precision: number;
  /** The same quarter a year earlier. */
  before: number | null;
  url: string;
  /** Found by subtracting one year-to-date total from another. */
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

/** The newest quarter with a readable release. Companies sometimes file an early estimate first. */
export async function latestRelease(edgar: Edgar, asOf?: string): Promise<ParsedRelease | null> {
  const [newest] = await edgar.releaseFilings(asOf);
  if (!newest) return null;
  const index = quarterIndex(toPeriod(newest.filed, 3, edgar.company.fiscalYearEndMonth));
  for (let back = 0; back < 4; back++) {
    const release = await edgar.release(index - back, asOf);
    if (release) return release;
  }
  return null;
}

export interface Series {
  unit: Unit;
  /** Oldest first. */
  points: Point[];
  /** Quarters with no figure. */
  gaps: number[];
}

/** A metric, or one computed from others, for the `count` quarters up to `newest`. */
export async function metricSeries(
  edgar: Edgar,
  id: string,
  newest: number,
  count: number,
  asOf?: string,
): Promise<Series> {
  const metric = edgar.company.metrics.find((m) => m.id === id);
  const fromFacts = metric ? await pointsFromFacts(edgar, metric, count, asOf) : [];
  const points: Point[] = [];
  const gaps: number[] = [];
  let unit: Unit = metric?.unit ?? "percent";
  for (let q = newest; q > newest - count; q--) {
    const fact = fromFacts.find((p) => p.quarter === q);
    if (fact) {
      points.push(fact);
      continue;
    }
    const release = await edgar.release(q, asOf);
    const figure = release && (await quarterFigures(edgar, release, asOf)).find((f) => f.id === id);
    if (!figure) {
      gaps.push(q);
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
  return { unit, points: points.reverse(), gaps: gaps.reverse() };
}
