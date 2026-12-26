import { type CitationCheck, quantitiesIn } from "../src/agent/citations.ts";
import type { AgentRun } from "./agent.ts";
import type { Case, Expected } from "./cases.ts";
import type { Verdict } from "./judge.ts";

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

/** The answer may round, but only as far as its own last digit, and by no more than 5%, which lets $1.27 billion
 * be $1.3 billion. */
function contains(answer: string, { value, unit }: Expected): boolean {
  return quantitiesIn(answer.replace(/\[\[[^\]]*\]\]/g, "")).some(
    (q) => q.unit === unit && Math.abs(q.value - value) <= q.tolerance * 1.001 && q.tolerance <= Math.abs(value) * 0.05,
  );
}

const show = ({ value, unit }: Expected) =>
  unit === "%" ? `${value}%` : value >= 1e6 ? `$${value / 1e9} billion` : `$${value}`;

const CITATIONS = "every number cited and matching";
export const citationCheck = {
  name: CITATIONS,
  of: ({ problems, unknownRefs }: CitationCheck): Check => ({
    name: CITATIONS,
    pass: problems.length === 0 && unknownRefs.length === 0,
    detail: [...problems.map((p) => `${p.number}: ${p.problem}`), ...unknownRefs].join("; "),
  }),
};

export const figureCheck = (answer: string, figure: Expected): Check => ({
  name: `gives ${show(figure)}`,
  pass: contains(answer, figure),
});

/** Everything that can be decided without a model. */
export function codeChecks(wanted: Case, { route, result, calls }: AgentRun, fixedRoute: boolean): Check[] {
  const { answer, citations, stoppedEarly } = result;
  const checks: Check[] = [
    { name: "finished", pass: !stoppedEarly && answer.length > 0, ...(stoppedEarly ? { detail: stoppedEarly } : {}) },
    citationCheck.of(citations),
  ];
  if (!fixedRoute) checks.push({ name: "routed as expected", pass: route.model === wanted.model, detail: route.model });
  for (const figure of wanted.figures ?? []) checks.push(figureCheck(answer, figure));
  if (wanted.tools) {
    const used = [...new Set(calls.map((call) => call.name))];
    checks.push({
      name: wanted.tools.length ? `uses ${wanted.tools.join(", ")}` : "uses no tools",
      pass: wanted.tools.length ? wanted.tools.every((tool) => used.includes(tool)) : used.length === 0,
      detail: used.join(", "),
    });
  }
  return checks;
}

export const judgeChecks = (verdicts: Verdict[]): Check[] =>
  verdicts.map(({ criterion, holds, why }) => ({ name: criterion, pass: holds, detail: why }));
