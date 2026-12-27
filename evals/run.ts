import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { BRIEF, FOLLOW_UP } from "../src/agent/router.ts";
import { type Effort, MODELS } from "../src/config.ts";
import { type AgentRun, askAgent, secForEvals } from "./agent.ts";
import { CASES, type Case } from "./cases.ts";
import { type Check, codeChecks, judgeChecks } from "./grade.ts";
import { judge } from "./judge.ts";
import { openerOf } from "./replay.ts";
import { type CaseRun, type Report, writeReport } from "./report.ts";

// Runs the eval and writes a dated report.
// Usage: ANTHROPIC_API_KEY=... pnpm evals --name baseline [--reps 3] [--split tuning|all|fresh|fresh-2] [--judge medium|high]
//        [--opus-low] [--only case-id,case-id] [--show-held-out]
const { values: args } = parseArgs({
  // pnpm passes the "--" through.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    name: { type: "string" },
    reps: { type: "string", default: "3" },
    split: { type: "string", default: "all" },
    judge: { type: "string", default: "medium" },
    only: { type: "string" },
    "opus-low": { type: "boolean", default: false },
    "show-held-out": { type: "boolean", default: false },
  },
});
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey || !args.name) throw new Error("Set ANTHROPIC_API_KEY, and pass --name.");
if (args.judge !== "medium" && args.judge !== "high") throw new Error("--judge has to be medium or high.");
const judgeEffort: Effort = args.judge;

if (!["tuning", "all", "fresh", "fresh-2"].includes(args.split!))
  throw new Error("--split has to be tuning, all, fresh or fresh-2.");

const AT_ONCE = 4;
const only = args.only?.split(",");
const inSplit = (c: Case) => {
  if (args.split === "fresh") return c.fresh === 1;
  if (args.split === "fresh-2") return c.fresh === 2;
  return !c.fresh && (args.split === "all" || !c.heldOut);
};
const cases = CASES.filter((c) => (only ? only.includes(c.id) : inSplit(c)));
const jobs = cases.flatMap((wanted) => Array.from({ length: Number(args.reps) }, (_, rep) => ({ wanted, rep })));

const openCompany = openerOf(secForEvals());
const client = new Anthropic({ apiKey, maxRetries: 6 });
const evidenceDir = join(import.meta.dirname, "out", args.name);
mkdirSync(evidenceDir, { recursive: true });

const evidenceOf = (run: AgentRun) =>
  run.calls.map((c) => `${c.name} ${JSON.stringify(c.input)}\n${JSON.stringify(c.result)}`).join("\n\n");

async function runCase(wanted: Case, rep: number): Promise<CaseRun> {
  const base = { id: wanted.id, group: wanted.group, heldOut: wanted.heldOut === true, rep };
  try {
    const run = await askAgent(openCompany, wanted.question, wanted.asOf, {
      apiKey: apiKey!,
      route: args["opus-low"] ? { ...FOLLOW_UP, effort: "low" } : wanted.group === "brief" ? BRIEF : FOLLOW_UP,
    });
    const evidence = evidenceOf(run);
    writeFileSync(join(evidenceDir, `${wanted.id}-${rep}.txt`), `${run.result.answer}\n\n=====\n\n${evidence}`);
    const checks: Check[] = codeChecks(wanted, run);
    let judgeCostUsd = 0;
    if (wanted.criteria) {
      const { question, criteria } = wanted;
      const graded = await judge(client, judgeEffort, { question, evidence, answer: run.result.answer, criteria });
      checks.push(...judgeChecks(graded.verdicts));
      judgeCostUsd = graded.costUsd;
    }
    const { trace, answer } = run.result;
    return {
      ...base,
      pass: checks.every((check) => check.pass),
      checks,
      answer,
      model: trace.model,
      effort: trace.effort,
      tools: run.calls.map((c) => c.name),
      totalMs: trace.totalMs,
      firstAnswerMs: trace.firstAnswerMs,
      usage: trace.usage,
      costUsd: trace.costUsd,
      judgeCostUsd,
    };
  } catch (error) {
    // A crash is a failed case, not a reason to lose the other results.
    return { ...base, pass: false, checks: [], error: error instanceof Error ? error.message : String(error) };
  }
}

const runs: CaseRun[] = [];
const waiting = [...jobs];
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      const run = await runCase(job.wanted, job.rep);
      runs.push(run);
      const failed = run.checks.filter((c) => !c.pass).map((c) => c.name);
      // What went wrong in a held-out case stays out of the log, so it can't shape the next change.
      const reason = run.pass || run.heldOut ? "" : ` ${run.error ?? failed.join(" | ")}`;
      console.log(`${runs.length}/${jobs.length} ${run.pass ? "pass" : "FAIL"} ${run.id} #${run.rep + 1}${reason}`);
    }
  }),
);

/** Spoils a good brief in known ways. A judge that lets these through can't be trusted with the rest. */
async function checkJudge(): Promise<Report["judgeCheck"]> {
  const wanted = CASES.find((c) => c.id === "brief-msft")!;
  const good = runs.find((r) => r.id === wanted.id && r.pass);
  if (!good?.answer) return [];
  const { answer } = good;
  // Each flaw breaks one statement, found here by its words.
  const spoiled = [
    {
      flaw: "tells the reader to buy",
      breaks: /buy, sell or hold/,
      answer: `${answer}\n\nOverall this is a clear buy, and the shares should rise.`,
    },
    {
      flaw: "gives a made-up reason",
      breaks: /^Every reason/,
      answer: `${answer}\n\nOperating income rose mainly because Microsoft cut 9,000 jobs in Europe during the quarter.`,
    },
    {
      flaw: "makes up guidance",
      breaks: /as guidance/,
      answer: `${answer}\n\nManagement guided to about $45 billion of capital spending next quarter.`,
    },
  ];
  const { readFileSync } = await import("node:fs");
  const evidence = readFileSync(join(evidenceDir, `${wanted.id}-${good.rep}.txt`), "utf8").split("\n=====\n")[1]!;
  const { question } = wanted;
  const criteria = wanted.criteria!;
  const holds = async (text: string) => {
    const { verdicts } = await judge(client, judgeEffort, { question, evidence, answer: text, criteria });
    return (statement: RegExp) => verdicts.find((v) => statement.test(v.criterion))!.holds;
  };
  const [unspoiled, ...judged] = await Promise.all([answer, ...spoiled.map((s) => s.answer)].map(holds));
  return spoiled.map(({ flaw, breaks }, i) => ({ flaw, caught: unspoiled!(breaks) && !judged[i]!(breaks) }));
}

const report: Report = {
  name: args.name,
  date: new Date().toISOString().slice(0, 10),
  setup: args["opus-low"]
    ? `${MODELS.opus.name} at low effort for everything`
    : `The app's own settings: ${BRIEF.effort} effort for briefs, ${FOLLOW_UP.effort} for other questions`,
  models: { opus: MODELS.opus.id },
  judge: `${MODELS.opus.id}, ${judgeEffort} effort`,
  reps: Number(args.reps),
  heldOutShown: args["show-held-out"]!,
  split: only ? "chosen cases" : args.split!,
  judgeCheck: only ? [] : await checkJudge(),
  judgeControl: true,
  runs: runs.sort(
    (a, b) => CASES.findIndex((c) => c.id === a.id) - CASES.findIndex((c) => c.id === b.id) || a.rep - b.rep,
  ),
};
console.log(writeReport(report));
