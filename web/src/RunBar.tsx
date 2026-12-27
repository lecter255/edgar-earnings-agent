import { useEffect, useState } from "react";
import type { Step } from "../../src/agent/loop.ts";
import type { LiveStep, Turn } from "./turn.ts";

const seconds = (ms: number) =>
  ms < 10 ? "<0.01 s" : ms < 950 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(1)} s`;
const dollars = (usd: number) => `$${usd.toFixed(usd < 0.1 ? 3 : 2)}`;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const thousands = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);
const setting = (model: string, effort: string) => `${model.replace(/^Claude /, "")}, ${effort} effort`;
const askedFor = (input: Record<string, unknown> | undefined) =>
  Object.entries(input ?? {})
    .map(([key, value]) => `${key}: ${value}`)
    .join(", ");

/** What a tool call was for, in the few words that fit the bar. "Show steps" has the tool's real name. */
function purpose({ name, input }: Pick<LiveStep, "name" | "input">): string {
  switch (name) {
    case "find_filings":
      return "Filings";
    case "get_earnings_release":
      return "Release";
    case "get_financial_series":
      return `${String(input.metric ?? "metric").replaceAll("_", " ")} trend`;
    case "get_filing_section":
      return `${input.form ?? "Filing"}${input.part ? ` part ${input.part}` : ""}`;
    case "get_market_context":
      return "Share prices";
    default:
      return name;
  }
}

/** Counts up while a run is under way. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Every model call and tool call, with what it was given and what it cost. */
function Trace({ steps, reason }: { steps: Step[]; reason: string | null }) {
  return (
    <ol className="trace">
      {reason && (
        <li>
          <span>Setting</span>
          <span>This question {reason}, which decides the model and the effort.</span>
        </li>
      )}
      {steps.map((step, i) => (
        <li key={`${step.startedAt}-${step.name}-${i}`}>
          <span>
            {step.kind === "tool" ? step.name : "Claude"}
            <small>
              at {seconds(step.startedAt)}, took {seconds(step.ms)}
            </small>
          </span>
          <span>
            {step.kind === "tool"
              ? `${askedFor(step.input)}${step.failed ? " (failed)" : ""}`
              : `${thousands((step.usage?.input ?? 0) + (step.usage?.cacheWrite ?? 0))} new tokens in, ${thousands(step.usage?.cacheRead ?? 0)} from cache, ${thousands(step.usage?.output ?? 0)} out, ${dollars(step.costUsd ?? 0)}`}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function RunBar({ turn }: { turn: Turn | null }) {
  const running = turn?.status === "running";
  const now = useNow(running);
  const [open, setOpen] = useState(false);
  if (!turn) return <section className="run" aria-label="How this was made" />;

  const trace = turn.result?.trace;
  const calls: Pick<LiveStep, "name" | "ms" | "input" | "failed">[] = trace
    ? trace.steps
        .filter((step) => step.kind === "tool")
        .map((step) => ({ name: step.name, ms: step.ms, input: step.input ?? {}, failed: step.failed === true }))
    : turn.steps;
  const total = trace ? trace.totalMs : Math.max(0, now - turn.startedAt);
  const writing = trace?.steps.findLast((step) => step.kind === "model");
  const waiting = calls.some((call) => call.ms === null);

  return (
    <section className="run" aria-label="How this was made" data-failed={turn.status === "failed"}>
      <div className="run-line">
        <div>
          <b>{(total / 1000).toFixed(1)} seconds</b>
          {count(calls.length, "tool call")}
        </div>
        <ol className="steps">
          {calls.map((call, i) => (
            <li key={i} data-live={call.ms === null} title={`${call.name} ${askedFor(call.input)}`}>
              <span>{purpose(call)}</span>
              <small>{call.ms === null ? "running" : call.failed ? "failed" : seconds(call.ms)}</small>
            </li>
          ))}
          {turn.status !== "failed" && !waiting && (
            <li className="writing" data-live={running}>
              <span>{running && !turn.text ? "Thinking" : "Writing"}</span>
              <small>{writing ? seconds(writing.ms) : "now"}</small>
            </li>
          )}
        </ol>
        <div>
          <b>{trace ? dollars(trace.costUsd) : "Live"}</b>
          {trace ? setting(trace.model, trace.effort) : turn.route ? setting(turn.route.model, turn.route.effort) : ""}
        </div>
        <button type="button" aria-expanded={open} disabled={!trace} onClick={() => setOpen(!open)}>
          {open ? "Hide steps" : "Show steps"}
        </button>
      </div>
      {open && trace && <Trace steps={trace.steps} reason={turn.route?.reason ?? null} />}
    </section>
  );
}
