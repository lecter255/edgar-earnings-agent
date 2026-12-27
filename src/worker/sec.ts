import { liveSecClient, type SecClient, SecError } from "../sec/client.ts";
import type { Env } from "./env.ts";

/** The SEC, with every request waiting its turn in the line the whole app shares. */
export function secClient(env: Env): SecClient {
  const gate = env.SEC_GATE.getByName("all");
  const takeTurn = async () => {
    const wait = await gate.reserve();
    if (wait === null) throw new SecError("Too many people are reading filings right now. Try again in a minute.", 429);
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
  };
  return liveSecClient({ contact: env.SEC_CONTACT_EMAIL, takeTurn });
}
