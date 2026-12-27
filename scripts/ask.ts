import type { RunEvent } from "../src/agent/loop.ts";

// Asks a running app one question and prints what happened. Used after each deploy.
// SITE_ACCESS_KEY is needed while the site is private.
// Usage: pnpm ask https://earnings.derekxie.com "What was Azure's revenue last quarter?"
const [base, question] = process.argv.slice(2);
if (!base || !question) throw new Error('Usage: pnpm ask <address> "<question>"');

const response = await fetch(new URL("/api/runs", base), {
  method: "POST",
  headers: { "content-type": "application/json", "x-access-key": process.env.SITE_ACCESS_KEY ?? "" },
  body: JSON.stringify({ question, conversationId: crypto.randomUUID() }),
});
if (!response.ok || !response.body) throw new Error(`${response.status} ${await response.text()}`);

let done = false;
let buffer = "";
const decoder = new TextDecoder();
for await (const chunk of response.body) {
  buffer += decoder.decode(chunk, { stream: true });
  const messages = buffer.split("\n\n");
  buffer = messages.pop()!;
  for (const message of messages) {
    if (!message.startsWith("data: ")) continue;
    const event = JSON.parse(message.slice(6)) as RunEvent;
    if (event.type === "route") console.log(`${event.model}, ${event.effort} effort: ${event.reason}`);
    if (event.type === "tool_call") console.log("→", event.name, JSON.stringify(event.input));
    if (event.type === "tool_result")
      console.log("←", event.failed ? `failed: ${event.result}` : "ok", `${event.ms} ms`);
    if (event.type === "error") throw new Error(event.message);
    if (event.type === "done") {
      const { answer, citations, trace, stoppedEarly } = event.result;
      console.log(`\n${answer}\n`);
      console.log(
        `${citations.matched} of ${citations.numbers} numbers match their source`,
        citations.problems,
        citations.unknownRefs,
      );
      console.log(
        `${(trace.totalMs / 1000).toFixed(1)} s, first words after ${((trace.firstAnswerMs ?? 0) / 1000).toFixed(1)} s, $${trace.costUsd.toFixed(4)}`,
      );
      if (stoppedEarly) throw new Error(`Stopped early: ${stoppedEarly}`);
      done = citations.numbers > 0 && citations.unknownRefs.length === 0;
    }
  }
}
if (!done) throw new Error("No cited answer came back");
