// Stub Worker for the access test. It answers two questions: can we deploy, and does the SEC
// accept requests that leave from Cloudflare's network? The real app replaces it.
const SEC_URLS = {
  data: "https://data.sec.gov/submissions/CIK0000789019.json",
  tickers: "https://www.sec.gov/files/company_tickers.json",
};

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return Response.json({ ok: true });
    if (pathname === "/smoke/sec") {
      if (!env.SEC_CONTACT_EMAIL) return Response.json({ error: "SEC contact is not set" }, { status: 503 });
      const results = {};
      for (const [name, url] of Object.entries(SEC_URLS)) {
        // Cached for five minutes so a public caller can't use this route to flood the SEC.
        const res = await fetch(url, {
          headers: { "User-Agent": `EarningsBrief/0.1 (${env.SEC_CONTACT_EMAIL})` },
          cf: { cacheTtl: 300, cacheEverything: true },
        });
        results[name] = res.status;
        await res.body?.cancel();
      }
      const ok = Object.values(results).every((status) => status === 200);
      return Response.json({ ok, results }, { status: ok ? 200 : 502 });
    }
    return new Response("Earnings Brief is being built.", { headers: { "X-Robots-Tag": "noindex" } });
  },
};
