import type { Metric } from "./companies.ts";
import { type Edgar, indexUrl, type ParsedRelease } from "./edgar.ts";
import { quarterlySeries, type SeriesPoint } from "./facts.ts";
import type { Figure } from "./figures.ts";
import { isImpossible } from "./general.ts";
import { quarterIndex } from "./periods.ts";

/** Rounding, and small differences between a release and the report filed after it. */
const CLOSE = 0.005;
/** A year-ago figure can be restated by this much and still be the same line. */
const RESTATED = 0.2;

const near = (a: number, b: number, precision: number) =>
  Math.abs(a - b) <= Math.max(precision, Math.abs(b) * CLOSE, 1e-9);

/** What the company tagged for a metric, by quarter. Companies pick among several concepts for the same line, so
 * the one that agrees best with the figure printed in the release speaks for it. */
export async function taggedQuarters(
  edgar: Edgar,
  metric: Metric,
  quarter: number,
  figure: Figure | undefined,
  asOf?: string,
): Promise<{ points: Map<number, SeriesPoint>; agrees: boolean }> {
  const options = {
    fiscalYearEndMonth: edgar.company.fiscalYearEndMonth,
    count: 20,
    additive: metric.unit === "USD",
    ...(asOf ? { asOf } : {}),
  };
  let best: { points: Map<number, SeriesPoint>; score: number } | null = null;
  for (const concept of metric.concepts ?? []) {
    const points = new Map(
      quarterlySeries(await edgar.facts(concept), options).map((point) => [quarterIndex(point.period), point]),
    );
    if (!points.size) continue;
    const matches = (value: number | undefined, index: number) => {
      const tagged = points.get(index);
      return value !== undefined && tagged !== undefined && near(value, tagged.value, figure!.precision) ? 1 : 0;
    };
    const yearAgo = figure?.before?.label === "year_ago" ? figure.before.value : undefined;
    const score = figure ? matches(figure.value, quarter) * 2 + matches(yearAgo, quarter - 4) : 0;
    if (!best || score > best.score) best = { points, score };
  }
  return { points: best?.points ?? new Map(), agrees: (best?.score ?? 0) > 0 };
}

/** Compares figures read with general instructions with what the company tagged for the SEC. One that disagrees is
 * dropped, one the release lacks is filled in from the tags, and one with nothing to compare it to says so. */
export async function checkedFigures(
  edgar: Edgar,
  release: ParsedRelease,
  figures: Figure[],
  asOf?: string,
): Promise<Figure[]> {
  const quarter = quarterIndex(release.period);
  const kept = figures.filter((figure) => !edgar.company.metrics.some((metric) => metric.id === figure.id));
  const checked: Figure[] = [];
  for (const metric of edgar.company.metrics) {
    const figure = figures.find((f) => f.id === metric.id);
    const { points, agrees } = await taggedQuarters(edgar, metric, quarter, figure, asOf);
    const now = points.get(quarter);
    const before = points.get(quarter - 4);
    if (figure) {
      if (agrees) {
        checked.push({ ...figure, checked: true });
        continue;
      }
      const yearAgo = figure.before?.label === "year_ago" ? figure.before.value : null;
      const conflicts =
        isImpossible(metric.id, figure.value) ||
        now !== undefined ||
        (before !== undefined &&
          yearAgo !== null &&
          Math.abs(yearAgo - before.value) > Math.abs(before.value) * RESTATED);
      // An amount with no stated scale could be thousands or millions, so it needs something to vouch for it.
      if (!conflicts && !(metric.unit === "USD" && figure.precision <= 1)) {
        checked.push({ ...figure, checked: false });
        continue;
      }
    }
    if (!now) continue;
    checked.push({
      id: metric.id,
      name: metric.name,
      unit: metric.unit,
      value: now.value,
      precision: metric.unit === "USD" ? 1e6 : 0.01,
      before: before && now.period.months > 0 ? { value: before.value, label: "year_ago" } : null,
      yearToDate: null,
      ...(now.derived ? { formula: "one year-to-date total less the one before it" } : {}),
      note: "From the figures the company tagged in its quarterly or annual report. The release doesn’t show it in a form this app could read.",
      urls: now.accessions.map((accession) => indexUrl(edgar.company.cik, accession)),
      tagged: true,
      checked: true,
    });
  }
  // Business lines add up to the revenue that was read, so they're only as good as that.
  return checked.some((f) => f.id === "revenue" && !f.tagged) ? [...checked, ...kept] : checked;
}
