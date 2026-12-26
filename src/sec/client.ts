/** Everything the app reads from the SEC goes through this, so evals can replay saved responses instead. */
export interface SecClient {
  text(url: string): Promise<string>;
}

export class SecError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const TRIES = 3;
const TIMEOUT_MS = 20_000;

/** Reads from sec.gov. The SEC asks automated clients to say who they are and to stay under ten requests a
 * second; `takeTurn` waits for a slot in the app's own, lower limit. */
export function liveSecClient(options: { contact: string; takeTurn: () => Promise<void> }): SecClient {
  return {
    async text(url) {
      let status = 0;
      for (let attempt = 1; attempt <= TRIES; attempt++) {
        await options.takeTurn();
        try {
          const response = await fetch(url, {
            headers: { "user-agent": `EarningsBrief/1.0 (${options.contact})` },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          if (response.ok) return await response.text();
          status = response.status;
          await response.body?.cancel();
          if (status !== 429 && status < 500) break;
        } catch {
          status = 0;
        }
        if (attempt < TRIES) await new Promise((done) => setTimeout(done, 500 * 2 ** attempt));
      }
      if (status === 404) throw new SecError("The SEC has no document at that address.", 404);
      throw new SecError(`SEC EDGAR didn't answer (${status || "timed out"}). Try again in a minute.`, status);
    },
  };
}
