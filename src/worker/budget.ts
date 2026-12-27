import { DurableObject } from "cloudflare:workers";
import { BUDGET, LIMITS } from "../config.ts";
import { type Allowance, allowanceAt } from "./allowance.ts";
import type { Env } from "./env.ts";
import { type LoggedRun, pacificDay, type RunKind, type Usage, type UsageDay } from "./usage.ts";

export type Permission =
  { ok: true } | { ok: false; reason: "budget" | "visitor limit" | "visitor share" | "no credit" };

/** What the usage page says about a run. */
export type About = Pick<LoggedRun, "company" | "kind" | "model">;

const HOUR = 3_600_000;
const DAYS_SHOWN = 31;
const RUNS_SHOWN = 40;
/** What a run is assumed to cost until it reports. Keeps many runs starting at once from overspending. */
const EXPECTED_RUN_USD = 0.2;

/** Counts what live runs spend on Claude, and how many each visitor starts. There is one for the whole app. */
export class Budget extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS spending (day TEXT PRIMARY KEY, usd REAL NOT NULL, runs INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, visitor TEXT NOT NULL, started INTEGER NOT NULL, running INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS visitors (visitor TEXT PRIMARY KEY, day TEXT NOT NULL, usd REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS pause (id INTEGER PRIMARY KEY CHECK (id = 1), until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS log (
        id TEXT PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, company TEXT NOT NULL, kind TEXT NOT NULL,
        model TEXT NOT NULL, usd REAL NOT NULL, running INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS log_at ON log (at);
      CREATE TABLE IF NOT EXISTS log_start (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL);
    `);
    ctx.storage.sql.exec("INSERT OR IGNORE INTO log_start VALUES (1, ?)", Date.now());
  }

  /** The `day` columns hold the allowance's period, which is a day except while the owner is testing. */
  private get allowance(): Allowance {
    return allowanceAt(new Date(), this.env.DAILY_BUDGET_USD);
  }

  private spentIn(period: string): number {
    return (
      this.ctx.storage.sql.exec<{ usd: number }>("SELECT usd FROM spending WHERE day = ?", period).toArray()[0]?.usd ??
      0
    );
  }

  private isPaused(): boolean {
    const [pause] = this.ctx.storage.sql.exec<{ until: number }>("SELECT until FROM pause").toArray();
    return pause !== undefined && pause.until > Date.now();
  }

  /** Closes live questions for a while, after Anthropic refused a call for lack of credit. */
  pause(): void {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO pause VALUES (1, ?)", Date.now() + BUDGET.pauseMs);
  }

  private count(where: string, ...values: (string | number)[]): number {
    return this.ctx.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM runs WHERE ${where}`, ...values).one().n;
  }

  /** Whether another live run would fit in the budget. */
  isOpen(): boolean {
    if (this.isPaused()) return false;
    const { period, usd } = this.allowance;
    // A run that never reported back, because its object was restarted, stops counting after its time limit.
    const running = this.count("running = 1 AND started > ?", Date.now() - LIMITS.runMs);
    return this.spentIn(period) + running * EXPECTED_RUN_USD < usd;
  }

  start(runId: string, visitor: string, { company, kind, model }: About): Permission {
    if (this.isPaused()) return { ok: false, reason: "no credit" };
    const { sql } = this.ctx.storage;
    const { period, usd, visitorShare, runsPerVisitorPerHour } = this.allowance;
    sql.exec("DELETE FROM runs WHERE started < ?", Date.now() - HOUR);
    if (this.count("visitor = ?", visitor) >= runsPerVisitorPerHour) return { ok: false, reason: "visitor limit" };
    sql.exec("DELETE FROM visitors WHERE day <> ?", period);
    const own = sql.exec<{ usd: number }>("SELECT usd FROM visitors WHERE visitor = ?", visitor).toArray()[0]?.usd ?? 0;
    const ownRunning = this.count("visitor = ? AND running = 1 AND started > ?", visitor, Date.now() - LIMITS.runMs);
    if (visitorShare < 1 && own + ownRunning * EXPECTED_RUN_USD >= usd * visitorShare)
      return { ok: false, reason: "visitor share" };
    if (!this.isOpen()) return { ok: false, reason: "budget" };
    sql.exec("INSERT INTO runs VALUES (?, ?, ?, 1)", runId, visitor, Date.now());
    sql.exec("INSERT INTO spending VALUES (?, 0, 1) ON CONFLICT (day) DO UPDATE SET runs = runs + 1", period);
    const now = Date.now();
    sql.exec("INSERT INTO log VALUES (?, ?, ?, ?, ?, ?, 0, 1)", runId, now, pacificDay(now), company, kind, model);
    return { ok: true };
  }

  spend(runId: string, usd: number, visitor: string): void {
    const { sql } = this.ctx.storage;
    sql.exec("UPDATE log SET usd = usd + ? WHERE id = ?", usd, runId);
    const { period } = this.allowance;
    sql.exec(
      "INSERT INTO visitors VALUES (?, ?, ?) ON CONFLICT (visitor) DO UPDATE SET usd = usd + excluded.usd",
      visitor,
      period,
      usd,
    );
    sql.exec(
      "INSERT INTO spending VALUES (?, ?, 0) ON CONFLICT (day) DO UPDATE SET usd = usd + excluded.usd",
      period,
      usd,
    );
  }

  /** `turnedAwayBy` names the model that found the question off topic, if one did. */
  finish(runId: string, turnedAwayBy?: string): void {
    const { sql } = this.ctx.storage;
    sql.exec("UPDATE runs SET running = 0 WHERE id = ?", runId);
    sql.exec("UPDATE log SET running = 0 WHERE id = ?", runId);
    if (turnedAwayBy) sql.exec("UPDATE log SET kind = 'off topic', model = ? WHERE id = ?", turnedAwayBy, runId);
  }

  usage(): Usage {
    const { sql } = this.ctx.storage;
    const { period, usd, ends } = this.allowance;
    const sum = (table: "spending" | "log", runs: string) =>
      sql
        .exec<{ usd: number; runs: number }>(
          `SELECT COALESCE(SUM(usd), 0) AS usd, COALESCE(${runs}, 0) AS runs FROM ${table}`,
        )
        .one();
    const total = sum("spending", "SUM(runs)");
    const logged = sum("log", "COUNT(*)");
    return {
      open: this.isOpen(),
      budget: { usd, spent: this.spentIn(period), ends },
      total,
      since: sql.exec<{ at: number }>("SELECT at FROM log_start").one().at,
      before: { usd: total.usd - logged.usd, runs: total.runs - logged.runs },
      days: sql
        .exec<UsageDay & Record<string, SqlStorageValue>>(
          `SELECT day, SUM(usd) AS usd, SUM(kind = 'brief') AS briefs, SUM(kind = 'follow-up') AS followUps,
            SUM(kind = 'off topic') AS offTopic FROM log GROUP BY day ORDER BY day DESC LIMIT ?`,
          DAYS_SHOWN,
        )
        .toArray(),
      runs: sql
        .exec<{ at: number; company: string; kind: string; model: string; usd: number; running: number }>(
          "SELECT at, company, kind, model, usd, running FROM log ORDER BY at DESC LIMIT ?",
          RUNS_SHOWN,
        )
        .toArray()
        // A run that never reported back isn't running any more.
        .map((run) => ({
          ...run,
          kind: run.kind as RunKind,
          running: run.running === 1 && run.at > Date.now() - LIMITS.runMs,
        })),
    };
  }
}
