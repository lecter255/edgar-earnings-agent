import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Usage } from "../src/agent/provider.ts";
import { CASES, type Group } from "./cases.ts";
import type { Check } from "./grade.ts";

export interface CaseRun {
  id: string;
  group: Group;
  heldOut: boolean;
  rep: number;
  pass: boolean;
  checks: Check[];
  error?: string;
  answer?: string;
  model?: string;
  effort?: string;
  tools?: string[];
  totalMs?: number;
  firstAnswerMs?: number | null;
  usage?: Usage;
  costUsd?: number;
  judgeCostUsd?: number;
}

export interface Report {
  name: string;
  date: string;
  setup: string;
  models: Record<string, string>;
  judge: string;
  reps: number;
  split: string;
  judgeCheck: { flaw: string; caught: boolean }[];
  /** Whether the unspoiled brief was judged again too. Runs before the final one didn't do that. */
  judgeControl?: boolean;
  /** Whether answers and failures of held-out cases are in the report. They stay out until tuning has ended. */
  heldOutShown: boolean;
  runs: CaseRun[];
}

const rate = (runs: CaseRun[]) => {
  if (!runs.length) return "–";
  const passed = runs.filter((run) => run.pass).length;
  return `${passed} of ${runs.length} (${Math.round((passed / runs.length) * 100)}%)`;
};

/** The range the true pass rate is likely in (95% Wilson interval), as far as these runs can tell. */
const range = (runs: CaseRun[]) => {
  const n = runs.length;
  if (!n) return "–";
  const p = runs.filter((run) => run.pass).length / n;
  const z = 1.96;
  const center = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return `${Math.round((center - half) * 100)}% to ${Math.round((center + half) * 100)}%`;
};

const middle = (values: number[], at = 0.5) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * at))] ?? 0;
};
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const cell = (text: string) => text.replaceAll("|", "\\|").replace(/\s+/g, " ");

function markdown(report: Report): string {
  const { runs } = report;
  const groups = [...new Set(runs.map((r) => r.group))];
  const done = runs.filter((r) => r.totalMs !== undefined);
  const setups = [...new Set(done.map((r) => `${r.model}, ${r.effort} effort`))].sort();
  const total = (pick: (run: CaseRun) => number | undefined) => runs.reduce((sum, run) => sum + (pick(run) ?? 0), 0);
  const hidden = report.heldOutShown ? [] : runs.filter((r) => !r.pass && r.heldOut);
  const failures = runs.filter((r) => !r.pass && !hidden.includes(r));
  const checks = done.flatMap((r) => r.checks);
  return `# ${report.name}, ${report.date}

${report.setup}. Models: ${Object.values(report.models)
    .map((id) => `\`${id}\``)
    .join(" and ")}. Judge: \`${report.judge}\`. ${new Set(runs.map((r) => r.id)).size} cases, ${report.reps} runs each.

A run passes only if every one of its checks passes. ${checks.filter((c) => c.pass).length} of ${checks.length} single checks passed.

| Group | ${report.split.startsWith("fresh") ? "Fresh cases" : "Tuning cases"} | Held-out cases |
|---|---|---|
${groups.map((g) => `| ${g} | ${rate(runs.filter((r) => r.group === g && !r.heldOut))} | ${rate(runs.filter((r) => r.group === g && r.heldOut))} |`).join("\n")}
| **All** | **${rate(runs.filter((r) => !r.heldOut))}** | **${rate(runs.filter((r) => r.heldOut))}** |
| 95% range | ${range(runs.filter((r) => !r.heldOut))} | ${range(runs.filter((r) => r.heldOut))} |

The range treats every run as independent. Three runs of one question aren't quite, so the real one is a little wider.

| Setup | Runs | Pass | Until first words, median | Total, median | Total, 90th percentile | Tool calls, median | Cost, average |
|---|---|---|---|---|---|---|---|
${setups
  .map((setup) => {
    const own = done.filter((r) => `${r.model}, ${r.effort} effort` === setup);
    const times = own.map((r) => r.totalMs!);
    const cost = own.reduce((sum, r) => sum + r.costUsd!, 0) / own.length;
    return `| ${setup} | ${own.length} | ${rate(own)} | ${seconds(middle(own.map((r) => r.firstAnswerMs ?? r.totalMs!)))} | ${seconds(middle(times))} | ${seconds(middle(times, 0.9))} | ${middle(own.map((r) => r.tools!.length))} | $${cost.toFixed(3)} |`;
  })
  .join("\n")}

Tokens: ${total((r) => r.usage?.input).toLocaleString("en-US")} new input, ${total((r) => r.usage?.cacheRead).toLocaleString("en-US")} read from cache, ${total((r) => r.usage?.cacheWrite).toLocaleString("en-US")} written to cache, ${total((r) => r.usage?.output).toLocaleString("en-US")} output. Cost: $${total((r) => r.costUsd).toFixed(2)} for the agent and $${total((r) => r.judgeCostUsd).toFixed(2)} for the judge.
SEC responses are replayed from disk, so tool time is shorter than in the live app.

## Can the judge be trusted?

${
  report.judgeCheck.length
    ? `${report.judgeControl ? `A passing brief was judged again as it was, and spoiled in ${report.judgeCheck.length} known ways. A flaw counts as caught only if the statement it breaks fails, and that statement held for the unspoiled brief.` : `A passing brief was spoiled in ${report.judgeCheck.length} known ways and judged again. A flaw counted as caught if any statement failed, which is a weaker test than the final run's.`}\n\n${report.judgeCheck.map((c, i) => `${i + 1}. It ${c.flaw}: ${c.caught ? "caught" : "**missed**"}.`).join("\n")}`
    : "Not checked in this run."
}

## Cases

| Case | Question | Passed |
|---|---|---|
${[...new Set(runs.map((r) => r.id))]
  .map((id) => {
    const own = runs.filter((r) => r.id === id);
    const { question, heldOut } = CASES.find((c) => c.id === id)!;
    return `| ${id}${heldOut ? " (held out)" : ""} | ${cell(question)} | ${own.filter((r) => r.pass).length} of ${own.length} |`;
  })
  .join("\n")}

## Failures

${hidden.length ? `${hidden.length} held-out runs failed. What went wrong stays out of this report until tuning has ended.\n\n` : ""}${
  failures.length
    ? failures
        .map((run) => {
          const why = run.error
            ? [`It crashed: ${run.error}`]
            : run.checks.filter((c) => !c.pass).map((c) => `${c.name}${c.detail ? `: ${c.detail}` : ""}`);
          return `### ${run.id}, run ${run.rep + 1}\n\n${why.map((w, i) => `${i + 1}. ${w.replace(/\s+/g, " ")}`).join("\n")}`;
        })
        .join("\n\n")
    : "None."
}
`;
}

const withheld = ({ checks: _checks, answer: _answer, error, ...run }: CaseRun): CaseRun => ({
  ...run,
  checks: [],
  ...(error ? { error: "withheld" } : {}),
});

/** Writes the numbers as JSON and the story as Markdown, and returns the Markdown file's path. */
export function writeReport(full: Report): string {
  const runs = full.heldOutShown ? full.runs : full.runs.map((run) => (run.heldOut ? withheld(run) : run));
  const report = { ...full, runs };
  const dir = join(import.meta.dirname, "reports");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${report.date}-${report.name}`);
  writeFileSync(`${file}.json`, `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(`${file}.md`, markdown(report));
  return `${file}.md`;
}
