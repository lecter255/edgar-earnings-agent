import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MARKET_TOOL } from "../market/context.ts";
import { SecError } from "../sec/client.ts";
import { COMPANIES } from "../sec/companies.ts";
import { NoPage } from "../sec/directory.ts";
import { type EdgarFor, runTool, TOOLS, ToolError, type ToolName } from "../tools/tools.ts";

const INSTRUCTIONS = `Reads SEC filings for U.S. public companies. The readings for ${COMPANIES.map((c) => c.name).join(", ")} were checked by hand. Any other company that files 10-Qs is best effort, and its results say how well they could be confirmed.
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
  if (error instanceof ToolError || error instanceof NoPage || error instanceof SecError) return error.message;
  console.error("tool failed", error);
  return "This tool failed unexpectedly. Try again, or answer without it and say what’s missing.";
}

/** `market` is there only for a caller who brought a price token. */
export function createMcpServer(run: RunTool, market?: (company: string) => Promise<object>): McpServer {
  const server = new McpServer({ name: "earnings-brief", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const annotations = { readOnlyHint: true, openWorldHint: true };
  const answer = async (work: Promise<object>) => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(await work) }] };
    } catch (error) {
      return { content: [{ type: "text" as const, text: errorText(error) }], isError: true };
    }
  };
  for (const [name, { title, description, input }] of Object.entries(TOOLS) as [ToolName, (typeof TOOLS)[ToolName]][]) {
    server.registerTool(name, { title, description, inputSchema: input, annotations }, (asked: object) =>
      answer(run(name, asked)),
    );
  }
  if (market) {
    const { name, title, description, input } = MARKET_TOOL;
    server.registerTool(name, { title, description, inputSchema: input, annotations }, ({ company }) =>
      answer(market(company)),
    );
  }
  return server;
}
