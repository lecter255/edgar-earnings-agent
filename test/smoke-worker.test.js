import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../smoke/worker.js";

const get = (path, env = {}) => worker.fetch(new Request(`https://example.com${path}`), env);

test("health answers without any secrets", async () => {
  assert.deepEqual(await (await get("/health")).json(), { ok: true });
});

test("the SEC check refuses to run without a contact", async () => {
  assert.equal((await get("/smoke/sec")).status, 503);
});

test("the SEC check reports a refusal and never leaks the contact", async (t) => {
  const agents = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    agents.push(init.headers["User-Agent"]);
    return new Response("", { status: url.includes("tickers") ? 403 : 200 });
  });
  const res = await get("/smoke/sec", { SEC_CONTACT_EMAIL: "contact@example.com" });
  const body = await res.text();
  assert.equal(res.status, 502);
  assert.deepEqual(JSON.parse(body).results, { data: 200, tickers: 403 });
  assert.ok(agents.every((agent) => agent.includes("contact@example.com")));
  assert.ok(!body.includes("contact@example.com"));
});
