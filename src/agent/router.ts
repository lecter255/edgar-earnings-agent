import type { Effort, ModelId } from "../config.ts";
import { COMPANIES } from "../sec/companies.ts";

export interface Route {
  model: ModelId;
  effort: Effort;
  reason: string;
}

const ANALYSIS =
  /\b(brief|summar\w+|overview|recap|analy[sz]\w+|explain|why|how (?:is|are|did|does|has|have|do)|compar\w+|versus|vs\.?|trends?|outlook|risks?|bull|bear|drivers?|driving|thesis|assess|evaluate|walk me|deep dive|sustainab\w+|implications?|funding|fund(?:ed|s)?|market read|worr\w+|matters?|strateg\w+|think)\b/i;

const mentions = (question: string) => {
  const words = ` ${question.toLowerCase().replace(/[^a-z0-9&. ]+/g, " ")} `;
  return COMPANIES.filter((c) => c.aliases.some((alias) => words.includes(` ${alias} `))).length;
};

/** Picks a model by plain rules, so the choice costs nothing, takes no time and can be explained. */
export function route(question: string): Route {
  if (ANALYSIS.test(question)) return { model: "opus", effort: "high", reason: "asks for analysis" };
  if (mentions(question) > 1) return { model: "opus", effort: "high", reason: "covers several companies" };
  if (question.length > 200) return { model: "opus", effort: "high", reason: "is a long question" };
  return { model: "sonnet", effort: "medium", reason: "looks up specific figures" };
}

/** A conversation can move up to the larger model once, and stays there. Moving down would lose the thread:
 * the smaller model can't read the larger one's reasoning, and the prompt cache starts over. */
export function nextRoute(question: string, previous: Route | null): Route {
  const wanted = route(question);
  if (previous?.model !== "opus" || wanted.model === "opus") return wanted;
  return { model: "opus", effort: "medium", reason: "continues a conversation that needed analysis" };
}
