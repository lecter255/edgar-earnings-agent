import { type Effort, FOLLOW_UP_EFFORT, type ModelId } from "../config.ts";

export interface Route {
  model: ModelId;
  effort: Effort;
  /** Finishes the sentence "This question …" for the reader. */
  reason: string;
}

/** A brief is written once for each company's quarter and read by everyone after that, so it's worth more thought. */
export const BRIEF: Route = { model: "opus", effort: "high", reason: "asks for a brief that every reader will get" };

/** A follow-up is paid for each time, and one reader sees it. */
export const FOLLOW_UP: Route = { model: "opus", effort: FOLLOW_UP_EFFORT, reason: "is a follow-up" };
