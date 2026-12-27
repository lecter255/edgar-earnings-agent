import type { Effort, ModelId } from "../config.ts";

export interface Route {
  model: ModelId;
  effort: Effort;
  /** Finishes the sentence "This question …" for the reader. */
  reason: string;
}

/** A brief is written once for each company's quarter and read by everyone after that, so it's worth more thought. */
export const BRIEF: Route = { model: "opus", effort: "high", reason: "asks for a brief that every reader will get" };

/** A follow-up is paid for each time, and one reader sees it. In the evals, low effort got figures right as often. */
export const FOLLOW_UP: Route = { model: "opus", effort: "low", reason: "is a follow-up" };
