import { BUDGET, LIMITS } from "../config.ts";

/** What live runs may spend, and for how long that amount has to last. */
export interface Allowance {
  /** Names the stretch of time. Spending is added up under this name, so a new one starts from zero. */
  period: string;
  usd: number;
  /** When the next one begins. */
  ends: string;
  /** The most of it that one visitor can use. */
  visitorShare: number;
  runsPerVisitorPerHour: number;
}

const DAY = 86_400_000;

/** A fixed amount until the testing period ends, then a daily one. The switch needs no deploy.
 * `dailyUsd` is the DAILY_BUDGET_USD setting, and "0" turns live runs off at any time. */
export function allowanceAt(now: Date, dailyUsd?: string): Allowance {
  const set = dailyUsd === undefined || dailyUsd.trim() === "" ? Number.NaN : Number(dailyUsd);
  const usual = {
    period: now.toISOString().slice(0, 10),
    usd: Number.isNaN(set) ? BUDGET.dailyUsd : set,
    ends: new Date(Math.floor(now.getTime() / DAY + 1) * DAY).toISOString(),
    visitorShare: LIMITS.visitorShare,
    runsPerVisitorPerHour: LIMITS.runsPerVisitorPerHour,
  };
  const { until, ...testing } = BUDGET.testing;
  return usual.usd > 0 && now < new Date(until) ? { ...testing, ends: until } : usual;
}
