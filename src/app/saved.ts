import type { RunResult } from "../agent/loop.ts";
import type { Charts } from "./charts.ts";
import type { FilingView } from "./filing.ts";

/** The question behind a brief. The server writes it for a live one, so that a brief it keeps for other readers can only
 * have come from this. */
export const briefQuestion = (name: string, period: string) =>
  `Write an earnings brief for ${name}${name.endsWith("s") ? "’" : "’s"} ${period}.`;

/** Good enough to open a checked company's page: finished, and with every number matching its source. */
export const isClean = ({ stoppedEarly, citations }: RunResult) =>
  !stoppedEarly && citations.numbers > 0 && !citations.problems.length && !citations.unknownRefs.length;

/** The share of numbers that match their source, or null for a live brief that isn't good enough to keep for other
 * readers. A few that the check couldn't place are fine, since the page says how many. None may contradict its source. */
export function keepingScore({ stoppedEarly, citations }: RunResult): number | null {
  const { numbers, matched, problems, unknownRefs } = citations;
  if (stoppedEarly || !numbers || unknownRefs.length) return null;
  if (problems.some(({ problem }) => problem !== "doesn't match its source" && problem !== "no citation")) return null;
  return matched / numbers >= 0.9 ? matched / numbers : null;
}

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
