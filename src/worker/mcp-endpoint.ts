import { DurableObject } from "cloudflare:workers";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { LIMITS } from "../config.ts";
import { createMcpServer, type RunTool } from "../mcp/server.ts";
import { requireCompany, ToolError } from "../tools/tools.ts";
import type { Env } from "./env.ts";

/** The name of the instance the app's own agent uses. Visitors get one named after their address, which the
 * Worker sets, so nobody outside can ask for this one. */
export const OWN_AGENT = "agent";

const MINUTE = 60_000;

/** Speaks MCP over HTTP. Each visitor has their own, which makes counting their requests simple. */
export class McpEndpoint extends DurableObject<Env> {
  private recent: number[] = [];

  private readonly runTool: RunTool = async (name, input) => {
    const { ticker } = requireCompany((input as { company: string }).company);
    const outcome = await this.env.COMPANY.getByName(ticker).runTool(name, input);
    if (!outcome.ok) throw new ToolError(outcome.message);
    return JSON.parse(outcome.json);
  };

  private overLimit(): boolean {
    if (this.ctx.id.name === OWN_AGENT) return false;
    const now = Date.now();
    this.recent = this.recent.filter((time) => now - time < MINUTE);
    if (this.recent.length >= LIMITS.mcpRequestsPerVisitorPerMinute) return true;
    this.recent.push(now);
    return false;
  }

  override async fetch(request: Request): Promise<Response> {
    if (this.overLimit()) {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32000,
            message: `Limit of ${LIMITS.mcpRequestsPerVisitorPerMinute} requests a minute reached. Wait a minute.`,
          },
        },
        { status: 429, headers: { "retry-after": "60" } },
      );
    }
    // No sessions: every request stands alone, so any client can reconnect at any time.
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    const server = createMcpServer(this.runTool);
    await server.connect(transport);
    return transport.handleRequest(request);
  }
}
