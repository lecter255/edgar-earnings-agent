import { DurableObject } from "cloudflare:workers";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { LIMITS } from "../config.ts";
import { isToken, marketContext } from "../market/context.ts";
import { createMcpServer, type RunTool } from "../mcp/server.ts";
import { COMPANIES } from "../sec/companies.ts";
import { ToolError } from "../tools/tools.ts";
import { resolve } from "./directory.ts";
import type { Env } from "./env.ts";

/** The name of the instance the app's own agent uses. Visitors get one named after their address, which the
 * Worker sets, so nobody outside can ask for this one. */
export const OWN_AGENT = "agent";
export const MARKET_TOKEN_HEADER = "x-tiingo-token";

const MINUTE = 60_000;

const refuse = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }, { status, headers });

/** Speaks MCP over HTTP. Each visitor has their own, which makes counting their requests simple. */
export class McpEndpoint extends DurableObject<Env> {
  private recent: number[] = [];

  private readonly runTool: RunTool = async (name, input) => {
    const { ticker } = await resolve(this.env, (input as { company: string }).company);
    const outcome = await this.env.COMPANY.getByName(ticker).runTool(name, input);
    if (!outcome.ok) throw new ToolError(outcome.message);
    return JSON.parse(outcome.json);
  };

  private async market(name: string, token: string): Promise<object> {
    const company = await resolve(this.env, name);
    // Many other companies report before trading opens, which would put the move on the wrong day.
    if (!COMPANIES.some(({ ticker }) => ticker === company.ticker)) return marketContext(company, token, []);
    const { filings } = (await this.runTool("find_filings", {
      company: company.ticker,
      form: "earnings_release",
      limit: 8,
    })) as { filings: { filed: string }[] };
    return marketContext(
      company,
      token,
      filings.map((filing) => filing.filed),
    );
  }

  private overLimit(): boolean {
    if (this.ctx.id.name === OWN_AGENT) return false;
    const now = Date.now();
    this.recent = this.recent.filter((time) => now - time < MINUTE);
    if (this.recent.length >= LIMITS.mcpRequestsPerVisitorPerMinute) return true;
    this.recent.push(now);
    return false;
  }

  override async fetch(request: Request): Promise<Response> {
    // There are no sessions, so there's no stream to open and nothing to delete.
    if (request.method !== "POST") return refuse(405, "Send MCP messages with POST.", { allow: "POST" });
    if (this.overLimit()) {
      const message = `Limit of ${LIMITS.mcpRequestsPerVisitorPerMinute} requests a minute reached. Wait a minute.`;
      return refuse(429, message, { "retry-after": "60" });
    }
    const text = await request.text();
    if (text.length > LIMITS.requestBytes) return refuse(413, "That request is too long.");
    // A batch would count as one request however many calls it holds, and MCP has dropped them.
    if (text.trimStart().startsWith("[")) return refuse(400, "Send one message at a time.");
    // No sessions: every request stands alone, so any client can reconnect at any time.
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    // Used for this request only. It's never stored or logged.
    const token = request.headers.get(MARKET_TOKEN_HEADER);
    const market = isToken(token) ? (company: string) => this.market(company, token) : undefined;
    const server = createMcpServer(this.runTool, market);
    await server.connect(transport);
    return transport.handleRequest(new Request(request.url, { method: "POST", headers: request.headers, body: text }));
  }
}
