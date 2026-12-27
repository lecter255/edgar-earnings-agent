import { expect, test } from "vitest";
import { behindLock, type LockEnv } from "../src/worker/lock.ts";

const SITE = "https://earnings.derekxie.com";
const KEY = "test-key-123";
const LOCKED: LockEnv = { SITE_ACCESS_KEY: KEY, SITE_PUBLIC: "false" };

async function visit(path: string, env: LockEnv, headers: Record<string, string> = {}, method = "GET") {
  let served = false;
  const response = await behindLock(new Request(`${SITE}${path}`, { headers, method }), env, async () => {
    served = true;
    return new Response("inside", { headers: { "cache-control": "public, max-age=300" } });
  });
  return { response, served, header: (name: string) => response.headers.get(name) };
}

const cookie = async () => (await visit(`/?key=${KEY}`, LOCKED)).header("set-cookie")!.split(";")[0]!;

test.each(["/", "/ko", "/briefs/MSFT.json", "/assets/index.js", "/api/status", "/api/page?company=KO", "/mcp"])(
  "%s is closed without the key",
  async (path) => {
    const { response, served, header } = await visit(path, LOCKED);
    expect([response.status, served]).toEqual([401, false]);
    expect(header("cache-control")).toBe("no-store");
    expect(header("x-robots-tag")).toContain("noindex");
    expect(header("content-type")).toContain(/^\/(api|mcp)/.test(path) ? "json" : "html");
  },
);

test("only the exact word opens the site to everyone", async () => {
  expect((await visit("/", { SITE_PUBLIC: "true" })).served).toBe(true);
  for (const SITE_PUBLIC of [undefined, "", "TRUE", "1", " true"])
    expect((await visit("/", { ...LOCKED, ...(SITE_PUBLIC === undefined ? {} : { SITE_PUBLIC }) })).served).toBe(false);
});

const OPEN: LockEnv = { SITE_PUBLIC: "true", SITE_ACCESS_KEY: KEY };

test.each(["/", "/ko", "/briefs/MSFT.json", "/api/page?company=KO", "/api/briefs", "/api/status"])(
  "%s is free on the open site",
  async (path) => {
    const { served, header } = await visit(path, OPEN);
    expect(served).toBe(true);
    expect(header("x-robots-tag")).toBeNull();
    expect(header("cache-control")).toBe("public, max-age=300");
  },
);

test("the MCP server is open on the open site, because its caller pays for the model", async () => {
  expect((await visit("/mcp", OPEN, {}, "POST")).served).toBe(true);
  expect((await visit("/mcp", LOCKED, {}, "POST")).response.status).toBe(401);
});

test("what costs money needs the code on the open site", async () => {
  for (const [path, method] of [
    ["/api/runs", "POST"],
    ["/usage", "GET"],
  ] as const) {
    const refused = await visit(path, OPEN, {}, method);
    expect([path, refused.response.status, refused.served]).toEqual([path, 401, false]);
    expect((await visit(path, { SITE_PUBLIC: "true" }, {}, method)).response.status).toBe(503);
    expect((await visit(path, OPEN, { cookie: await cookie() }, method)).served).toBe(true);
    expect((await visit(path, OPEN, { "x-access-key": KEY }, method)).served).toBe(true);
  }
  expect(await (await visit("/api/runs", OPEN, {}, "POST")).response.json()).toMatchObject({ reason: "access code" });
  expect((await visit(`/usage?key=${KEY}`, OPEN)).header("location")).toBe("/usage");
});

test("the app knows who has the code", async () => {
  const ask = async (headers: Record<string, string>) => {
    let told: boolean | null = null;
    await behindLock(new Request(`${SITE}/api/status`, { headers }), OPEN, async (hasCode) => {
      told = hasCode;
      return new Response();
    });
    return told;
  };
  expect(await ask({})).toBe(false);
  expect(await ask({ cookie: "site_access=true" })).toBe(false);
  expect(await ask({ cookie: await cookie() })).toBe(true);
});

const type = (path: string, body: BodyInit, headers: Record<string, string> = {}) =>
  behindLock(new Request(`${SITE}${path}`, { method: "POST", body, headers }), OPEN, async () => {
    throw new Error("Typing a code opens nothing by itself");
  });

test("the typed code becomes the same cookie", async () => {
  const json = { "content-type": "application/json" };
  const right = await type("/api/access", JSON.stringify({ code: ` ${KEY} ` }), json);
  expect(right.status).toBe(204);
  expect(right.headers.get("set-cookie")).toContain(await cookie());
  for (const body of [JSON.stringify({ code: "nope" }), JSON.stringify({ code: 1 }), "null", "{"]) {
    const wrong = await type("/api/access", body, json);
    expect([wrong.status, wrong.headers.get("set-cookie")]).toEqual([401, null]);
  }
  const form = await type("/usage", new URLSearchParams({ code: KEY }));
  expect([form.status, form.headers.get("location")]).toEqual([303, "/usage"]);
  // Someone who is in already gets through to the page's own buttons.
  await expect(type("/usage", new URLSearchParams({ ticker: "KO" }), { cookie: await cookie() })).rejects.toThrow();
  expect((await type("/usage", new URLSearchParams({ ticker: "KO" }))).status).toBe(401);
  const wrongForm = await type("/usage", new URLSearchParams({ code: "nope" }));
  expect(wrongForm.status).toBe(401);
  expect(await wrongForm.text()).toContain("That isn’t the code");
});

test("a private site without a key set lets nobody in", async () => {
  for (const SITE_ACCESS_KEY of ["", undefined]) {
    const env: LockEnv = { SITE_PUBLIC: "false", ...(SITE_ACCESS_KEY === undefined ? {} : { SITE_ACCESS_KEY }) };
    for (const headers of [{}, { cookie: "site_access=" }, { "x-access-key": "" }] as Record<string, string>[])
      expect((await visit("/?key=", env, headers)).response.status).toBe(503);
  }
});

test("the right key becomes a cookie and leaves the address", async () => {
  const { response, served, header } = await visit(`/ko?key=${KEY}&x=1`, LOCKED);
  expect([response.status, served, header("location")]).toEqual([302, false, "/ko?x=1"]);
  expect(header("set-cookie")).toMatch(/; Path=\/; Max-Age=7776000; HttpOnly; Secure; SameSite=Lax$/);
  expect(header("set-cookie")).not.toContain(KEY);
  expect(header("cache-control")).toBe("no-store");
  expect((await visit(`//example.com?key=${KEY}`, LOCKED)).header("location")).toBe("/example.com");
});

test.each(["nope", "", "test-key-12", "TEST-KEY-123"])("the wrong key “%s” gets nothing", async (key) => {
  const { response, header } = await visit(`/?key=${key}`, LOCKED);
  expect([response.status, header("set-cookie")]).toEqual([401, null]);
  expect((await visit("/api/runs", LOCKED, { "x-access-key": key }, "POST")).served).toBe(false);
});

test("the cookie or the header opens everything, and shared caches keep nothing", async () => {
  const withCookie = await visit("/api/page?company=KO", LOCKED, { cookie: `theme=dark; ${await cookie()}` });
  expect(withCookie.served).toBe(true);
  expect(withCookie.header("cache-control")).toBe("private, max-age=300");
  expect((await visit("/mcp", LOCKED, { "x-access-key": KEY }, "POST")).served).toBe(true);
});

test("a new key signs everyone out", async () => {
  const old = await cookie();
  expect((await visit("/", { ...LOCKED, SITE_ACCESS_KEY: "another" }, { cookie: old })).served).toBe(false);
});

test("the health check needs no key", async () => {
  expect((await visit("/health", LOCKED)).served).toBe(true);
});
