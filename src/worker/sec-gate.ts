import { DurableObject } from "cloudflare:workers";
import { LIMITS } from "../config.ts";
import type { Env } from "./env.ts";

const GAP_MS = 1000 / LIMITS.secRequestsPerSecond;

/** Spaces out every request to the SEC, across all visitors. There is one of these for the whole app. */
export class SecGate extends DurableObject<Env> {
  private nextSlot = 0;

  /** Returns how long to wait before sending the next request, or null when the line is too long to join. */
  reserve(): number | null {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot + GAP_MS);
    if (slot - now > LIMITS.secQueueMs) return null;
    this.nextSlot = slot;
    return slot - now;
  }
}
