import type { RunEvent } from "../../src/agent/loop.ts";
import type { FilingView } from "../../src/app/filing.ts";
import type { SavedBrief } from "../../src/app/saved.ts";

export const COMPANIES = [
  { ticker: "MSFT", name: "Microsoft" },
  { ticker: "GOOGL", name: "Alphabet" },
  { ticker: "AMZN", name: "Amazon" },
  { ticker: "META", name: "Meta" },
  { ticker: "NVDA", name: "NVIDIA" },
  { ticker: "AMD", name: "AMD" },
  { ticker: "ANET", name: "Arista" },
] as const;
export type Ticker = (typeof COMPANIES)[number]["ticker"];

async function json<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const isJson = response.headers.get("content-type")?.includes("json");
  if (!response.ok || !isJson) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

export const savedBrief = (ticker: Ticker) => json<SavedBrief>(`/briefs/${ticker}.json`);
export const filingFor = (ticker: string, quarter: number) =>
  json<FilingView>(`/api/filing?company=${ticker}&quarter=${quarter}`);

/** Whether today's budget still has room for live questions. */
export const isLive = () => json<{ live: boolean }>("/api/status").then(({ live }) => live);

const TOKEN = "tiingo-token";
/** The reader's own token for share prices. It stays in their browser and goes along with their questions. */
export const marketToken = {
  get: () => localStorage.getItem(TOKEN),
  set: (token: string) => localStorage.setItem(TOKEN, token),
  remove: () => localStorage.removeItem(TOKEN),
};

/** Asks a live question and hands over each event as it arrives. */
export async function ask(
  request: { question: string; conversationId: string; company: Ticker; period: string; marketToken?: string },
  hear: (event: RunEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch("/api/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok || !response.body) {
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(error ?? "The app didn’t answer. Try again in a moment.");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    const messages = buffer.split("\n\n");
    buffer = messages.pop()!;
    for (const message of messages) {
      if (!message.startsWith("data: ")) continue;
      const event = JSON.parse(message.slice(6)) as RunEvent;
      if (event.type === "error") throw new Error(event.message);
      finished ||= event.type === "done";
      hear(event);
    }
  }
  if (!finished) throw new Error("The connection dropped before the answer was done. Try again.");
}
