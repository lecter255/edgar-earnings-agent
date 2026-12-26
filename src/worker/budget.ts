import { DurableObject } from "cloudflare:workers";
import { DEFAULT_DAILY_BUDGET_USD, LIMITS } from "../config.ts";
import type { Env } from "./env.ts";

export type Permission = { ok: true } | { ok: false; reason: "daily budget" | "visitor limit" | "visitor share" };

const HOUR = 3_600_000;
/** What a run is assumed to cost until it reports. Keeps many runs starting at once from overspending. */
const EXPECTED_RUN_USD = 0.2;

const today = () => new Date().toISOString().slice(0, 10);

/** Counts what live runs spend on Claude, and how many each visitor starts. There is one for the whole app. */
export class Budget extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS spending (day TEXT PRIMARY KEY, usd REAL NOT NULL, runs INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, visitor TEXT NOT NULL, started INTEGER NOT NULL, running INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS visitors (visitor TEXT PRIMARY KEY, day TEXT NOT NULL, usd REAL NOT NULL);
    `);
  }

  private get limit(): number {
    const set = Number(this.env.DAILY_BUDGET_USD);
    return this.env.DAILY_BUDGET_USD === undefined || Number.isNaN(set) ? DEFAULT_DAILY_BUDGET_USD : set;
  }

  private spentToday(): number {
    return (
      this.ctx.storage.sql.exec<{ usd: number }>("SELECT usd FROM spending WHERE day = ?", today()).toArray()[0]?.usd ??
      0
    );
  }

  private count(where: string, ...values: (string | number)[]): number {
    return this.ctx.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM runs WHERE ${where}`, ...values).one().n;
  }

  /** Whether another live run would fit in today's budget. */
  isOpen(): boolean {
    // A run that never reported back, because its object was restarted, stops counting after its time limit.
    const running = this.count("running = 1 AND started > ?", Date.now() - LIMITS.runMs);
    return this.spentToday() + running * EXPECTED_RUN_USD < this.limit;
  }

  start(runId: string, visitor: string): Permission {
    const { sql } = this.ctx.storage;
    sql.exec("DELETE FROM runs WHERE started < ?", Date.now() - HOUR);
    if (this.count("visitor = ?", visitor) >= LIMITS.runsPerVisitorPerHour)
      return { ok: false, reason: "visitor limit" };
    sql.exec("DELETE FROM visitors WHERE day < ?", today());
    const own = sql.exec<{ usd: number }>("SELECT usd FROM visitors WHERE visitor = ?", visitor).toArray()[0]?.usd ?? 0;
    const ownRunning = this.count("visitor = ? AND running = 1 AND started > ?", visitor, Date.now() - LIMITS.runMs);
    if (own + ownRunning * EXPECTED_RUN_USD >= this.limit * LIMITS.visitorShare)
      return { ok: false, reason: "visitor share" };
    if (!this.isOpen()) return { ok: false, reason: "daily budget" };
    sql.exec("INSERT INTO runs VALUES (?, ?, ?, 1)", runId, visitor, Date.now());
    sql.exec("INSERT INTO spending VALUES (?, 0, 1) ON CONFLICT (day) DO UPDATE SET runs = runs + 1", today());
    return { ok: true };
  }

  spend(usd: number, visitor: string): void {
    const { sql } = this.ctx.storage;
    sql.exec(
      "INSERT INTO visitors VALUES (?, ?, ?) ON CONFLICT (visitor) DO UPDATE SET usd = usd + excluded.usd",
      visitor,
      today(),
      usd,
    );
    sql.exec(
      "INSERT INTO spending VALUES (?, ?, 0) ON CONFLICT (day) DO UPDATE SET usd = usd + excluded.usd",
      today(),
      usd,
    );
  }

  finish(runId: string): void {
    this.ctx.storage.sql.exec("UPDATE runs SET running = 0 WHERE id = ?", runId);
  }
}
