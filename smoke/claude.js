// One tiny call per model we plan to use, to prove the key, its workspace and its limits work.
// The log is public, so describe the key's shape and never print any of it.
const key = process.env.KEY ?? "";
console.log("key has the expected prefix:", key.startsWith("sk-ant-api"));
console.log("key is full length:", key.length >= 90);
console.log("key has stray characters:", /[^A-Za-z0-9_-]/.test(key));

for (const model of ["claude-opus-5-6", "claude-sonnet-5-6"]) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key.trim(),
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 512,
      messages: [{ role: "user", content: "Reply with the word ready." }],
    }),
  });
  const body = await res.json();
  console.log(model, res.status, body.stop_reason ?? body.error?.message);
  if (!res.ok) process.exitCode = 1;
}
