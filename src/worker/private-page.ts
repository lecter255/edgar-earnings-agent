/** The frame of the pages the Worker writes itself: the notice on a closed site and the usage page. No scripts. */

export const PRIVATE_HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };

const STYLE = `
:root { color-scheme: light dark; --bg: #e6efe9; --tile: #fbfdfb; --ink: #0f2a20; --muted: #48615a; --line: #cfddd5; --brand: #0f6b4a; --mark: #f7e3a6 }
@media (prefers-color-scheme: dark) { :root { --bg: #0a1d16; --tile: #112a21; --ink: #eaf4ee; --muted: #a5c0b3; --line: #244538; --brand: #f0c14b; --mark: #5e5015 } }
* { box-sizing: border-box }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 20px; background: var(--bg); color: var(--ink); font: 17px/1.55 system-ui, sans-serif }
main { max-width: 34rem; padding: clamp(28px, 6vw, 48px); border-radius: 24px; background: var(--tile) }
.name { margin: 0 0 28px; font-weight: 700 }
h1 { margin: 0 0 16px; font-size: clamp(30px, 7vw, 42px); line-height: 1.1; letter-spacing: -0.02em; text-wrap: balance }
mark { padding: 0 0.15em; border-radius: 6px; background: var(--mark); color: inherit }
p { margin: 0 0 16px; color: var(--muted) }
nav { display: flex; flex-wrap: wrap; gap: 8px 24px; margin-top: 28px }
a { color: var(--brand); font-weight: 600; text-underline-offset: 4px; padding: 6px 0 }
a:focus-visible { outline: 3px solid var(--brand); outline-offset: 3px; border-radius: 4px }`;

/** `body` is HTML, so anything in it that isn't ours has to be escaped first. */
export function privatePage(title: string, body: string, { status = 200, style = "" } = {}): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>${STYLE}${style}
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      ...PRIVATE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      "referrer-policy": "strict-origin-when-cross-origin",
      "strict-transport-security": "max-age=31536000",
      "x-content-type-options": "nosniff",
    },
  });
}
