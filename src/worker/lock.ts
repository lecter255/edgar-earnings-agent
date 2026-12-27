/** Keeps the whole site private until its release: the pages, the API and the MCP server.
 *
 * Open the site once with ?key=<SITE_ACCESS_KEY>. The browser gets a cookie for 90 days and is sent on to the same
 * address without the key, so the key doesn't stay in the address bar. Programs send it in the `x-access-key` header.
 *
 * Only SITE_PUBLIC set to exactly "true" (in wrangler.jsonc) opens the site, except for the usage page. Without a key set, a private site refuses
 * everyone. A new key signs everyone out. */

import { PRIVATE_HEADERS, privatePage } from "./private-page.ts";

export interface LockEnv {
  SITE_PUBLIC?: string;
  SITE_ACCESS_KEY?: string;
}

export const ACCESS_HEADER = "x-access-key";
/** What the app spends. It needs the key even after the release. */
export const USAGE_PATH = "/usage";
const COOKIE = "site_access";
const MAX_AGE = 90 * 86_400;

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

const PREVIEW = `<p class="name">Earnings Brief</p>
<h1>This is a <mark>private preview</mark> for now</h1>
<p>An agent that reads SEC filings and writes earnings briefs, with every number linked to its source. It isn’t open to everyone yet.</p>
<p>If you were given a link with a key, open that link once and this browser will remember it.</p>
<nav><a href="https://derekxie.com/projects/earnings-brief/">See how it works</a><a href="https://github.com/lecter255/edgar-earnings-agent">Code on GitHub</a></nav>`;

const OWNER_ONLY = `<p class="name">Earnings Brief</p>
<h1>This page is <mark>private</mark></h1>
<p>It’s for the person who runs the app, and it opens with a key.</p>
<nav><a href="/">Open the app</a></nav>`;

function refusal(url: URL, status: number): Response {
  if (url.pathname === "/mcp" || url.pathname.startsWith("/api/")) {
    const error = `Earnings Brief is in private preview. Open it with its key, or send the key in the ${ACCESS_HEADER} header.`;
    return Response.json({ error }, { status, headers: PRIVATE_HEADERS });
  }
  if (url.pathname === USAGE_PATH) return privatePage("Earnings Brief: private", OWNER_ONLY, { status });
  return privatePage("Earnings Brief: private preview", PREVIEW, { status });
}

/** Runs `open` only for those who may come in. */
export async function behindLock(request: Request, env: LockEnv, open: () => Promise<Response>): Promise<Response> {
  const url = new URL(request.url);
  if (env.SITE_PUBLIC === "true" && url.pathname !== USAGE_PATH) return open();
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
        ...PRIVATE_HEADERS,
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
  own.headers.set("x-robots-tag", PRIVATE_HEADERS["x-robots-tag"]);
  // The browser may keep files, but nothing in between may, or it would hand them to people without the key.
  own.headers.set("cache-control", (own.headers.get("cache-control") ?? "no-store").replace(/\bpublic\b/, "private"));
  return own;
}
