import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ToolAnswer, ToolCall, ToolDefinition } from "./provider.ts";

/** The agent's side of MCP: what tools there are, and how to call one. */
export interface Toolbox {
  definitions: ToolDefinition[];
  call(call: ToolCall): Promise<ToolAnswer>;
}

/** `asOf` pins every call to a past date. The model can't override it, so an eval can't see the future. */
export async function mcpToolbox(client: Client, asOf?: string): Promise<Toolbox> {
  const { tools } = await client.listTools();
  return {
    definitions: tools.map((tool) => ({
      name: tool.name,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema,
    })),
    async call({ id, name, input }) {
      try {
        const result = await client.callTool({ name, arguments: asOf ? { ...input, as_of: asOf } : input });
        const content = result.content as { type: string; text?: string }[];
        return { callId: id, text: content.map((part) => part.text ?? "").join("\n"), failed: result.isError === true };
      } catch (error) {
        console.error("MCP call failed", name, error);
        return {
          callId: id,
          text: "The filings service didn't answer. Try once more, or say what's missing.",
          failed: true,
        };
      }
    },
  };
}
