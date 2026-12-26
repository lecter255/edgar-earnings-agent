import Anthropic from "@anthropic-ai/sdk";
import { MODELS, type ModelId } from "../src/config.ts";

// Shows whether a newer Opus or Sonnet is out than the ones pinned in src/config.ts.
// Usage: ANTHROPIC_API_KEY=... pnpm models
const client = new Anthropic();
const newest: Partial<Record<ModelId, { id: string; created: string }>> = {};
for await (const { id, created_at } of client.models.list()) {
  const family = (Object.keys(MODELS) as ModelId[]).find((name) => id.startsWith(`claude-${name}-`));
  if (family && created_at > (newest[family]?.created ?? "")) newest[family] = { id, created: created_at };
}
for (const [family, pinned] of Object.entries(MODELS) as [ModelId, (typeof MODELS)[ModelId]][]) {
  const found = newest[family];
  if (!found) console.log(`${family}: none listed for this key. Pinned: ${pinned.id}`);
  else if (found.id === pinned.id) console.log(`${family}: ${pinned.id} is the newest.`);
  else
    console.log(
      `${family}: ${found.id} is newer than ${pinned.id}. To move, change the id, name and prices in src/config.ts, run the evals, and compare the reports.`,
    );
}
