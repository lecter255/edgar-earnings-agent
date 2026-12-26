import { edgarPool, replayClient } from "../evals/replay.ts";
import { marketContext } from "../src/market/context.ts";
import { COMPANIES } from "../src/sec/companies.ts";

// Checks the share price tool against the real Tiingo API. Prints what came back, but no prices, since those may not
// be passed on.
// Usage: TIINGO_API_KEY=... pnpm market
const token = process.env.TIINGO_API_KEY;
if (!token) throw new Error("Set TIINGO_API_KEY.");
const edgarFor = edgarPool(replayClient());
for (const company of COMPANIES) {
  const reports = (await edgarFor(company).releaseFilings()).slice(0, 8).map((filing) => filing.filed);
  const result = await marketContext(company, token, reports);
  const rsi = Number(result.indicators.find((i) => i.name === "14-day RSI")?.value);
  const complete = result.indicators.length === 5 && result.moves_after_reports.length === 8 && rsi > 0 && rsi < 100;
  console.log(
    `${company.ticker}: ${complete ? "ok" : "INCOMPLETE"}, prices through ${result.prices_through}, ${result.indicators.length} indicators, ${result.moves_after_reports.length} reports`,
  );
  if (!complete) process.exitCode = 1;
}
