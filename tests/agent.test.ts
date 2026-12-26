import { expect, test } from "vitest";
import { type RunEvent, runAgent } from "../src/agent/loop.ts";
import type { Entry, Provider, Turn, TurnRequest } from "../src/agent/provider.ts";
import { nextRoute, route } from "../src/agent/router.ts";
import type { Toolbox } from "../src/agent/tools.ts";
import { LIMITS } from "../src/config.ts";

const usage = { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 };
const turn = (part: Partial<Turn>): Turn => ({
  raw: {},
  text: "",
  calls: [],
  stop: "answered",
  servedBy: "claude-sonnet-5-6",
  usage,
  firstTokenMs: 1,
  ...part,
});
const call = (id: string) => ({ id, name: "get_earnings_release", input: { company: "MSFT" } });

/** Plays back scripted turns and remembers what it was asked. */
function scripted(turns: Partial<Turn>[]) {
  const requests: TurnRequest[] = [];
  const provider: Provider = {
    async turn(request, hear) {
      requests.push({ ...request, history: [...request.history] });
      const next = turn(turns[Math.min(requests.length, turns.length) - 1]!);
      if (next.text) hear.text(next.text);
      return next;
    },
  };
  return { provider, requests };
}

const toolbox: Toolbox = {
  definitions: [],
  call: async ({ id }) => ({
    callId: id,
    failed: false,
    text: JSON.stringify({
      ref: "MSFT.2027Q1.revenue",
      name: "Revenue",
      value: "$92.279 billion",
      source_url: "https://sec",
    }),
  }),
};

async function run(turns: Partial<Turn>[], history: Entry[] = [{ role: "user", text: "MSFT revenue?" }]) {
  const events: RunEvent[] = [];
  const { provider, requests } = scripted(turns);
  const result = await runAgent({
    provider,
    toolbox,
    route: route("MSFT revenue?"),
    history,
    emit: (e) => events.push(e),
  });
  return { result, events, requests, history };
}

test("calls tools, then answers with a checked citation", async () => {
  const { result, events, history } = await run([
    { stop: "tools", calls: [call("a"), call("b")], text: "Looking" },
    { text: "Revenue was $92.3 billion [[MSFT.2027Q1.revenue]]." },
  ]);
  expect(result.citations).toMatchObject({ numbers: 1, matched: 1 });
  expect(result.sources[0]!.url).toBe("https://sec");
  expect(result.trace.steps.map((s) => s.kind)).toEqual(["model", "tool", "tool", "model"]);
  expect(result.trace.costUsd).toBeCloseTo((2 * (1000 * 2 + 100 * 10)) / 1e6);
  expect(events.map((e) => e.type)).toEqual([
    "route",
    "text",
    "text_was_progress",
    "tool_call",
    "tool_call",
    "tool_result",
    "tool_result",
    "text",
  ]);
  expect(history.map((h) => h.role)).toEqual(["user", "assistant", "tools", "assistant"]);
});

test("answers both calls in one message, as the API requires", async () => {
  const { requests } = await run([{ stop: "tools", calls: [call("a"), call("b")] }, { text: "Done." }]);
  const last = requests[1]!.history.at(-1)!;
  expect(last.role === "tools" && last.answers.map((a) => a.callId)).toEqual(["a", "b"]);
});

test("stops asking for tools at the limit and says so", async () => {
  const endless = Array.from({ length: LIMITS.toolRounds }, () => ({ stop: "tools" as const, calls: [call("a")] }));
  const { result, requests } = await run([...endless, { text: "What I have so far." }]);
  expect(requests).toHaveLength(LIMITS.toolRounds + 1);
  expect(requests.at(-1)!.mustAnswer).toBe(true);
  expect(result).toMatchObject({ stoppedEarly: "tool limit", answer: "What I have so far." });
});

test("discards a turn whose tool calls broke their schema, and asks again", async () => {
  const { result, history, requests } = await run([{ stop: "broken" }, { text: "Fine." }]);
  expect(result.answer).toBe("Fine.");
  expect(requests).toHaveLength(2);
  expect(history).toHaveLength(2);
});

test("gives up on a turn that stays broken", async () => {
  await expect(run([{ stop: "broken" }])).rejects.toThrow("never matched");
});

test("a declined question gets a plain reply", async () => {
  expect((await run([{ stop: "refused" }])).result.stoppedEarly).toBe("declined");
});

test.each([
  ["What was Azure's growth last quarter?", "sonnet"],
  ["NVDA data center revenue Q3 FY2027", "sonnet"],
  ["How much did Arista spend on buybacks?", "sonnet"],
  ["Brief me on Microsoft's latest quarter", "opus"],
  ["Why did Meta's operating income fall?", "opus"],
  ["Amazon and Google capex last quarter", "opus"],
])("routes “%s” to %s", (question, model) => {
  expect(route(question).model).toBe(model);
});

test("a conversation moves up to the larger model once and stays", () => {
  const lookup = nextRoute("AMD revenue?", null);
  const analysis = nextRoute("Why did it grow?", lookup);
  expect([lookup.model, analysis.model, nextRoute("And net income?", analysis).model]).toEqual([
    "sonnet",
    "opus",
    "opus",
  ]);
});

test("a turn cut off while asking for tools leaves the conversation usable", async () => {
  const { result, history } = await run([{ stop: "cut off", text: "Looking", calls: [call("a")] }]);
  expect(result.stoppedEarly).toBe("length limit");
  expect(history.map((entry) => entry.role)).toEqual(["user"]);
});

test("a run that has spent enough answers with what it has", async () => {
  const dear = { ...usage, output: 60_000 };
  const { result } = await run([{ stop: "tools", calls: [call("a")], usage: dear }, { text: "Done." }]);
  expect(result.stoppedEarly).toBe("cost limit");
});
