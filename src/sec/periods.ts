/** A reporting period in the company's own fiscal calendar. `months` is 0 for a balance-sheet date. */
export interface Period {
  fiscalYear: number;
  fiscalQuarter: 1 | 2 | 3 | 4;
  months: 0 | 3 | 6 | 9 | 12;
  /** ISO date the period ends. Null when the source only names the quarter, such as "Q2 FY27". */
  end: string | null;
}

const MONTHS = "january february march april may june july august september october november december".split(" ");
const DURATION: Record<string, 3 | 6 | 9 | 12> = { three: 3, six: 6, nine: 9, twelve: 12 };

/** Month index counted from year 0, moving a date in the first ten days of a month back to the month before.
 * 52/53-week calendars end near a month end, not on it: AMD's Q4 can end December 27, NVIDIA's January 25. */
function periodMonth(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  return year * 12 + (month - 1) - (day <= 10 ? 1 : 0);
}

/** Places a period end in a fiscal calendar whose year ends in `fiscalYearEndMonth` (1 to 12). */
export function toPeriod(end: string, months: Period["months"], fiscalYearEndMonth: number): Period {
  const month = periodMonth(end);
  const monthsPastYearEnd = (((month - (fiscalYearEndMonth - 1)) % 12) + 12) % 12;
  const fiscalQuarter = (monthsPastYearEnd === 0 ? 4 : Math.ceil(monthsPastYearEnd / 3)) as Period["fiscalQuarter"];
  const calendarYear = Math.floor(month / 12);
  const fiscalYear =
    monthsPastYearEnd === 0 || (month % 12) + 1 <= fiscalYearEndMonth ? calendarYear : calendarYear + 1;
  return { fiscalYear, fiscalQuarter, months, end };
}

export const quarterIndex = (p: Pick<Period, "fiscalYear" | "fiscalQuarter">) => p.fiscalYear * 4 + p.fiscalQuarter - 1;

export const samePeriod = (a: Period, b: Period) => quarterIndex(a) === quarterIndex(b) && a.months === b.months;

export function periodLabel(p: Period): string {
  if (p.months === 12) return `FY${p.fiscalYear}`;
  const quarter = `Q${p.fiscalQuarter} FY${p.fiscalYear}`;
  if (p.months === 3) return quarter;
  return p.months === 0 ? `end of ${quarter}` : `first ${p.months} months of FY${p.fiscalYear}`;
}

/** Reads a period out of a table's column heading, such as "Three Months Ended September 30, 2026" or "Q3 FY27". */
export function readPeriod(heading: string, fiscalYearEndMonth: number): Period | null {
  const text = heading.toLowerCase().replace(/\s+/g, " ");
  if (/change|y\/y|q\/q|growth|constant currency|impact|effect|outlook|ttm|less /.test(text)) return null;

  const named = text.match(/\bq([1-4])\s*(?:fy|'|’)?\s*((?:20)?\d\d)\b/);
  if (named) {
    const year = Number(named[2]);
    return {
      fiscalYear: year < 100 ? 2000 + year : year,
      fiscalQuarter: Number(named[1]) as Period["fiscalQuarter"],
      months: 3,
      end: null,
    };
  }

  const date = text.match(new RegExp(`(${MONTHS.join("|")}) (\\d{1,2}),? ?`));
  const year = text.match(/\b(20\d\d)\b(?!.*\b20\d\d\b)/);
  if (!date || !year) return null;
  const month = MONTHS.indexOf(date[1]!) + 1;
  const end = `${year[1]}-${String(month).padStart(2, "0")}-${date[2]!.padStart(2, "0")}`;

  const duration = text.match(/\b(three|six|nine|twelve) months/);
  let months: Period["months"] = 0;
  if (duration) months = DURATION[duration[1]!]!;
  else if (/quarter ended/.test(text)) months = 3;
  else if (/year ended/.test(text)) months = 12;
  const period = toPeriod(end, months, fiscalYearEndMonth);
  if (/year to date/.test(text)) period.months = (period.fiscalQuarter * 3) as Period["months"];
  // Twelve months that end mid-year are a trailing total, not a fiscal year.
  if (period.months === 12 && period.fiscalQuarter !== 4) return null;
  return period;
}
