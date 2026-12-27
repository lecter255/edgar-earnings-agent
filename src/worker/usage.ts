import type { SavedCompany } from "./directory.ts";
import { privatePage } from "./private-page.ts";

/** What live runs have cost, for the owner. It never holds a question, an answer or anything about a visitor. */

export type RunKind = "brief" | "follow-up" | "off topic";

export interface LoggedRun {
  /** Milliseconds since 1970. */
  at: number;
  /** A ticker, or empty when the question came without a company. */
  company: string;
  kind: RunKind;
  /** With the effort, as in "Claude Opus 5.6, medium effort". */
  model: string;
  usd: number;
  running: boolean;
}

export interface UsageDay {
  /** A date in Pacific time, such as 2026-12-27. */
  day: string;
  usd: number;
  briefs: number;
  followUps: number;
  offTopic: number;
}

export interface Usage {
  open: boolean;
  budget: { usd: number; spent: number; ends: string };
  /** Everything counted since launch. */
  total: { usd: number; runs: number };
  /** When single runs began to be recorded. Before that there are only totals. */
  since: number;
  before: { usd: number; runs: number };
  /** Newest first, as are the runs. */
  days: UsageDay[];
  runs: LoggedRun[];
}

const ZONE = "America/Los_Angeles";
/** The owner's day, and not the budget's, which ends at midnight UTC. */
export const pacificDay = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: ZONE });

const time = (at: number) =>
  new Date(at).toLocaleString("en-US", {
    timeZone: ZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const date = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** Checks for unrelated questions cost far less than a cent, and shouldn't look free. */
const dollars = (usd: number) => (usd > 0 && usd < 0.005 ? "&lt;$0.01" : `$${Math.max(0, usd).toFixed(2)}`);
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const KINDS: Record<RunKind, string> = { brief: "New brief", "follow-up": "Follow-up", "off topic": "Turned away" };

const STYLE = `
body { place-items: start center }
main { width: 100%; max-width: 46rem; padding: clamp(22px, 5vw, 44px) }
h2 { margin: 40px 0 8px; font-size: 21px; letter-spacing: -0.01em }
progress { display: block; width: 100%; height: 14px; margin: 0 0 12px; border: 0; border-radius: 7px; overflow: hidden; appearance: none; background: var(--line) }
progress::-webkit-progress-bar { background: var(--line) }
progress::-webkit-progress-value { background: var(--brand) }
progress::-moz-progress-bar { background: var(--brand) }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums }
th, td { padding: 10px 0 10px 10px; border-top: 1px solid var(--line); text-align: right; vertical-align: top }
tbody th, td:last-child { white-space: nowrap }
th:first-child, td:first-child { padding-left: 0; text-align: left }
thead th { border-top: 0; color: var(--muted); font-size: 14px; line-height: 1.3; font-weight: 600; vertical-align: bottom }
tbody th { font-weight: 600 }
small { display: block; color: var(--muted); font-size: 14px; font-weight: 400 }
.note { font-size: 15px }
form button { min-height: 44px; padding: 0 16px; border: 1.5px solid var(--muted); border-radius: 12px; background: transparent; color: inherit; font: inherit; font-size: 15px; font-weight: 600; cursor: pointer }
form button:focus-visible { outline: 3px solid var(--brand); outline-offset: 2px }`;

function dayTable({ days, before, since }: Usage): string {
  const rows = days.map(
    (d) =>
      `<tr><th scope="row">${date(d.day)}</th><td>${dollars(d.usd)}</td><td>${d.briefs}</td><td>${d.followUps}</td><td>${d.offTopic}</td></tr>`,
  );
  if (before.runs > 0)
    rows.push(
      `<tr><th scope="row">Earlier<small>${plural(before.runs, "run")}, no details</small></th><td>${dollars(before.usd)}</td><td></td><td></td><td></td></tr>`,
    );
  return `<h2>By day</h2>
<p class="note">Single runs are recorded from ${time(since)}. Before that, only the total was kept.</p>
${rows.length === 0 ? "<p>No runs yet.</p>" : `<table><thead><tr><th scope="col">Day</th><th scope="col">Spent</th><th scope="col">New briefs</th><th scope="col">Follow-ups</th><th scope="col">Turned away</th></tr></thead><tbody>${rows.join("")}</tbody></table>`}`;
}

function runTable(runs: LoggedRun[]): string {
  if (runs.length === 0) return "";
  const rows = runs.map(
    (run) =>
      `<tr><td><b>${run.company ? `${escapeHtml(run.company)}, ${KINDS[run.kind].toLowerCase()}` : KINDS[run.kind]}</b><small>${escapeHtml(run.model)}<br>${time(run.at)}</small></td><td>${run.running ? "running" : dollars(run.usd)}</td></tr>`,
  );
  return `<h2>Latest runs</h2>
<table><thead><tr><th scope="col">Run</th><th scope="col">Cost</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

function briefTable(companies: SavedCompany[]): string {
  if (companies.length === 0) return "";
  const rows = companies.map(({ ticker, name, listed }) => {
    const button = `<button aria-label="${listed ? "Hide" : "Show"} ${escapeHtml(name)}">${listed ? "Hide" : "Show"}</button>`;
    return `<tr><td><b>${escapeHtml(name)}</b><small>${escapeHtml(ticker)}, ${listed ? "on the public list" : "hidden from the list"}</small></td><td><form method="post"><input type="hidden" name="ticker" value="${escapeHtml(ticker)}"><input type="hidden" name="listed" value="${!listed}">${button}</form></td></tr>`;
  });
  return `<h2 id="briefs">Saved briefs anyone can see</h2>
<p class="note">Each brief written with the code joins the public company list. Hiding a company takes it off the list, but its page still opens for someone who types its name.</p>
<table><tbody>${rows.join("")}</tbody></table>`;
}

export function usagePage(usage: Usage, companies: SavedCompany[]): Response {
  const { open, budget, total } = usage;
  const left = Math.max(0, budget.usd - budget.spent);
  const body = `<p class="name">Earnings Brief usage</p>
<h1><mark>${dollars(budget.spent)}</mark> spent, ${dollars(left)} left</h1>
<progress max="${budget.usd}" value="${Math.min(budget.spent, budget.usd)}" aria-label="Part of the budget that is spent"></progress>
<p>The budget is ${dollars(budget.usd)} until ${time(Date.parse(budget.ends))}. Live questions are ${open ? "open" : "closed"}. Since launch, ${plural(total.runs, "run")} cost ${dollars(total.usd)}.</p>
<p class="note">This is the app’s own count, worked out from tokens and list prices. The amount you’re billed is in the <a href="https://platform.claude.com/">Anthropic Console</a>, which also has the evals. Each release asks one question as a test, and it’s counted here.</p>
${dayTable(usage)}
${briefTable(companies)}
${runTable(usage.runs)}
<p class="note" style="margin-top:28px">Times are Pacific. Questions and visitors aren’t recorded here.</p>
<nav><a href="/">Open the app</a></nav>`;
  return privatePage("Earnings Brief usage", body, { style: STYLE });
}
