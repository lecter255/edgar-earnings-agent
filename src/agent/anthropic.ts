import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, BetaMessageParam, BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { Entry, Provider, ToolDefinition, Turn } from "./provider.ts";

const MAX_TOKENS = 16_000;

/** Strict tools take a subset of JSON Schema: no length or range limits. The MCP server still checks those. */
function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (typeof schema !== "object" || schema === null) return schema;
  const dropped = ["$schema", "minimum", "maximum", "minLength", "maxLength"];
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => !dropped.includes(key))
      .map(([key, value]) => [key, strictSchema(value)]),
  );
}

const toTool = (tool: ToolDefinition): BetaTool => ({
  name: tool.name,
  description: tool.description,
  input_schema: strictSchema(tool.inputSchema) as BetaTool["input_schema"],
  strict: true,
});

function toMessage(entry: Entry): BetaMessageParam {
  if (entry.role === "user") return { role: "user", content: entry.text };
  if (entry.role === "assistant") return { role: "assistant", content: (entry.raw as BetaMessage).content };
  return {
    role: "user",
    content: [
      ...entry.answers.map((answer) => ({
        type: "tool_result" as const,
        tool_use_id: answer.callId,
        content: answer.text,
        is_error: answer.failed,
      })),
      ...(entry.note ? [{ type: "text" as const, text: entry.note }] : []),
    ],
  };
}

function stopOf(message: BetaMessage): Turn["stop"] {
  switch (message.stop_reason) {
    case "tool_use":
      return "tools";
    case "end_turn":
    case "stop_sequence":
      return "answered";
    case "refusal":
      return "refused";
    // The output never matched a tool's schema. Its calls must not run, and asking again can work.
    case "schema_enforcement_failed":
      return "broken";
    default:
      return "cut off";
  }
}

/** Whether Anthropic refused a call because the credit or a spending limit is used up, or the key no longer works.
 * Trying again soon won't help, unlike with a rate limit. */
export function isOutOfCredit(error: unknown): boolean {
  if (!(error instanceof Anthropic.APIError)) return false;
  if (error.type === "billing_error" || [401, 402, 403].includes(error.status ?? 0)) return true;
  return /usage limits|credit balance/i.test(error.message);
}

export function anthropicProvider(apiKey: string): Provider {
  const client = new Anthropic({ apiKey, maxRetries: 2 });
  return {
    async turn(request, hear, signal) {
      const started = Date.now();
      let firstTokenMs: number | null = null;
      const stream = client.beta.messages.stream(
        {
          model: request.model.id,
          max_tokens: MAX_TOKENS,
          // Caches everything up to the last message, so each round pays full price only for what's new.
          cache_control: { type: "ephemeral" },
          system: request.system,
          tools: request.tools.map(toTool),
          ...(request.mustAnswer ? { tool_choice: { type: "none" } } : {}),
          thinking: { type: "adaptive", display: "updates" },
          output_config: { effort: request.effort },
          messages: request.history.map(toMessage),
          // If a safety check wrongly declines a filing question, another model answers it in the same call.
          fallbacks: "default",
          betas: ["thinking-display-updates-2026-08-18", "server-side-fallback-2026-07-01"],
        },
        { signal },
      );
      for await (const event of stream) {
        if (event.type !== "content_block_delta") continue;
        if (event.delta.type === "text_delta") {
          firstTokenMs ??= Date.now() - started;
          hear.text(event.delta.text);
        } else if (event.delta.type === "thinking_delta" && event.delta.thinking) {
          firstTokenMs ??= Date.now() - started;
          hear.progress(event.delta.thinking);
        }
      }
      const message = await stream.finalMessage();
      const stop = stopOf(message);
      return {
        raw: message,
        text: message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""),
        calls:
          stop === "tools" || stop === "cut off"
            ? message.content.flatMap((block) =>
                block.type === "tool_use"
                  ? [{ id: block.id, name: block.name, input: block.input as Record<string, unknown> }]
                  : [],
              )
            : [],
        stop,
        servedBy: message.model,
        usage: {
          input: message.usage.input_tokens,
          output: message.usage.output_tokens,
          cacheRead: message.usage.cache_read_input_tokens ?? 0,
          cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
        },
        firstTokenMs,
      };
    },
  };
}
