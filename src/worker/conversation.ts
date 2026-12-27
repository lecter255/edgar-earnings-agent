import { DurableObject } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { anthropicProvider, isOutOfCredit } from "../agent/anthropic.ts";
import type { Source } from "../agent/citations.ts";
import { type RunEvent, runAgent } from "../agent/loop.ts";
import { openingMessage } from "../agent/prompt.ts";
import type { Entry } from "../agent/provider.ts";
import { nextRoute, type Route } from "../agent/router.ts";
import { mcpToolbox } from "../agent/tools.ts";
import { keepingScore } from "../app/saved.ts";
import { LIMITS } from "../config.ts";
import type { Permission } from "./budget.ts";
import type { Env } from "./env.ts";
import { MARKET_TOKEN_HEADER, OWN_AGENT } from "./mcp-endpoint.ts";
import { sqliteStore } from "./sqlite-store.ts";

interface Saved {
  history: Entry[];
  sources: Source[];
  route: Route;
  questions: number;
}

const KEEP_FOR_MS = 24 * 3_600_000;
/** Proxies close a stream that stays silent too long, and the model can think for a while. */
const HEARTBEAT_MS = 15_000;

interface Asked {
  question: string;
  visitor: string;
  /** The company and quarter on the reader's page. */
  reading?: string;
  /** Set for a brief that other readers of this company's page should get too. */
  keepAs?: { ticker: string; period: string };
  /** The reader's own Tiingo token, for share prices. Passed on, and never saved. */
  marketToken?: string;
}

const REFUSALS: Record<Extract<Permission, { ok: false }>["reason"], string> = {
  budget: "Live questions have used up their budget for now. The saved briefs still work.",
  "visitor limit": "That’s a lot of questions in an hour. Try again a little later, or read a saved brief.",
  "visitor share":
    "You’ve used your share of today’s live questions. The saved briefs still work, and live questions return at midnight UTC.",
  "no credit": "Live questions are closed for now. The saved briefs still work.",
};

const today = () => new Date().toISOString().slice(0, 10);

/** One visitor's conversation. It holds the history and runs the agent, streaming events as they happen. */
export class Conversation extends DurableObject<Env> {
  private store = sqliteStore(this.ctx.storage);
  private running = false;

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
    this.store = sqliteStore(this.ctx.storage);
  }

  /** Expects an `Asked` from the Worker, which has already checked the question. */
  override async fetch(request: Request): Promise<Response> {
    const asked = (await request.json()) as Asked;
    if (this.running) return Response.json({ error: "Still answering the last question." }, { status: 409 });
    this.running = true;
    let started = false;
    try {
      const response = await this.start(asked);
      started = response.ok;
      return response;
    } finally {
      if (!started) this.running = false;
    }
  }

  private async start(asked: Asked): Promise<Response> {
    const { question, visitor, reading } = asked;
    const saved = (await this.store.get<Saved>("conversation"))?.value ?? null;
    if (saved && saved.questions >= LIMITS.questionsPerConversation) {
      return Response.json({ error: "This conversation is full. Start a new one." }, { status: 409 });
    }

    const runId = crypto.randomUUID();
    const budget = this.env.BUDGET.getByName("all");
    const permission = await budget.start(runId, visitor);
    if (!permission.ok) {
      const error = REFUSALS[permission.reason];
      return Response.json({ error, reason: permission.reason }, { status: 429 });
    }

    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const gone = new AbortController();
    const encoder = new TextEncoder();
    const write = (text: string) => writer.write(encoder.encode(text)).catch(() => gone.abort());
    const emit = (event: RunEvent) => void write(`data: ${JSON.stringify(event)}\n\n`);
    const heartbeat = setInterval(() => void write(": still working\n\n"), HEARTBEAT_MS);

    const message = saved ? question : openingMessage(question, today(), reading);
    const work = this.answer(asked, message, saved, emit, gone.signal)
      .catch(async (error) => {
        if (isOutOfCredit(error)) {
          console.error("Claude refused the run for lack of credit", error);
          await budget.pause();
          emit({ type: "error", message: REFUSALS["no credit"] });
          return;
        }
        if (gone.signal.aborted) return;
        console.error("run failed", error);
        emit({ type: "error", message: "Something went wrong on our side. Try again, or read a saved brief." });
      })
      .finally(async () => {
        clearInterval(heartbeat);
        this.running = false;
        await budget.finish(runId);
        await writer.close().catch(() => {});
      });
    this.ctx.waitUntil(work);

    return new Response(readable, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  }

  private async answer(
    { question, visitor, marketToken, keepAs }: Asked,
    message: string,
    saved: Saved | null,
    emit: (event: RunEvent) => void,
    signal: AbortSignal,
  ) {
    const mcp = this.env.MCP.getByName(OWN_AGENT);
    const client = new Client({ name: "earnings-brief-agent", version: "1.0.0" });
    // The same MCP the public endpoint speaks, carried over an internal call instead of the internet.
    const transport = new StreamableHTTPClientTransport(new URL("https://mcp.internal/mcp"), {
      fetch: (url, init) => mcp.fetch(new Request(url, init as RequestInit)),
      ...(marketToken ? { requestInit: { headers: { [MARKET_TOKEN_HEADER]: marketToken } } } : {}),
    });
    await client.connect(transport);
    try {
      const history = saved?.history ?? [];
      const route = nextRoute(question, saved?.route ?? null);
      history.push({ role: "user", text: message });
      const budget = this.env.BUDGET.getByName("all");
      const result = await runAgent({
        provider: anthropicProvider(this.env.ANTHROPIC_API_KEY),
        toolbox: await mcpToolbox(client),
        route,
        history,
        sources: saved?.sources ?? [],
        emit,
        spent: (usd) => budget.spend(usd, visitor),
        signal,
      });
      const sources = [...(saved?.sources ?? []), ...result.sources];
      await this.store.put("conversation", {
        history,
        sources,
        route,
        questions: (saved?.questions ?? 0) + 1,
      } satisfies Saved);
      await this.ctx.storage.setAlarm(Date.now() + KEEP_FOR_MS);
      // Never one from the middle of a conversation, which can lean on what the reader said, or one with prices, which
      // Tiingo doesn't allow passing on.
      if (keepAs && !saved && !marketToken && keepingScore(result) !== null)
        await this.env.COMPANY.getByName(keepAs.ticker).keepBrief(keepAs.period, {
          savedOn: today(),
          question,
          result,
        });
      emit({ type: "done", result });
    } finally {
      await client.close();
    }
  }
}
