/** Asks for the access code before anything that costs money or belongs to the owner.
 *
 * With SITE_PUBLIC set to exactly "true" (in wrangler.jsonc), pages, tables and saved briefs are open to everyone. Live
 * runs, the MCP server and the usage page need the code. With anything else, the whole site does.
 *
 * The code is SITE_ACCESS_KEY. A reader types it once, or opens the site with ?key=<code>, and the browser gets a cookie
 * for 90 days. Programs send it in the `x-access-key` header. A new code signs everyone out. Without one set, what needs
 * it is closed to everyone. */

import { PRIVATE_HEADERS, privatePage } from "./private-page.ts";

export interface LockEnv {
  SITE_PUBLIC?: string;
  SITE_ACCESS_KEY?: string;
}

export const ACCESS_HEADER = "x-access-key";
/** What the app spends. */
export const USAGE_PATH = "/usage";
const ACCESS_PATH = "/api/access";
/** Tells the page to ask for the code, apart from every other reason to refuse. */
export const NEEDS_CODE = "access code";

/** What needs the code on a public site. Each of these either costs money or shows what was spent. */
const needsCode = (request: Request, { pathname }: URL) =>
  pathname === USAGE_PATH || pathname === "/mcp" || (pathname === "/api/runs" && request.method === "POST");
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

const ownerOnly = (wrong: boolean) => `<p class="name">Earnings Brief</p>
<h1>Usage needs an <mark>access code</mark></h1>
<p>This page shows what the app spends, so it’s for the person who runs it.</p>
${wrong ? '<p role="alert"><b>That isn’t the code.</b> Check it and try again.</p>' : ""}
<form method="post" action="${USAGE_PATH}"><label for="code">Access code</label>
<div><input id="code" name="code" type="password" autocomplete="current-password" required autofocus><button>Open</button></div></form>
<nav><a href="/">Back to the app</a></nav>`;

const FORM_STYLE = `
form { margin-top: 24px }
label { display: block; margin-bottom: 6px; font-weight: 600 }
form div { display: flex; flex-wrap: wrap; gap: 10px }
input { flex: 1 1 200px; min-width: 0; height: 48px; padding: 0 14px; border: 1.5px solid var(--muted); border-radius: 12px; background: transparent; color: inherit; font: inherit }
button { height: 48px; padding: 0 22px; border: 0; border-radius: 12px; background: var(--brand); color: var(--tile); font: inherit; font-weight: 700; cursor: pointer }
input:focus-visible, button:focus-visible { outline: 3px solid var(--brand); outline-offset: 2px }`;

function refusal(url: URL, status: number, isPublic: boolean, wrong = false): Response {
  if (url.pathname === USAGE_PATH)
    return privatePage("Earnings Brief usage", ownerOnly(wrong), { status, style: FORM_STYLE });
  if (url.pathname === "/mcp" || url.pathname.startsWith("/api/")) {
    const error = isPublic
      ? `This needs an access code, because it costs money to run. Programs send it in the ${ACCESS_HEADER} header.`
      : `Earnings Brief is in private preview. Open it with its key, or send the key in the ${ACCESS_HEADER} header.`;
    return Response.json({ error, reason: NEEDS_CODE }, { status, headers: PRIVATE_HEADERS });
  }
  return privatePage("Earnings Brief: private preview", PREVIEW, { status });
}

/** The code someone typed, on the page or on the usage page's own form. */
async function typedCode(request: Request): Promise<string | null> {
  // Far more than a code needs.
  if (Number(request.headers.get("content-length")) > 2_000) return null;
  try {
    const code = request.headers.get("content-type")?.includes("json")
      ? ((await request.json()) as { code?: unknown } | null)?.code
      : (await request.formData()).get("code");
    return typeof code === "string" ? code.trim() : null;
  } catch {
    return null;
  }
}

/** Runs `open` for those who may do what they ask, and tells it whether they have the code. */
export async function behindLock(
  request: Request,
  env: LockEnv,
  open: (hasCode: boolean) => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);
  const isPublic = env.SITE_PUBLIC === "true";
  // Says only that the app is up, for checks after a deploy.
  if (url.pathname === "/health") return open(false);
  const closed = !isPublic || needsCode(request, url) || url.pathname === ACCESS_PATH;
  if (!env.SITE_ACCESS_KEY) return closed ? refusal(url, 503, isPublic) : open(false);

  const expected = await digest(env.SITE_ACCESS_KEY);
  const matches = async (code: string | null) => code !== null && same(await digest(code), expected);
  const cookie = `${COOKIE}=${expected}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;

  if (request.method === "GET" && (await matches(url.searchParams.get("key")))) {
    url.searchParams.delete("key");
    // Starting with one slash, so that a path such as //example.com can't lead to another site.
    const location = url.pathname.replace(/^\/+/, "/") + url.search;
    return new Response(null, { status: 302, headers: { ...PRIVATE_HEADERS, location, "set-cookie": cookie } });
  }
  if (request.method === "POST" && url.pathname === ACCESS_PATH) {
    if (await matches(await typedCode(request)))
      return new Response(null, { status: 204, headers: { ...PRIVATE_HEADERS, "set-cookie": cookie } });
    return Response.json(
      { error: "That isn’t the code. Check it and try again.", reason: NEEDS_CODE },
      { status: 401, headers: PRIVATE_HEADERS },
    );
  }
  const hasCode = same(cookieIn(request) ?? "", expected) || (await matches(request.headers.get(ACCESS_HEADER)));
  // With the code, the same address takes the usage page's own buttons.
  if (request.method === "POST" && url.pathname === USAGE_PATH && !hasCode) {
    if (!(await matches(await typedCode(request)))) return refusal(url, 401, isPublic, true);
    const headers = { ...PRIVATE_HEADERS, location: USAGE_PATH, "set-cookie": cookie };
    return new Response(null, { status: 303, headers });
  }

  if (closed && !hasCode) return refusal(url, 401, isPublic);
  const response = await open(hasCode);
  if (isPublic) return response;
  const own = new Response(response.body, response);
  own.headers.set("x-robots-tag", PRIVATE_HEADERS["x-robots-tag"]);
  // The browser may keep files, but nothing in between may, or it would hand them to people without the key.
  own.headers.set("cache-control", (own.headers.get("cache-control") ?? "no-store").replace(/\bpublic\b/, "private"));
  return own;
}
