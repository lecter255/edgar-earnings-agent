import type { RunResult } from "../agent/loop.ts";
import type { Charts } from "./charts.ts";
import type { FilingView } from "./filing.ts";

/** The question behind a brief. The server writes it for a live one, so that a brief it keeps for other readers can only
 * have come from this. */
export const briefQuestion = (name: string, period: string) =>
  `Write an earnings brief for ${name}${name.endsWith("s") ? "’" : "’s"} ${period}.`;

/** A brief other readers may see: finished, and with every number matching its source. */
export const isClean = ({ stoppedEarly, citations }: RunResult) =>
  !stoppedEarly && citations.numbers > 0 && !citations.problems.length && !citations.unknownRefs.length;

/** A finished run kept as a file, so the page has something to show without spending anything. */
export interface SavedBrief {
  savedOn: string;
  question: string;
  result: RunResult;
  filing: FilingView;
  charts: Charts;
}

/** What the page shows for a company nobody has checked by hand. It has no brief until someone asks for the first one. */
export interface CompanyPage {
  ticker: string;
  filing: FilingView;
  charts: Charts;
  brief: Pick<SavedBrief, "savedOn" | "question" | "result"> | null;
}
