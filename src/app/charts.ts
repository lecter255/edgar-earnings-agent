import { change, short } from "../format.ts";
import type { Edgar } from "../sec/edgar.ts";
import { type Figure, quarterFigures } from "../sec/figures.ts";
import { periodLabel, quarterIndex } from "../sec/periods.ts";
import { latestRelease, metricSeries } from "../sec/series.ts";
import { refFor } from "../tools/tools.ts";

/** A number ready to draw and to read, with the ref that leads back to the filing. */
export interface Amount {
  name: string;
  value: number;
  label: string;
  ref: string | null;
}

export interface Charts {
  period: string;
  /** What revenue is made of. Null when the release doesn't split it. */
  segments: Amount[] | null;
  /** From cash the business made to what was left after investing and paying shareholders. */
  cash: { start: Amount; uses: Amount[]; left: Amount } | null;
  /** Where each $100 of sales went. The three add up to 100; profit is negative in a loss. */
  per100: { costOfRevenue: number; operatingExpenses: number; operatingProfit: number } | null;
  growth: { title: string; points: { period: string; percent: number; ref: string }[] };
  cashAgainstCapex: { period: string; cash: Amount; capex: Amount }[];
}

const GROWTH_QUARTERS = 8;
const CASH_QUARTERS = 5;
/** More business lines than this can't be told apart in one bar. */
const MOST_LINES = 7;
/** Leftover revenue smaller than this share is rounding, not a business line. */
const SMALLEST_OTHER = 0.004;

export async function charts(edgar: Edgar, quarter?: number): Promise<Charts | null> {
  const release = quarter === undefined ? await latestRelease(edgar) : await edgar.release(quarter);
  if (!release) return null;
  const { ticker, growth, segments, bestEffort } = edgar.company;
  const index = quarterIndex(release.period);
  const figures = await quarterFigures(edgar, release);
  const find = (id: string) => figures.find((f) => f.id === id);
  const amount = (f: Figure, name = f.name): Amount => ({
    name,
    value: f.value,
    label: short(f.value, f.unit),
    ref: refFor(ticker, index, f.id),
  });
  const worked = (name: string, value: number): Amount => ({
    name,
    value,
    label: short(value, "USD"),
    ref: null,
  });

  const revenue = find("revenue");
  const profit = find("operating_income");
  const cost = find("cost_of_revenue");
  const cash = find("operating_cash_flow");
  const capex = find("capex");

  const parts = [...segments, ...(release.lines ?? []).map((line) => line.metric.id)]
    .map(find)
    .filter((f) => f !== undefined);
  // AMD prints client and gaming both together and apart. Keep the total.
  const together = parts.some((f) => f.id === "client_gaming_revenue");
  let lines = parts
    .filter((f) => !(together && (f.id === "client_revenue" || f.id === "gaming_revenue")))
    .map((f) => amount(f, f.name.replace(/ (segment )?revenue$/, "")));
  const other = (revenue?.value ?? 0) - lines.reduce((sum, line) => sum + line.value, 0);
  if (revenue && other > revenue.value * SMALLEST_OTHER) lines.push(worked("Other", other));
  if (bestEffort && revenue) {
    // Sales between a company's own divisions are printed as a negative line, which a bar can't show. A small one can
    // be left out without giving a wrong picture.
    const negative = lines.filter((line) => line.value < 0).reduce((sum, line) => sum + line.value, 0);
    lines = -negative > revenue.value * 0.02 ? [] : lines.filter((line) => line.value > 0);
    if (lines.length > MOST_LINES) {
      const [largest, rest] = [lines.toSorted((a, b) => b.value - a.value), MOST_LINES - 1];
      const others = largest.slice(rest).reduce((sum, line) => sum + line.value, 0);
      lines = [...largest.slice(0, rest), worked("Other", others)];
    }
  }

  const uses = [
    capex && amount(capex, "Capital expenditures"),
    find("dividends") && amount(find("dividends")!, "Dividends"),
    find("buybacks") && amount(find("buybacks")!, "Share repurchases"),
  ].filter((use) => use !== undefined && use.value !== 0) as Amount[];

  const perHundred = (value: number) => Number(((value / revenue!.value) * 100).toFixed(1));

  const line = await metricSeries(edgar, growth.metric, index, GROWTH_QUARTERS);
  const cashSeries = await metricSeries(edgar, "operating_cash_flow", index, CASH_QUARTERS);
  const capexSeries = await metricSeries(edgar, "capex", index, CASH_QUARTERS);
  const quarterName = (q: number) =>
    refFor(ticker, q, "")
      .split(".")[1]!
      .replace(/(\d{4})Q(\d)/, "Q$2 FY$1");

  return {
    period: periodLabel(release.period),
    segments: lines.length > 1 ? lines : null,
    cash:
      cash && capex
        ? {
            start: amount(cash, "Cash from operations"),
            uses,
            left: worked(
              "Left over",
              uses.reduce((left, use) => left - use.value, cash.value),
            ),
          }
        : null,
    per100:
      revenue && cost && profit
        ? {
            costOfRevenue: perHundred(cost.value),
            operatingExpenses: perHundred(revenue.value - cost.value - profit.value),
            operatingProfit: perHundred(profit.value),
          }
        : null,
    growth: {
      title: growth.title,
      points: line.points.flatMap((p) => {
        const percent =
          line.unit === "percent"
            ? p.value
            : p.before === null
              ? null
              : Number.parseFloat(change(p.value, p.before, line.unit) ?? "");
        if (percent === null || Number.isNaN(percent)) return [];
        return [{ period: quarterName(p.quarter), percent, ref: refFor(ticker, p.quarter, growth.metric) }];
      }),
    },
    cashAgainstCapex: cashSeries.points.flatMap((made) => {
      const spent = capexSeries.points.find((p) => p.quarter === made.quarter);
      if (!spent) return [];
      const bar = (name: string, id: string, p: typeof made): Amount => ({
        name,
        value: p.value,
        label: short(p.value, "USD"),
        ref: refFor(ticker, p.quarter, id),
      });
      return [
        {
          period: quarterName(made.quarter),
          cash: bar("Cash from operations", "operating_cash_flow", made),
          capex: bar("Capital expenditures", "capex", spent),
        },
      ];
    }),
  };
}
