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
  models: { opus: string; sonnet: string };
  judge: string;
  reps: number;
  split: string;
  judgeCheck: { flaw: string; caught: boolean }[];
  runs: CaseRun[];
}

const rate = (runs: CaseRun[]) => {
  if (!runs.length) return "–";
  const passed = runs.filter((run) => run.pass).length;
  return `${passed} of ${runs.length} (${Math.round((passed / runs.length) * 100)}%)`;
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
  const failures = runs.filter((r) => !r.pass);
  const checks = done.flatMap((r) => r.checks);
  return `# ${report.name}, ${report.date}

${report.setup}. Models: \`${report.models.opus}\` and \`${report.models.sonnet}\`. Judge: \`${report.judge}\`. ${new Set(runs.map((r) => r.id)).size} cases, ${report.reps} runs each.

A run passes only if every one of its checks passes. ${checks.filter((c) => c.pass).length} of ${checks.length} single checks passed.

| Group | Tuning cases | Held-out cases |
|---|---|---|
${groups.map((g) => `| ${g} | ${rate(runs.filter((r) => r.group === g && !r.heldOut))} | ${rate(runs.filter((r) => r.group === g && r.heldOut))} |`).join("\n")}
| **All** | **${rate(runs.filter((r) => !r.heldOut))}** | **${rate(runs.filter((r) => r.heldOut))}** |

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
    ? `A passing brief was spoiled in ${report.judgeCheck.length} known ways and judged again.\n\n${report.judgeCheck.map((c, i) => `${i + 1}. It ${c.flaw}: ${c.caught ? "caught" : "**missed**"}.`).join("\n")}`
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

${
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

/** Writes the numbers as JSON and the story as Markdown, and returns the Markdown file's path. */
export function writeReport(report: Report): string {
  const dir = join(import.meta.dirname, "reports");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${report.date}-${report.name}`);
  writeFileSync(`${file}.json`, `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(`${file}.md`, markdown(report));
  return `${file}.md`;
}
