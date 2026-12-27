/** Keeps the whole site private until its release: the pages, the API and the MCP server.
 *
 * Open the site once with ?key=<SITE_ACCESS_KEY>. The browser gets a cookie for 90 days and is sent on to the same
 * address without the key, so the key doesn't stay in the address bar. Programs send it in the `x-access-key` header.
 *
 * Only SITE_PUBLIC set to exactly "true" (in wrangler.jsonc) opens the site. Without a key set, a private site refuses
 * everyone. A new key signs everyone out. */

export interface LockEnv {
  SITE_PUBLIC?: string;
  SITE_ACCESS_KEY?: string;
}

export const ACCESS_HEADER = "x-access-key";
const COOKIE = "site_access";
const MAX_AGE = 90 * 86_400;

const PRIVATE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };

/** The cookie holds this instead of the key, so the key can't be read from it. */
async function digest(key: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`site-access:v1:${key}`));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Takes as long for a near miss as for a wild guess. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

const cookieIn = (request: Request) =>
  request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Earnings Brief: private preview</title>
<style>
:root { color-scheme: light dark; --bg: #e6efe9; --tile: #fbfdfb; --ink: #0f2a20; --muted: #48615a; --brand: #0f6b4a; --mark: #f7e3a6 }
@media (prefers-color-scheme: dark) { :root { --bg: #0a1d16; --tile: #112a21; --ink: #eaf4ee; --muted: #a5c0b3; --brand: #f0c14b; --mark: #5e5015 } }
* { box-sizing: border-box }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 20px; background: var(--bg); color: var(--ink); font: 17px/1.55 system-ui, sans-serif }
main { max-width: 34rem; padding: clamp(28px, 6vw, 48px); border-radius: 24px; background: var(--tile) }
.name { margin: 0 0 28px; font-weight: 700 }
h1 { margin: 0 0 16px; font-size: clamp(30px, 7vw, 42px); line-height: 1.1; letter-spacing: -0.02em; text-wrap: balance }
mark { padding: 0 0.15em; border-radius: 6px; background: var(--mark); color: inherit }
p { margin: 0 0 16px; color: var(--muted) }
nav { display: flex; flex-wrap: wrap; gap: 8px 24px; margin-top: 28px }
a { color: var(--brand); font-weight: 600; text-underline-offset: 4px; padding: 6px 0 }
a:focus-visible { outline: 3px solid var(--brand); outline-offset: 3px; border-radius: 4px }
</style>
</head>
<body>
<main>
<p class="name">Earnings Brief</p>
<h1>This is a <mark>private preview</mark> for now</h1>
<p>An agent that reads SEC filings and writes earnings briefs, with every number linked to its source. It isn’t open to everyone yet.</p>
<p>If you were given a link with a key, open that link once and this browser will remember it.</p>
<nav><a href="https://derekxie.com/projects/earnings-brief/">See how it works</a><a href="https://github.com/lecter255/edgar-earnings-agent">Code on GitHub</a></nav>
</main>
</body>
</html>`;

function refusal(url: URL, status: number): Response {
  if (url.pathname === "/mcp" || url.pathname.startsWith("/api/")) {
    const error = `Earnings Brief is in private preview. Open it with its key, or send the key in the ${ACCESS_HEADER} header.`;
    return Response.json({ error }, { status, headers: PRIVATE });
  }
  return new Response(PAGE, {
    status,
    headers: {
      ...PRIVATE,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      "referrer-policy": "strict-origin-when-cross-origin",
      "strict-transport-security": "max-age=31536000",
      "x-content-type-options": "nosniff",
    },
  });
}

/** Runs `open` only for those who may come in. */
export async function behindLock(request: Request, env: LockEnv, open: () => Promise<Response>): Promise<Response> {
  if (env.SITE_PUBLIC === "true") return open();
  const url = new URL(request.url);
  // Says only that the app is up, for checks after a deploy.
  if (url.pathname === "/health") return open();
  if (!env.SITE_ACCESS_KEY) return refusal(url, 503);

  const expected = await digest(env.SITE_ACCESS_KEY);
  const matches = async (key: string | null) => key !== null && same(await digest(key), expected);

  if (request.method === "GET" && (await matches(url.searchParams.get("key")))) {
    url.searchParams.delete("key");
    return new Response(null, {
      status: 302,
      headers: {
        ...PRIVATE,
        // Starting with one slash, so that a path such as //example.com can't lead to another site.
        location: url.pathname.replace(/^\/+/, "/") + url.search,
        "set-cookie": `${COOKIE}=${expected}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
      },
    });
  }
  if (!same(cookieIn(request) ?? "", expected) && !(await matches(request.headers.get(ACCESS_HEADER))))
    return refusal(url, 401);

  const response = await open();
  const own = new Response(response.body, response);
  own.headers.set("x-robots-tag", PRIVATE["x-robots-tag"]);
  // The browser may keep files, but nothing in between may, or it would hand them to people without the key.
  own.headers.set("cache-control", (own.headers.get("cache-control") ?? "no-store").replace(/\bpublic\b/, "private"));
  return own;
}
