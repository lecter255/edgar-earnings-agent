import type { RunEvent } from "../../src/agent/loop.ts";
import type { FilingView } from "../../src/app/filing.ts";
import type { CompanyPage, SavedBrief } from "../../src/app/saved.ts";

export interface Listed {
  ticker: string;
  name: string;
}

/** The companies whose filings are read with instructions checked by hand. */
export const COMPANIES: Listed[] = [
  { ticker: "MSFT", name: "Microsoft" },
  { ticker: "GOOGL", name: "Alphabet" },
  { ticker: "AMZN", name: "Amazon" },
  { ticker: "META", name: "Meta" },
  { ticker: "NVDA", name: "NVIDIA" },
  { ticker: "AMD", name: "AMD" },
  { ticker: "ANET", name: "Arista" },
  { ticker: "AAPL", name: "Apple" },
  { ticker: "PLTR", name: "Palantir" },
];
export const checkedCompany = (ticker: string) => COMPANIES.find((company) => company.ticker === ticker);

/** The server wants the access code first. */
export class NeedsCode extends Error {}

/** Something the server says that a reader can use, such as why a company has no page. */
export class Said extends Error {}

async function json<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, signal ? { signal } : {});
  const isJson = response.headers.get("content-type")?.includes("json");
  if (!response.ok && isJson) {
    const { error } = (await response.json()) as { error?: string };
    if (error) throw new Said(error);
  }
  if (!response.ok || !isJson) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

/** Companies on the SEC's list whose name or ticker fits, without the checked ones. */
export const searchCompanies = (query: string, signal: AbortSignal) =>
  json<Listed[]>(`/api/companies?q=${encodeURIComponent(query)}`, signal);
/** The page of a company with no saved file. Only the ticker comes back when it's a checked one under another ticker. */
export const companyPage = (ticker: string, newest = false) =>
  json<CompanyPage | { ticker: string }>(`/api/page?company=${encodeURIComponent(ticker)}${newest ? "&newest" : ""}`);
/** The best-effort companies whose brief is already written. */
export const savedBriefs = () => json<Listed[]>("/api/briefs");
export const savedBrief = (ticker: string) => json<SavedBrief>(`/briefs/${ticker}.json`);
export const filingFor = (ticker: string, quarter: number) =>
  json<FilingView>(`/api/filing?company=${ticker}&quarter=${quarter}`);

/** Whether live questions are open, and whether this browser has given the access code. */
export const status = () => json<{ live: boolean; unlocked: boolean }>("/api/status");

/** Gives the server the access code, which then lets this browser in for 90 days. Throws what to tell the reader. */
export async function unlock(code: string): Promise<void> {
  const response = await fetch("/api/access", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  }).catch(() => null);
  if (response?.ok) return;
  throw new Error(
    response?.status === 401
      ? "That isn’t the code. Check it and try again."
      : "The app didn’t answer. Try again in a moment.",
  );
}

const TOKEN = "tiingo-token";
/** The reader's own token for share prices. It stays in their browser and goes along with their questions. */
export const marketToken = {
  get: () => localStorage.getItem(TOKEN),
  set: (token: string) => localStorage.setItem(TOKEN, token),
  remove: () => localStorage.removeItem(TOKEN),
};

/** Asks a live question and hands over each event as it arrives. */
export async function ask(
  request: {
    question: string;
    brief: boolean;
    conversationId: string;
    company: string;
    period: string;
    marketToken?: string;
  },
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
    const { error, reason } = (await response.json().catch(() => ({}))) as { error?: string; reason?: string };
    if (reason === "access code") throw new NeedsCode(error);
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
