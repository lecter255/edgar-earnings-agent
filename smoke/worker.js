// Stub Worker for the access test. It answers a few questions: can we deploy, and does the SEC
// accept requests that leave from Cloudflare's network? Its /smoke/cpu routes answer a third: does the
// account's plan give enough CPU, in a plain Worker or in a Durable Object? The real app replaces it.
import { findRow, readTables, relayStream } from "./probe.js";

const RELEASE = "https://www.sec.gov/Archives/edgar/data/789019/000119312526436122/msft-ex99_1.htm";

const SEC_URLS = {
  data: "https://data.sec.gov/submissions/CIK0000789019.json",
  tickers: "https://www.sec.gov/files/company_tickers.json",
};

const secFetch = (url, env) =>
  fetch(url, {
    headers: { "User-Agent": `EarningsBrief/0.1 (${env.SEC_CONTACT_EMAIL})` },
    // Cached for five minutes so a public caller can't use these routes to flood the SEC.
    cf: { cacheTtl: 300, cacheEverything: true },
  });

async function runProbe(job, env) {
  if (job === "stream") {
    const relayed = await relayStream();
    return Response.json({ ok: relayed === 4000, relayed });
  }
  if (job === "parse" || job === "heavy") {
    if (!env.SEC_CONTACT_EMAIL) return Response.json({ error: "SEC contact is not set" }, { status: 503 });
    const res = await secFetch(RELEASE, env);
    if (!res.ok) return Response.json({ ok: false, sec: res.status }, { status: 502 });
    const html = await res.text();
    // A 10-Q or 10-K is roughly ten times the size of a release, so the heavy job parses it ten times.
    let tables;
    for (let pass = 0; pass < (job === "heavy" ? 10 : 1); pass++) tables = readTables(html);
    const row = findRow(tables, "total revenue");
    return Response.json({ ok: row !== null, row });
  }
  return new Response("Unknown probe", { status: 404 });
}

export class CpuProbe {
  constructor(_state, env) {
    this.env = env;
  }
  fetch(request) {
    return runProbe(new URL(request.url).pathname.split("/").at(-1), this.env);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return Response.json({ ok: true });
    if (pathname === "/smoke/sec") {
      if (!env.SEC_CONTACT_EMAIL) return Response.json({ error: "SEC contact is not set" }, { status: 503 });
      const results = {};
      for (const [name, url] of Object.entries(SEC_URLS)) {
        const res = await secFetch(url, env);
        results[name] = res.status;
        await res.body?.cancel();
      }
      const ok = Object.values(results).every((status) => status === 200);
      return Response.json({ ok, results }, { status: ok ? 200 : 502 });
    }
    const probe = pathname.match(/^\/smoke\/cpu\/(worker|object)\/(parse|heavy|stream)$/);
    if (probe) {
      const [, place, job] = probe;
      if (place === "worker") return runProbe(job, env);
      return env.CPU_PROBE.get(env.CPU_PROBE.idFromName("probe")).fetch(`https://probe/${job}`);
    }
    return new Response("Earnings Brief is being built.", { headers: { "X-Robots-Tag": "noindex" } });
  },
};
