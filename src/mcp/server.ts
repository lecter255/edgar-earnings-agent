import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SecError } from "../sec/client.ts";
import { type EdgarFor, runTool, TOOLS, ToolError, type ToolName } from "../tools/tools.ts";

const INSTRUCTIONS = `Reads SEC filings for seven companies in the AI spending cycle: Microsoft, Alphabet, Amazon, Meta, NVIDIA, AMD and Arista.
Start with get_earnings_release for a quarter's numbers. Every figure has a ref and a source_url, so cite those. Figures and changes are already computed, so quote them instead of recalculating.
Fiscal calendars differ: Microsoft's year ends in June and NVIDIA's in January.`;

/** Runs a tool. The app passes one that calls the company's own Durable Object. */
export type RunTool = (name: ToolName, input: object) => Promise<object>;

export const localRunner =
  (edgarFor: EdgarFor): RunTool =>
  (name, input) =>
    runTool(name, input as never, edgarFor);

/** What a caller sees when a tool fails: something they can act on, and never an internal error's text. */
export function errorText(error: unknown): string {
  if (error instanceof ToolError || error instanceof SecError) return error.message;
  console.error("tool failed", error);
  return "This tool failed unexpectedly. Try again, or answer without it and say what’s missing.";
}

export function createMcpServer(run: RunTool): McpServer {
  const server = new McpServer({ name: "earnings-brief", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  for (const [name, tool] of Object.entries(TOOLS) as [ToolName, (typeof TOOLS)[ToolName]][]) {
    server.registerTool(
      name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async (input: object) => {
        try {
          return { content: [{ type: "text" as const, text: JSON.stringify(await run(name, input)) }] };
        } catch (error) {
          return { content: [{ type: "text" as const, text: errorText(error) }], isError: true };
        }
      },
    );
  }
  return server;
}
