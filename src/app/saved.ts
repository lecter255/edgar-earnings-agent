import type { RunResult } from "../agent/loop.ts";
import type { Charts } from "./charts.ts";
import type { FilingView } from "./filing.ts";

/** A finished run kept as a file, so the page has something to show without spending anything. */
export interface SavedBrief {
  savedOn: string;
  question: string;
  result: RunResult;
  filing: FilingView;
  charts: Charts;
}
