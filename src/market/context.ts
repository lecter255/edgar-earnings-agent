import { z } from "zod";
import type { Company } from "../sec/companies.ts";
import { TOOLS, ToolError } from "../tools/tools.ts";
import { bandPosition, type Day, fromYearHigh, moveAfter, rsi, volumeAgainstAverage } from "./indicators.ts";

const TIMEOUT_MS = 10_000;
/** Enough for eight reports, which span two years. */
const HISTORY_DAYS = 800;
const SOURCE = "https://www.tiingo.com/documentation/end-of-day";

/** Offered only to a caller who brings their own Tiingo token, since Tiingo's free data isn't for passing on. */
export const MARKET_TOOL = {
  name: "get_market_context",
  title: "Get market context",
  description:
    "Gives what a company’s share price has done, from end-of-day prices: RSI, position in the Bollinger Bands, distance from the 52-week high, volume against its average, and the moves after the last eight earnings reports. Use it only when the reader asks about the share price, the market’s reaction or a market read. It describes the past. Show what points up and what points down with how confident you are, don’t predict the price, and say it isn’t financial advice.",
  input: z.strictObject({ company: TOOLS.get_earnings_release.input.shape.company }),
} as const;

/** A Tiingo token is 40 letters and digits. Anything else isn't worth sending. */
export const isToken = (token: string | null | undefined): token is string => /^[a-zA-Z0-9]{20,64}$/.test(token ?? "");

async function prices(ticker: string, token: string): Promise<Day[]> {
  const start = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10);
  const response = await fetch(`https://api.tiingo.com/tiingo/daily/${ticker}/prices?startDate=${start}`, {
    headers: { authorization: `Token ${token}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (response?.status === 401 || response?.status === 403)
    throw new ToolError(
      "Tiingo didn’t accept the reader’s token, so there are no prices. They can check it and ask again.",
    );
  if (response?.status === 429)
    throw new ToolError("The reader’s Tiingo account has reached its limit for now, so there are no prices.");
  if (!response?.ok) throw new ToolError("Tiingo didn’t answer, so there are no prices right now.");
  const rows = (await response.json()) as { date: string; adjClose: number; adjHigh: number; adjVolume: number }[];
  return rows.map((row) => ({
    date: row.date.slice(0, 10),
    close: row.adjClose,
    high: row.adjHigh,
    volume: row.adjVolume,
  }));
}

const signed = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;

/** Everything is worked out here, so that the model only has to explain it. */
export function describeMarket({ ticker, name }: Pick<Company, "name" | "ticker">, days: Day[], reports: string[]) {
  const last = days.at(-1);
  if (!last) throw new ToolError(`Tiingo has no prices for ${name}.`);
  const ref = (id: string) => `${ticker}.market.${id}`;
  const line = (id: string, label: string, value: number | null, show: (value: number) => string, meaning: string) =>
    value === null ? [] : [{ ref: ref(id), name: label, value: show(value), meaning }];
  return {
    company: `${name} (${ticker})`,
    source_url: SOURCE,
    prices_through: last.date,
    indicators: [
      { ref: ref("close"), name: "Last close, adjusted for splits and dividends", value: `$${last.close.toFixed(2)}` },
      ...line(
        "rsi",
        "14-day RSI",
        rsi(days),
        (v) => v.toFixed(0),
        "0 to 100. Above 70 is often called overbought, and below 30 oversold.",
      ),
      ...line(
        "band_position",
        "Position in the 20-day Bollinger Bands",
        bandPosition(days),
        (v) => `${v.toFixed(0)}%`,
        "0% is the lower band and 100% the upper.",
      ),
      ...line("from_high", "Distance from the 52-week high", fromYearHigh(days), signed, "Zero is a new high."),
      ...line(
        "volume",
        "Last day’s volume against the 50-day average",
        volumeAgainstAverage(days),
        signed,
        "Heavy volume means more people took part in the move.",
      ),
    ],
    moves_after_reports: reports.flatMap((filed) => {
      const day = moveAfter(days, filed, 1);
      const week = moveAfter(days, filed, 5);
      if (day === null) return [];
      return [
        {
          ref: ref(`report_${filed}`),
          name: `Move after the ${filed} report`,
          next_day: signed(day),
          ...(week === null ? {} : { five_days: signed(week) }),
        },
      ];
    }),
    about: reports.length
      ? "Moves start from the close on the day of the report, which these companies publish after trading ends."
      : "Moves after reports aren’t given for this company, because nobody has checked whether it reports before or after trading.",
  };
}

export async function marketContext(company: Pick<Company, "name" | "ticker">, token: string, reports: string[]) {
  return describeMarket(company, await prices(company.ticker, token), reports);
}
