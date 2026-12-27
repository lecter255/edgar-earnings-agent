import { LIMITS, MODELS } from "../config.ts";
import { type CitationCheck, checkCitations, type Source, shareScale, sourcesIn } from "./citations.ts";
import { SYSTEM_PROMPT, WRAP_UP } from "./prompt.ts";
import {
  costOf,
  type Entry,
  type Provider,
  type ToolAnswer,
  type ToolCall,
  type Turn,
  type Usage,
} from "./provider.ts";
import type { Route } from "./router.ts";
import type { Toolbox } from "./tools.ts";

/** What a run sends to the page while it works. */
export type RunEvent =
  | { type: "route"; model: string; effort: string; reason: string }
  | { type: "progress"; text: string }
  | { type: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; id: string; failed: boolean; ms: number; result: unknown }
  | { type: "text"; delta: string }
  /** The text so far turned out to be a note before more tool calls, not the answer. */
  | { type: "text_was_progress" }
  /** `savedOn` is set when the answer was written earlier, for someone else. */
  | { type: "done"; result: RunResult; savedOn?: string }
  | { type: "error"; message: string };

export type EarlyStop = "tool limit" | "time limit" | "cost limit" | "length limit" | "declined" | null;

export interface Step {
  kind: "model" | "tool";
  name: string;
  /** Milliseconds since the run started. */
  startedAt: number;
  ms: number;
  failed?: boolean;
  /** What a tool was asked for. */
  input?: Record<string, unknown>;
  usage?: Usage;
  costUsd?: number;
  firstTokenMs?: number | null;
}

export interface RunResult {
  answer: string;
  stoppedEarly: EarlyStop;
  sources: Source[];
  citations: CitationCheck;
  trace: {
    model: string;
    effort: string;
    steps: Step[];
    totalMs: number;
    /** Until the first words of the answer. */
    firstAnswerMs: number | null;
    usage: Usage;
    costUsd: number;
  };
}

export interface RunOptions {
  provider: Provider;
  toolbox: Toolbox;
  route: Route;
  /** The conversation so far, ending with the new question. The run adds to it. */
  history: Entry[];
  /** Sources cited earlier in the conversation, which a follow-up may cite again. */
  sources?: Source[];
  emit: (event: RunEvent) => void;
  /** Called after each model call with what it cost, so spending is counted even if the run then fails. */
  spent?: (costUsd: number) => void | Promise<void>;
  signal?: AbortSignal;
}

const BROKEN_TURN_RETRIES = 2;

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/** Asks the model, runs the tools it calls, and repeats until it answers or runs out of room. */
export async function runAgent(options: RunOptions): Promise<RunResult> {
  const { provider, toolbox, route, history, emit } = options;
  const model = MODELS[route.model];
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const timeout = AbortSignal.timeout(LIMITS.runMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  const asked = history.findLast((entry) => entry.role === "user");
  const question = asked?.role === "user" ? asked.text : "";

  const steps: Step[] = [];
  const sources: Source[] = [...(options.sources ?? [])];
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let costUsd = 0;
  let firstAnswerMs: number | null = null;
  let answer = "";
  let streamed = "";

  const finish = (stoppedEarly: EarlyStop): RunResult => {
    const read = shareScale(sources);
    const citations = checkCitations(answer, read, question);
    return {
      answer,
      stoppedEarly,
      sources: read.filter((source) => citations.refs.includes(source.ref)),
      citations,
      trace: { model: model.name, effort: route.effort, steps, totalMs: elapsed(), firstAnswerMs, usage, costUsd },
    };
  };

  const ask = async (mustAnswer: boolean): Promise<Turn> => {
    for (let attempt = 0; ; attempt++) {
      const startedAt = elapsed();
      let heardText = false;
      streamed = "";
      const turn = await provider.turn(
        { model, effort: route.effort, system: SYSTEM_PROMPT, tools: toolbox.definitions, history, mustAnswer },
        {
          text(delta) {
            if (!heardText) firstAnswerMs = elapsed();
            heardText = true;
            streamed += delta;
            emit({ type: "text", delta });
          },
          progress: (text) => emit({ type: "progress", text }),
        },
        signal,
      );
      const cost = costOf(turn.usage, Object.values(MODELS).find((m) => turn.servedBy.startsWith(m.id)) ?? model);
      for (const key of Object.keys(usage) as (keyof Usage)[]) usage[key] += turn.usage[key];
      costUsd += cost;
      steps.push({
        kind: "model",
        name: turn.servedBy,
        startedAt,
        ms: elapsed() - startedAt,
        usage: turn.usage,
        costUsd: cost,
        firstTokenMs: turn.firstTokenMs,
      });
      await options.spent?.(cost);
      if (heardText && turn.stop !== "answered" && turn.stop !== "cut off") emit({ type: "text_was_progress" });
      if (turn.stop !== "broken") return turn;
      if (attempt === BROKEN_TURN_RETRIES) throw new Error("The model's tool calls never matched their schema");
    }
  };

  const runTool = async (call: ToolCall): Promise<ToolAnswer> => {
    emit({ type: "tool_call", id: call.id, name: call.name, input: call.input });
    const startedAt = elapsed();
    const reply = await toolbox.call(call);
    const ms = elapsed() - startedAt;
    const result = parse(reply.text);
    if (!reply.failed) sources.push(...sourcesIn(result));
    steps.push({ kind: "tool", name: call.name, input: call.input, startedAt, ms, failed: reply.failed });
    emit({ type: "tool_result", id: call.id, failed: reply.failed, ms, result });
    return reply;
  };

  emit({ type: "route", model: model.name, effort: route.effort, reason: route.reason });
  try {
    let limit: EarlyStop = null;
    for (let round = 1; ; round++) {
      const turn = await ask(limit !== null);
      if (turn.stop === "refused") {
        answer = "Claude declined to answer this one. Try asking about a company’s results or filings.";
        return finish("declined");
      }
      // A turn cut off while asking for tools can't stay in the history: the API rejects calls that got no answer.
      if (turn.stop !== "cut off" || !turn.calls.length) history.push({ role: "assistant", raw: turn.raw });
      if (turn.stop !== "tools") {
        answer = turn.text;
        return finish(turn.stop === "cut off" ? "length limit" : limit);
      }

      const answers = await Promise.all(turn.calls.map(runTool));
      if (elapsed() > LIMITS.wrapUpAfterMs) limit = "time limit";
      else if (costUsd > LIMITS.wrapUpAfterUsd) limit = "cost limit";
      else if (round >= LIMITS.toolRounds) limit = "tool limit";
      history.push({ role: "tools", answers, ...(limit ? { note: WRAP_UP } : {}) });
    }
  } catch (error) {
    if (!timeout.aborted) throw error;
    // Keep what the reader has already seen.
    answer = streamed;
    return finish("time limit");
  }
}
