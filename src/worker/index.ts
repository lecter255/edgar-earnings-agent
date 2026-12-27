import { LIMITS } from "../config.ts";
import { SecError } from "../sec/client.ts";
import { COMPANIES } from "../sec/companies.ts";
import { NoPage } from "../sec/directory.ts";
import { resolve } from "./directory.ts";
import type { Env } from "./env.ts";
import { behindLock, USAGE_PATH } from "./lock.ts";
import { usagePage } from "./usage.ts";

export { Budget } from "./budget.ts";
export { CompanyFilings } from "./company-filings.ts";
export { Conversation } from "./conversation.ts";
export { Directory } from "./directory.ts";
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
    /** True for the brief of a company that has none yet. The server writes the question. */
    brief?: unknown;
    conversationId?: unknown;
    company?: unknown;
    period?: unknown;
    marketToken?: unknown;
  } | null;
  // What the reader is looking at, spelled from our own list so that it can't carry instructions to the model.
  const company = isTicker(body?.company) ? await resolve(env, body.company) : null;
  const period = typeof body?.period === "string" && /^Q[1-4] FY20\d\d$/.test(body.period) ? body.period : "";
  const isBrief = body?.brief === true;
  if (isBrief && !company) return failure(400, "Pick a company first.");
  // Their briefs are files that come with the app. Nobody can have one written again.
  if (isBrief && COMPANIES.some((c) => c.ticker === company!.ticker))
    return failure(409, `${company!.name} has a brief already. Reload the page to see it.`);
  const question = !isBrief && typeof body?.question === "string" ? body.question.trim() : "";
  if (!question && !isBrief) return failure(400, "Ask a question first.");
  if (question.length > LIMITS.questionLength)
    return failure(400, `Keep it under ${LIMITS.questionLength} characters.`);
  const id = typeof body?.conversationId === "string" ? body.conversationId : "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return failure(400, "Missing conversation id.");
  return env.CONVERSATION.getByName(id).fetch("https://conversation.internal/", {
    method: "POST",
    body: JSON.stringify({
      question,
      visitor: await visitorId(request),
      reading: company ? `${company.name} (${company.ticker})${period && ` ${period}`}` : undefined,
      ticker: company?.ticker,
      briefOf: isBrief ? { ticker: company!.ticker, name: company!.name } : undefined,
      marketToken: typeof body?.marketToken === "string" ? body.marketToken : undefined,
    }),
  });
}

/** Letters, digits and a hyphen, as in BRK-B. */
const isTicker = (text: unknown): text is string => typeof text === "string" && /^[a-z0-9-]{1,10}$/i.test(text);

function companyIn(url: URL, env: Env) {
  const ticker = url.searchParams.get("company");
  if (!isTicker(ticker)) throw new NoPage("That isn’t a ticker. Tickers are short, like MSFT or BRK-B.");
  return resolve(env, ticker.toUpperCase());
}

/** The page of a company that has no saved file. A checked one gets only its ticker, because its page is a file. */
async function companyPage(url: URL, env: Env): Promise<Response> {
  const { ticker } = await companyIn(url, env);
  if (COMPANIES.some((c) => c.ticker === ticker)) return Response.json({ ticker });
  const outcome = await env.COMPANY.getByName(ticker).page(url.searchParams.has("newest"));
  if (!outcome.ok) return failure(outcome.noPage ? 404 : 502, outcome.message);
  return new Response(outcome.json, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

async function search(url: URL, env: Env): Promise<Response> {
  const query = url.searchParams.get("q")?.trim().slice(0, 60) ?? "";
  const found = query ? await env.DIRECTORY.getByName("all").search(query) : [];
  return Response.json(
    found.map(({ ticker, name }) => ({ ticker, name })),
    { headers: { "cache-control": "public, max-age=3600" } },
  );
}

async function companyData(url: URL, env: Env, kind: "filing" | "charts"): Promise<Response> {
  const company = await companyIn(url, env);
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

async function answer(request: Request, env: Env, hasCode: boolean): Promise<Response> {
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
      case "GET /api/page":
        return await companyPage(url, env);
      case "GET /api/companies":
        return await search(url, env);
      case "GET /api/status":
        return Response.json(
          { live: await env.BUDGET.getByName("all").isOpen(), unlocked: hasCode },
          { headers: { "cache-control": "no-store" } },
        );
      case "GET /api/briefs":
        return Response.json(
          (await env.DIRECTORY.getByName("all").savedBriefs())
            .filter((company) => company.listed)
            .map(({ ticker, name }) => ({ ticker, name })),
          { headers: { "cache-control": "no-store" } },
        );
      case `GET ${USAGE_PATH}`:
        return usagePage(await env.BUDGET.getByName("all").usage(), await env.DIRECTORY.getByName("all").savedBriefs());
      case `POST ${USAGE_PATH}`: {
        const form = await request.formData();
        const ticker = form.get("ticker");
        if (isTicker(ticker)) await env.DIRECTORY.getByName("all").setListed(ticker, form.get("listed") === "true");
        return new Response(null, { status: 303, headers: { location: `${USAGE_PATH}#briefs` } });
      }
      case "GET /health":
        return new Response("ok");
    }
    return url.pathname.startsWith("/api/") ? failure(404, "Not found.") : await env.ASSETS.fetch(request);
  } catch (error) {
    if (error instanceof NoPage) return failure(404, error.message);
    // A class doesn't survive a call to a Durable Object, but its message does.
    if (error instanceof SecError || /^SEC EDGAR|^Too many people/.test(String((error as Error)?.message)))
      return failure(502, (error as Error).message);
    console.error(route, error);
    return failure(500, "Something went wrong on our side.");
  }
}

export default {
  fetch: (request, env) => behindLock(request, env, (hasCode) => answer(request, env, hasCode)),
} satisfies ExportedHandler<Env>;
