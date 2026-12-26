import { LIMITS } from "../config.ts";
import { COMPANIES } from "../sec/companies.ts";
import type { Env } from "./env.ts";

export { Budget } from "./budget.ts";
export { CompanyFilings } from "./company-filings.ts";
export { Conversation } from "./conversation.ts";
export { McpEndpoint } from "./mcp-endpoint.ts";
export { SecGate } from "./sec-gate.ts";

const failure = (status: number, error: string) => Response.json({ error }, { status });

/** Stands for a visitor without keeping their address. IPv6 homes get a whole block, so count the block. */
async function visitorId(request: Request): Promise<string> {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown";
  const network = address.includes(":") ? address.split(":").slice(0, 4).join(":") : address;
  const day = new Date().toISOString().slice(0, 10);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day}/${network}`));
  return [...new Uint8Array(hash).slice(0, 12)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function startRun(request: Request, env: Env): Promise<Response> {
  // Other sites can't spend this app's budget from their visitors' browsers.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return failure(403, "Ask from the app itself.");
  const body = (await request.json().catch(() => null)) as {
    question?: unknown;
    conversationId?: unknown;
    company?: unknown;
    period?: unknown;
    marketToken?: unknown;
  } | null;
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) return failure(400, "Ask a question first.");
  if (question.length > LIMITS.questionLength)
    return failure(400, `Keep it under ${LIMITS.questionLength} characters.`);
  const id = typeof body?.conversationId === "string" ? body.conversationId : "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return failure(400, "Missing conversation id.");
  // What the reader is looking at, spelled from our own list so that it can't carry instructions to the model.
  const company = COMPANIES.find((c) => c.ticker === body?.company);
  const period = typeof body?.period === "string" && /^Q[1-4] FY20\d\d$/.test(body.period) ? ` ${body.period}` : "";
  return env.CONVERSATION.getByName(id).fetch("https://conversation.internal/", {
    method: "POST",
    body: JSON.stringify({
      question,
      visitor: await visitorId(request),
      reading: company && `${company.name}${period}`,
      marketToken: typeof body?.marketToken === "string" ? body.marketToken : undefined,
    }),
  });
}

async function companyData(url: URL, env: Env, kind: "filing" | "charts"): Promise<Response> {
  const company = COMPANIES.find((c) => c.ticker === url.searchParams.get("company")?.toUpperCase());
  if (!company) return failure(404, "That company isn’t covered.");
  const wanted = url.searchParams.get("quarter");
  const quarter = wanted === null ? undefined : Number(wanted);
  if (quarter !== undefined && !Number.isInteger(quarter)) return failure(400, "quarter must be a number.");
  const outcome = await env.COMPANY.getByName(company.ticker)[kind](quarter);
  if (!outcome.ok) return failure(502, outcome.message);
  if (outcome.json === "null") return failure(404, "No earnings release for that quarter.");
  return new Response(outcome.json, {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=300" },
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;
    try {
      if (Number(request.headers.get("content-length")) > LIMITS.requestBytes) return failure(413, "That’s too long.");
      if (url.pathname === "/mcp") return await env.MCP.getByName(await visitorId(request)).fetch(request);
      switch (route) {
        case "POST /api/runs":
          return await startRun(request, env);
        case "GET /api/filing":
          return await companyData(url, env, "filing");
        case "GET /api/charts":
          return await companyData(url, env, "charts");
        case "GET /api/status":
          return Response.json({ live: await env.BUDGET.getByName("all").isOpen() });
        case "GET /health":
          return new Response("ok");
      }
      return url.pathname.startsWith("/api/") ? failure(404, "Not found.") : await env.ASSETS.fetch(request);
    } catch (error) {
      console.error(route, error);
      return failure(500, "Something went wrong on our side.");
    }
  },
} satisfies ExportedHandler<Env>;
