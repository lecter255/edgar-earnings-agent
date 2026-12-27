/** A reporting period in the company's own fiscal calendar. `months` is 0 for a balance-sheet date. */
export interface Period {
  fiscalYear: number;
  fiscalQuarter: 1 | 2 | 3 | 4;
  months: 0 | 3 | 6 | 9 | 12;
  /** ISO date the period ends. Null when the source only names the quarter, such as "Q2 FY27". */
  end: string | null;
}

const MONTHS = "january february march april may june july august september october november december".split(" ");
const NUMBERS: Record<string, number> = {
  three: 3,
  six: 6,
  nine: 9,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  sixteen: 16,
  "twenty-four": 24,
  "twenty-six": 26,
  "twenty-seven": 27,
  "thirty-six": 36,
  "thirty-nine": 39,
  forty: 40,
  "fifty-two": 52,
  "fifty-three": 53,
};

/** How many months a heading says it covers. Retailers count in weeks: 12 to 17 make a quarter. */
function monthsIn(text: string): Period["months"] | null {
  const span = text.match(/\b(\d{1,2}|[a-z]+(?:-[a-z]+)?)[ -](months?|weeks?)\b/);
  const count = span && (NUMBERS[span[1]!] ?? Number(span[1]));
  if (span && count) {
    const months = span[2]!.startsWith("month") ? count : [17, 28, 40, 53].findIndex((most) => count <= most) * 3 + 3;
    if (months === 3 || months === 6 || months === 9 || months === 12) return months;
  }
  const quarters = text.match(/\b(two|three|four) quarters\b/);
  if (quarters) return { two: 6, three: 9, four: 12 }[quarters[1]!] as Period["months"];
  if (/quarters? ended|\b(first|second|third|fourth|1st|2nd|3rd|4th)[ -](quarter|qtr)/.test(text)) return 3;
  return /years? ended/.test(text) ? 12 : null;
}

/** Month index counted from year 0, moving a date in the first ten days of a month back to the month before.
 * 52/53-week calendars end near a month end, not on it: AMD's Q4 can end December 27, NVIDIA's January 25. */
function periodMonth(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  return year * 12 + (month - 1) - (day <= 10 ? 1 : 0);
}

/** Places a period end in a fiscal calendar whose year ends in `fiscalYearEndMonth`, 1 to 12. Add 12 for a company
 * that names a year after the one it starts in: Home Depot's fiscal 2026 ends in January 2027, so its month is 13. */
export function toPeriod(end: string, months: Period["months"], fiscalYearEndMonth: number): Period {
  const month = periodMonth(end);
  const monthsPastYearEnd = (((month - (fiscalYearEndMonth - 1)) % 12) + 12) % 12;
  // Quarters of 12 or 16 weeks end up to a month off the third month, so take the nearest.
  const fiscalQuarter = (
    monthsPastYearEnd === 0 ? 4 : Math.max(1, Math.round(monthsPastYearEnd / 3))
  ) as Period["fiscalQuarter"];
  const calendarYear = Math.floor(month / 12);
  const endMonth = ((fiscalYearEndMonth - 1) % 12) + 1;
  const endsIn = monthsPastYearEnd === 0 || (month % 12) + 1 <= endMonth ? calendarYear : calendarYear + 1;
  const fiscalYear = fiscalYearEndMonth > 12 ? endsIn - 1 : endsIn;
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

/** "Third Quarter 2026" and "First Nine Months 2026", in the company's own calendar. */
function readWords(text: string): Period | null {
  const quarter = text.match(
    /\b(first|second|third|fourth|1st|2nd|3rd|4th)[ -](?:quarter|qtr\.?),?(?: of)?(?: fiscal)?(?: year)? (20\d\d)\b/,
  );
  const toDate = text.match(/\b(?:first )?(six|nine)[ -]months?(?: period)?,?(?: of)? (20\d\d)\b/);
  if (!quarter && !toDate) return null;
  const count = quarter
    ? (["first", "second", "third", "fourth", "1st", "2nd", "3rd", "4th"].indexOf(quarter[1]!) % 4) + 1
    : NUMBERS[toDate![1]!]! / 3;
  return {
    fiscalYear: Number((quarter ?? toDate)![2]),
    fiscalQuarter: count as Period["fiscalQuarter"],
    months: quarter ? 3 : ((count * 3) as Period["months"]),
    end: null,
  };
}

/** Reads a period out of a table's column heading, such as "Three Months Ended September 30, 2026" or "Q3 FY27". */
export function readPeriod(heading: string, fiscalYearEndMonth: number): Period | null {
  const text = heading
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\b(jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b\.?/g, (short) => {
      return MONTHS.find((month) => month.startsWith(short.slice(0, 3))) ?? short;
    })
    .replace(/\b(1[0-2]|0?[1-9])\/([0-3]?\d)\/(?:20)?(\d\d)\b/g, (_, month, day, year) => {
      return `${MONTHS[Number(month) - 1]} ${day}, 20${year}`;
    });
  if (/change|y\/y|q\/q|growth|constant currency|impact|effect|outlook|ttm|less /.test(text)) return null;

  const named =
    text.match(/\bq([1-4])\s*(?:fy|'|’)?\s*((?:20)?\d\d)\b/) ??
    text.match(/\b([1-4])q\s*(?:fy|'|’)?\s*((?:20)?\d\d)\b/);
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
  if (!year) return null;
  if (!date) return readWords(text);
  const month = MONTHS.indexOf(date[1]!) + 1;
  const end = `${year[1]}-${String(month).padStart(2, "0")}-${date[2]!.padStart(2, "0")}`;

  const period = toPeriod(end, monthsIn(text) ?? 0, fiscalYearEndMonth);
  if (/year to date/.test(text)) period.months = (period.fiscalQuarter * 3) as Period["months"];
  // Twelve months that end mid-year are a trailing total, not a fiscal year.
  if (period.months === 12 && period.fiscalQuarter !== 4) return null;
  return period;
}
