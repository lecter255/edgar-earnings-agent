import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkCitations, sourcesIn } from "../src/agent/citations.ts";
import { CASES } from "./cases.ts";
import { citationCheck, figureCheck } from "./grade.ts";
import { type Report, writeReport } from "./report.ts";

// Runs the citation and figure checks on a finished run again, after a fix to either. The answers and the judge's verdicts stay.
// Usage: tsx evals/regrade.ts <report.json> <folder with that run's evidence>
const [reportFile, evidenceDir] = process.argv.slice(2);
if (!reportFile || !evidenceDir) throw new Error("Usage: tsx evals/regrade.ts <report.json> <evidence folder>");
const report = JSON.parse(readFileSync(reportFile, "utf8")) as Report;

for (const run of report.runs) {
  const at = run.checks.findIndex((check) => check.name === citationCheck.name);
  if (at < 0) continue;
  const evidence = readFileSync(join(evidenceDir, `${run.id}-${run.rep}.txt`), "utf8").split("\n\n=====\n\n")[1] ?? "";
  const sources = evidence
    .split("\n\n")
    .map((call) => call.slice(call.indexOf("\n") + 1))
    .flatMap((result) => (result.startsWith("{") ? sourcesIn(JSON.parse(result)) : []));
  const { question, figures = [] } = CASES.find((c) => c.id === run.id)!;
  run.checks[at] = citationCheck.of(checkCitations(run.answer!, sources, question));
  for (const figure of figures) {
    const check = figureCheck(run.answer!, figure);
    run.checks[run.checks.findIndex(({ name }) => name === check.name)] = check;
  }
  run.pass = run.checks.every((check) => check.pass);
}
console.log(writeReport({ ...report, heldOutShown: report.heldOutShown ?? false }));
