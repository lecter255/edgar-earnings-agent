/** One trading day, adjusted for splits and dividends. Lists run oldest first. */
export interface Day {
  date: string;
  close: number;
  high: number;
  volume: number;
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const percent = (now: number, before: number) => (now / before - 1) * 100;

/** Relative strength index with Wilder's smoothing: 0 to 100, where high means recent gains outweigh losses. */
export function rsi(days: Day[], length = 14): number | null {
  if (days.length <= length) return null;
  const moves = days.slice(1).map((day, i) => day.close - days[i]!.close);
  let gain = mean(moves.slice(0, length).map((move) => Math.max(0, move)));
  let loss = mean(moves.slice(0, length).map((move) => Math.max(0, -move)));
  for (const move of moves.slice(length)) {
    gain = (gain * (length - 1) + Math.max(0, move)) / length;
    loss = (loss * (length - 1) + Math.max(0, -move)) / length;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

/** Where the last close sits between the Bollinger Bands: 0 is the lower band, 100 the upper. */
export function bandPosition(days: Day[], length = 20, width = 2): number | null {
  if (days.length < length) return null;
  const closes = days.slice(-length).map((day) => day.close);
  const middle = mean(closes);
  const spread = Math.sqrt(mean(closes.map((close) => (close - middle) ** 2))) * width;
  if (spread === 0) return null;
  return ((closes.at(-1)! - (middle - spread)) / (2 * spread)) * 100;
}

/** How far the last close is from the highest price of the past year. Zero or negative. */
export function fromYearHigh(days: Day[]): number | null {
  if (days.length < 250) return null;
  return percent(days.at(-1)!.close, Math.max(...days.slice(-252).map((day) => day.high)));
}

/** The last day's volume against the average of the 50 days before it. */
export function volumeAgainstAverage(days: Day[], length = 50): number | null {
  if (days.length <= length) return null;
  const usual = mean(days.slice(-length - 1, -1).map((day) => day.volume));
  return usual ? percent(days.at(-1)!.volume, usual) : null;
}

/** The move after a report. All the checked companies report after the close, so it starts from that day's close. */
export function moveAfter(days: Day[], filed: string, tradingDays: number): number | null {
  const last = days.findLastIndex((day) => day.date <= filed);
  const after = days[last + tradingDays];
  // The day itself has to be in the data, give or take a weekend.
  if (last < 0 || !after || Date.parse(filed) - Date.parse(days[last]!.date) > 4 * 86_400_000) return null;
  return percent(after.close, days[last]!.close);
}
