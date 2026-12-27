import { checkCitations, shareScale } from "../agent/citations.ts";
import type { RunResult } from "../agent/loop.ts";
import { quarterIndex } from "../sec/periods.ts";
import type { Charts } from "./charts.ts";
import type { FilingView } from "./filing.ts";

/** The question behind a brief. The server writes it for a live one, so that a brief it keeps for other readers can only
 * have come from this. */
export const briefQuestion = (name: string, period: string) =>
  `Write an earnings brief for ${name}${name.endsWith("s") ? "’" : "’s"} ${period}.`;

/** Good enough to open a checked company's page: finished, and with every number matching its source. */
export const isClean = ({ stoppedEarly, citations }: RunResult) =>
  !stoppedEarly && citations.numbers > 0 && !citations.problems.length && !citations.unknownRefs.length;

/** Good enough to keep for every later reader, so that nobody pays for a second one. It has to be complete and have
 * numbers. Some of them may not match their source, because the page says how many do, to the first reader and the last. */
export const isWorthKeeping = ({ stoppedEarly, citations }: RunResult) =>
  citations.numbers > 0 && (!stoppedEarly || stoppedEarly === "tool limit" || stoppedEarly === "cost limit");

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
  /** Set when this isn't the newest quarter, because the newest has no brief yet. */
  newer?: string;
}

const quarterOf = (period: string) => {
  const [, quarter, year] = period.match(/^Q([1-4]) FY(\d{4})$/) ?? [];
  return quarter ? quarterIndex({ fiscalYear: Number(year), fiscalQuarter: Number(quarter) as 1 | 2 | 3 | 4 }) : null;
};

/** The quarter of the newest brief among these periods, such as "Q3 FY2026". */
export function newestQuarter(periods: string[]): number | null {
  const quarters = periods.map(quarterOf).filter((quarter) => quarter !== null);
  return quarters.length ? Math.max(...quarters) : null;
}

/** Checks a kept brief's numbers again, so that a better checker also helps the briefs from before it. */
export function rechecked(brief: NonNullable<CompanyPage["brief"]>): NonNullable<CompanyPage["brief"]> {
  const sources = shareScale(brief.result.sources);
  const citations = checkCitations(brief.result.answer, sources, brief.question);
  return { ...brief, result: { ...brief.result, sources, citations } };
}
