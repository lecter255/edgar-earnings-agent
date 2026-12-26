// Calls each CPU probe 40 times and counts real answers. Cloudflare tolerates a few overruns before it
// starts cutting requests off, so one success proves nothing.
const base = process.argv[2];
const CALLS = 40;
const rates = {};
for (const place of ["worker", "object"]) {
  for (const job of ["parse", "heavy", "stream"]) {
    const outcomes = {};
    for (let sent = 0; sent < CALLS; sent += 4) {
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          const outcome = await fetch(`${base}/smoke/cpu/${place}/${job}`, { signal: AbortSignal.timeout(20_000) })
            .then(async (res) => {
              const body = await res.text();
              if (res.ok) return JSON.parse(body).ok ? "ok" : "wrong answer";
              return `${res.status} ${body.match(/error code: \d+/)?.[0] ?? ""}`.trim();
            })
            .catch((error) => error.name);
          outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
        }),
      );
    }
    rates[`${place}/${job}`] = (outcomes.ok ?? 0) / CALLS;
    console.log(`${place}/${job}`, JSON.stringify(outcomes));
  }
}
const carries = (place) => ["parse", "heavy", "stream"].every((job) => rates[`${place}/${job}`] === 1);
console.log("Plain Worker is enough:", carries("worker"));
console.log("Durable Object is enough:", carries("object"));
if (!carries("worker") && !carries("object")) process.exitCode = 1;
