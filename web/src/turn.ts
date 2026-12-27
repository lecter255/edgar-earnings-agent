import { type Source, sourcesIn } from "../../src/agent/citations.ts";
import type { RunEvent, RunResult } from "../../src/agent/loop.ts";

export interface LiveStep {
  id: string;
  name: string;
  input: Record<string, unknown>;
  ms: number | null;
  failed: boolean;
}

/** One question and what has come back for it so far. */
export interface Turn {
  question: string;
  /** The brief the page opens with, which isn't shown as a question. */
  isBrief: boolean;
  savedOn: string | null;
  status: "running" | "done" | "failed";
  startedAt: number;
  route: { model: string; effort: string; reason: string } | null;
  steps: LiveStep[];
  /** The model's latest note about what it's doing. */
  note: string;
  text: string;
  sources: Source[];
  result: RunResult | null;
  error: string | null;
}

export const newTurn = (question: string, isBrief: boolean, earlier: Source[]): Turn => ({
  question,
  isBrief,
  savedOn: null,
  status: "running",
  startedAt: Date.now(),
  route: null,
  steps: [],
  note: "",
  text: "",
  sources: earlier,
  result: null,
  error: null,
});

export const savedTurn = (question: string, savedOn: string, result: RunResult): Turn => ({
  ...newTurn(question, true, result.sources),
  savedOn,
  status: "done",
  text: result.answer,
  result,
});

export function withEvent(turn: Turn, event: RunEvent): Turn {
  switch (event.type) {
    case "route":
      return { ...turn, route: event };
    case "progress":
      return { ...turn, note: turn.note + event.text };
    case "tool_call":
      return {
        ...turn,
        note: "",
        steps: [...turn.steps, { id: event.id, name: event.name, input: event.input, ms: null, failed: false }],
      };
    case "tool_result":
      return {
        ...turn,
        steps: turn.steps.map((step) =>
          step.id === event.id ? { ...step, ms: event.ms, failed: event.failed } : step,
        ),
        sources: event.failed ? turn.sources : [...turn.sources, ...sourcesIn(event.result)],
      };
    case "text":
      return { ...turn, text: turn.text + event.delta };
    case "text_was_progress":
      return { ...turn, text: "", note: turn.text };
    case "done":
      return {
        ...turn,
        status: "done",
        text: event.result.answer,
        // First the ones that the check used, which know what a filing's amounts are in.
        sources: [...event.result.sources, ...turn.sources],
        result: event.result,
        savedOn: event.savedOn ?? null,
      };
    case "error":
      return { ...turn, status: "failed", error: event.message };
  }
}
