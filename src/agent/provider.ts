import type { Effort, Model } from "../config.ts";

/** What the loop needs from a model. Anthropic is the only implementation; another would go beside it. */
export interface Provider {
  turn(request: TurnRequest, hear: Listener, signal: AbortSignal): Promise<Turn>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolAnswer {
  callId: string;
  text: string;
  failed: boolean;
}

/** One entry in the history. The loop only ever adds to the end: the API rejects history that was edited. */
export type Entry =
  | { role: "user"; text: string }
  /** `raw` is the provider's own message, sent back exactly as it came. */
  | { role: "assistant"; raw: unknown }
  | { role: "tools"; answers: ToolAnswer[]; note?: string };

export interface TurnRequest {
  model: Model;
  effort: Effort;
  system: string;
  tools: ToolDefinition[];
  history: Entry[];
  /** True when the model has to answer now, without calling more tools. */
  mustAnswer: boolean;
}

export interface Listener {
  text(delta: string): void;
  /** A short note about what the model is doing, between tool calls. */
  progress(delta: string): void;
}

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface Turn {
  raw: unknown;
  text: string;
  calls: ToolCall[];
  stop: "answered" | "tools" | "refused" | "cut off" | "broken";
  /** The model that answered. It can differ from the one asked for when a safety check moved the request. */
  servedBy: string;
  usage: Usage;
  firstTokenMs: number | null;
}

export function costOf(usage: Usage, { price }: Model): number {
  const { input, output, cacheRead, cacheWrite } = usage;
  return (
    (input * price.input + output * price.output + cacheRead * price.cacheRead + cacheWrite * price.cacheWrite) / 1e6
  );
}
