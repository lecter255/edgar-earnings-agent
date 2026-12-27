import { DurableObject } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { anthropicProvider, isOutOfCredit } from "../agent/anthropic.ts";
import type { Source } from "../agent/citations.ts";
import { type RunEvent, type RunResult, runAgent } from "../agent/loop.ts";
import { openingMessage } from "../agent/prompt.ts";
import type { Entry } from "../agent/provider.ts";
import { BRIEF, FOLLOW_UP, type Route } from "../agent/router.ts";
import { mcpToolbox } from "../agent/tools.ts";
import { checkTopic } from "../agent/topic.ts";
import { briefQuestion, isWorthKeeping } from "../app/saved.ts";
import { LIMITS, MODELS } from "../config.ts";
import type { About, Permission } from "./budget.ts";
import type { BriefClaim } from "./company-filings.ts";
import type { Env } from "./env.ts";
import { MARKET_TOKEN_HEADER, OWN_AGENT } from "./mcp-endpoint.ts";
import { sqliteStore } from "./sqlite-store.ts";

interface Saved {
  history: Entry[];
  sources: Source[];
  questions: number;
  lastQuestion?: string;
}

const KEEP_FOR_MS = 24 * 3_600_000;
/** Proxies close a stream that stays silent too long, and the model can think for a while. */
const HEARTBEAT_MS = 15_000;
/** How often to look whether the brief that someone else is waiting for is done. */
const LOOK_AGAIN_MS = 3_000;

interface Asked {
  question: string;
  visitor: string;
  /** The company and quarter on the reader's page, and the company's ticker. */
  reading?: string;
  ticker?: string;
  /** Set instead of a question for the brief of a company's newest quarter. */
  briefOf?: { ticker: string; name: string };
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

const OFF_TOPIC =
  "I can only help with this company’s results, its filings, and how it compares with others. Try asking why a number changed, or what a term on this page means.";

const settingOf = ({ model, effort }: Route) => `${MODELS[model].name}, ${effort} effort`;

const today = () => new Date().toISOString().slice(0, 10);

/** One visitor's conversation. It holds the history and runs the agent, streaming events as they happen. */
export class Conversation extends DurableObject<Env> {
  private store = sqliteStore(this.ctx.storage);
  private running = false;

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
    this.store = sqliteStore(this.ctx.storage);
  }

  /** Expects an `Asked` from the Worker, which has already checked it. */
  override async fetch(request: Request): Promise<Response> {
    const asked = (await request.json()) as Asked;
    if (this.running) return Response.json({ error: "Still answering the last question." }, { status: 409 });
    this.running = true;
    let started = false;
    try {
      const response = await (asked.briefOf ? this.brief(asked, asked.briefOf) : this.followUp(asked));
      started = response.ok;
      return response;
    } finally {
      if (!started) this.running = false;
    }
  }

  private async followUp(asked: Asked): Promise<Response> {
    const saved = (await this.store.get<Saved>("conversation"))?.value ?? null;
    if (saved && saved.questions >= LIMITS.questionsPerConversation)
      return Response.json({ error: "This conversation is full. Start a new one." }, { status: 409 });
    const runId = crypto.randomUUID();
    const about: About = { company: asked.ticker ?? "", kind: "follow-up", model: settingOf(FOLLOW_UP) };
    const refusal = await this.refusal(runId, asked.visitor, about);
    if (refusal) return refusal;
    const { question, reading, visitor } = asked;
    const topic = await checkTopic(this.env.ANTHROPIC_API_KEY, { question, reading, previous: saved?.lastQuestion });
    const budget = this.env.BUDGET.getByName("all");
    await budget.spend(runId, topic.costUsd, visitor);
    if (!topic.related) {
      await budget.finish(runId, MODELS.haiku.name);
      return Response.json({ error: OFF_TOPIC, reason: "off topic" }, { status: 422 });
    }

    return this.stream(async (emit, gone) => {
      const history = saved?.history ?? [];
      const text = saved ? question : openingMessage(question, today(), reading);
      history.push({ role: "user", text });
      const result = await this.run(runId, asked, FOLLOW_UP, history, saved?.sources ?? [], emit, gone);
      await this.store.put("conversation", {
        history,
        sources: [...(saved?.sources ?? []), ...result.sources],
        questions: (saved?.questions ?? 0) + 1,
        lastQuestion: question,
      } satisfies Saved);
      await this.ctx.storage.setAlarm(Date.now() + KEEP_FOR_MS);
      emit({ type: "done", result });
    });
  }

  /** Gives the company's kept brief if there is one, waits if someone else is having it written, and otherwise writes
   * it. The follow-ups start a conversation of their own, as they do under any saved brief: carrying the whole run
   * along at another effort would mean paying for all of it again. */
  private async brief(asked: Asked, { ticker, name }: NonNullable<Asked["briefOf"]>): Promise<Response> {
    const company = this.env.COMPANY.getByName(ticker);
    const look = async (): Promise<BriefClaim> => {
      const outcome = await company.claimBrief();
      if (!outcome.ok) throw new Error(outcome.message);
      return JSON.parse(outcome.json);
    };
    const claim = await look();
    if (claim.state === "gave up") {
      const error = "The agent couldn’t write a complete brief for this quarter. The tables and charts are all here.";
      return Response.json({ error }, { status: 409 });
    }
    if (claim.state === "kept" || claim.state === "being written")
      return this.stream(async (emit, gone) => {
        if (claim.state === "being written")
          emit({ type: "progress", text: "Someone else asked for this brief a moment ago. Waiting for it to be done" });
        let now: BriefClaim = claim;
        while (now.state === "being written" && !gone.aborted) {
          await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
          now = await look();
        }
        if (now.state === "kept") return emit({ type: "done", result: now.brief.result, savedOn: now.brief.savedOn });
        // The other run failed. Leave it to a reader to ask again, so that failures don't pay for each other.
        if (now.state === "yours") await company.releaseBrief(now.period, false);
        if (!gone.aborted) emit({ type: "error", message: "That brief didn’t work out. You can ask for it again." });
      });

    const { period } = claim;
    const runId = crypto.randomUUID();
    const about: About = { company: ticker, kind: "brief", model: settingOf(BRIEF) };
    const refusal = await this.refusal(runId, asked.visitor, about);
    if (refusal) {
      await company.releaseBrief(period, false);
      return refusal;
    }
    return this.stream(async (emit) => {
      const question = briefQuestion(name, period);
      const history: Entry[] = [{ role: "user", text: openingMessage(question, today(), asked.reading) }];
      /** Whether this counts as one of the day's tries. */
      let failed: "counts" | "doesn't count" | null = "counts";
      try {
        // It goes on if this reader leaves, because the next one gets it. Without their token for prices, which Tiingo
        // doesn't allow passing on.
        const result = await this.run(runId, { visitor: asked.visitor }, BRIEF, history, [], emit);
        if (isWorthKeeping(result)) {
          await company.keepBrief(period, { savedOn: today(), question, result });
          failed = null;
        }
        emit({ type: "done", result });
      } catch (error) {
        if (isOutOfCredit(error)) failed = "doesn't count";
        throw error;
      } finally {
        if (failed) await company.releaseBrief(period, failed === "counts");
      }
    });
  }

  /** A reply when the budget doesn't allow this run, and null when it does. */
  private async refusal(runId: string, visitor: string, about: About): Promise<Response | null> {
    const permission = await this.env.BUDGET.getByName("all").start(runId, visitor, about);
    if (permission.ok) return null;
    return Response.json({ error: REFUSALS[permission.reason], reason: permission.reason }, { status: 429 });
  }

  /** Sends the events of `work` as they happen, and tells it when the reader has left. */
  private stream(work: (emit: (event: RunEvent) => void, gone: AbortSignal) => Promise<void>): Response {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const gone = new AbortController();
    const encoder = new TextEncoder();
    const write = (text: string) => writer.write(encoder.encode(text)).catch(() => gone.abort());
    const emit = (event: RunEvent) => void write(`data: ${JSON.stringify(event)}\n\n`);
    const heartbeat = setInterval(() => void write(": still working\n\n"), HEARTBEAT_MS);

    const done = work(emit, gone.signal)
      .catch(async (error) => {
        if (isOutOfCredit(error)) {
          console.error("Claude refused the run for lack of credit", error);
          await this.env.BUDGET.getByName("all").pause();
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
        await writer.close().catch(() => {});
      });
    this.ctx.waitUntil(done);
    return new Response(readable, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  }

  private async run(
    runId: string,
    { visitor, marketToken }: Pick<Asked, "visitor" | "marketToken">,
    route: Route,
    history: Entry[],
    sources: Source[],
    emit: (event: RunEvent) => void,
    signal?: AbortSignal,
  ): Promise<RunResult> {
    const budget = this.env.BUDGET.getByName("all");
    const mcp = this.env.MCP.getByName(OWN_AGENT);
    const client = new Client({ name: "earnings-brief-agent", version: "1.0.0" });
    // The same MCP the public endpoint speaks, carried over an internal call instead of the internet.
    const transport = new StreamableHTTPClientTransport(new URL("https://mcp.internal/mcp"), {
      fetch: (url, init) => mcp.fetch(new Request(url, init as RequestInit)),
      ...(marketToken ? { requestInit: { headers: { [MARKET_TOKEN_HEADER]: marketToken } } } : {}),
    });
    try {
      await client.connect(transport);
      return await runAgent({
        provider: anthropicProvider(this.env.ANTHROPIC_API_KEY),
        toolbox: await mcpToolbox(client),
        route,
        history,
        sources,
        emit,
        spent: (usd) => budget.spend(runId, usd, visitor),
        ...(signal ? { signal } : {}),
      });
    } finally {
      await budget.finish(runId);
      await client.close();
    }
  }
}
