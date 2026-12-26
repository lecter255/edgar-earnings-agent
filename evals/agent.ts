import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { anthropicProvider } from "../src/agent/anthropic.ts";
import { type RunEvent, type RunResult, runAgent } from "../src/agent/loop.ts";
import { openingMessage } from "../src/agent/prompt.ts";
import { type Route, route as routeFor } from "../src/agent/router.ts";
import { mcpToolbox } from "../src/agent/tools.ts";
import { createMcpServer, localRunner } from "../src/mcp/server.ts";
import type { SecClient } from "../src/sec/client.ts";
import { liveSecClient } from "../src/sec/client.ts";
import type { EdgarFor } from "../src/tools/tools.ts";
import { replayClient } from "./replay.ts";

/** Saved SEC responses. With SEC_CONTACT_EMAIL set, a document that isn't saved yet is fetched and saved. */
export function secForEvals(): SecClient {
  const contact = process.env.SEC_CONTACT_EMAIL;
  if (!contact) return replayClient();
  let nextTurn = 0;
  const takeTurn = async () => {
    nextTurn = Math.max(Date.now(), nextTurn + 200);
    await new Promise((done) => setTimeout(done, nextTurn - Date.now()));
  };
  return replayClient(liveSecClient({ contact, takeTurn }));
}

export interface AgentRun {
  route: Route;
  result: RunResult;
  calls: { name: string; input: Record<string, unknown>; result: unknown }[];
}

/** Runs the same agent as the app, with the same tools over MCP, on the date given. */
export async function askAgent(
  edgarFor: EdgarFor,
  question: string,
  asOf: string,
  { route = routeFor(question), apiKey }: { route?: Route; apiKey: string },
): Promise<AgentRun> {
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "evals", version: "1.0.0" });
  await createMcpServer(localRunner(edgarFor)).connect(theirs);
  await client.connect(ours);
  const calls = new Map<string, AgentRun["calls"][number]>();
  const emit = (event: RunEvent) => {
    if (event.type === "tool_call") calls.set(event.id, { name: event.name, input: event.input, result: null });
    if (event.type === "tool_result") calls.get(event.id)!.result = event.result;
  };
  try {
    const result = await runAgent({
      provider: anthropicProvider(apiKey),
      toolbox: await mcpToolbox(client, asOf),
      route,
      history: [{ role: "user", text: openingMessage(question, asOf) }],
      emit,
    });
    return { route, result, calls: [...calls.values()] };
  } finally {
    await client.close();
  }
}
