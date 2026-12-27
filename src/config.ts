/** The numbers and model choices someone might want to change, in one place. */

export type ModelId = "opus" | "haiku";
export type Effort = "low" | "medium" | "high";

export interface Model {
  /** Pinned, because Anthropic has no alias for "latest". `pnpm models` checks for newer ones, and the evals decide. */
  id: string;
  name: string;
  /** Dollars per million tokens. */
  price: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export const MODELS: Record<ModelId, Model> = {
  opus: {
    id: "claude-opus-5-6",
    name: "Claude Opus 5.6",
    price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  },
  haiku: {
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  },
};

/** How hard Opus thinks about a follow-up. "medium" because only people with the access code can ask. Each follow-up is
 * paid for, so look at this again before anyone may ask without it. The evals tested "low" too. */
export const FOLLOW_UP_EFFORT: Effort = "medium";

export const LIMITS = {
  /** Model calls that may ask for tools in one run. After that it has to answer with what it has. */
  toolRounds: 8,
  /** After this long, the run asks for an answer instead of more tools. */
  wrapUpAfterMs: 150_000,
  /** After this long, the run is cut off. */
  runMs: 240_000,
  /** After spending this much on Claude, the run asks for an answer instead of more tools. */
  wrapUpAfterUsd: 0.5,
  questionLength: 600,
  questionsPerConversation: 6,
  runsPerVisitorPerHour: 10,
  /** How often a brief that came out unusable may be tried again in a day. Everyone's tries count together. */
  briefTriesPerDay: 2,
  /** The most of a day's budget that one visitor can use. */
  visitorShare: 0.5,
  mcpRequestsPerVisitorPerMinute: 30,
  secRequestsPerSecond: 5,
  /** A request that would wait longer than this for its turn at the SEC is refused instead. */
  secQueueMs: 15_000,
  /** Far more than a question or an MCP call needs. */
  requestBytes: 50_000,
};

/** What live runs may spend on Claude. Saved briefs keep working after it runs out. */
export const BUDGET = {
  /** For each UTC day, unless DAILY_BUDGET_USD says otherwise. */
  dailyUsd: 10,
  /** One amount for the whole time until December 28, 2026, 8 PM Pacific, so that the owner can try the app at length.
   * One person may use all of it. */
  testing: {
    until: "2026-12-29T04:00:00Z",
    period: "testing",
    usd: 20,
    visitorShare: 1,
    runsPerVisitorPerHour: 40,
  },
  /** How long live questions stay closed after Anthropic says there's no credit left. Then one question tries again. */
  pauseMs: 15 * 60_000,
};
