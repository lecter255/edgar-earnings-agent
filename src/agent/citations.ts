/** Checks an answer against the tool results it was written from, without a model. Every amount and percentage has to
 * sit next to a citation, and match a number in what that citation points to. For a figure with a value, a year-ago
 * value and a change, the sentence also can't call a rise a fall, a loss a profit, or last year's value this year's.
 * The check can't tell whether the sentence names the right figure or draws the right conclusion. The page uses the same
 * code to turn numbers into links. */

export interface Source {
  ref: string;
  name: string;
  url: string | null;
  /** All the printed text behind the ref: the value, the year-ago value, the change, or a passage. */
  text: string;
  /** For a figure, its parts as printed in the tool result. */
  figure?: { value: string; before?: string; change?: string };
}

export type Problem = "no citation" | "doesn't match its source" | "wrong direction" | "wrong sign" | "year-ago figure";

export interface CitationCheck {
  numbers: number;
  matched: number;
  problems: { number: string; problem: Problem }[];
  unknownRefs: string[];
  refs: string[];
}

interface Quantity {
  text: string;
  /** Where the text starts in the passage. */
  at: number;
  value: number;
  /** Half of the last printed digit, so $33.2 billion matches $33.165 billion. */
  tolerance: number;
  /** A bare "50 billion" has no unit, and can match dollars. */
  unit: "$" | "%" | "points" | "none";
}

const REF = /\[\[([^[\]]+)\]\]/g;
const SCALE: Record<string, number> = {
  trillion: 1e12,
  billion: 1e9,
  million: 1e6,
  thousand: 1e3,
  t: 1e12,
  b: 1e9,
  bn: 1e9,
  m: 1e6,
  mn: 1e6,
  k: 1e3,
};
const AMOUNT = "\\d[\\d,]*(?:\\.\\d+)?";
const SUFFIX = "(?:\\s?(trillion|billion|million|thousand|bn|mn|[tbmk])\\b)?";
// A range such as $135-145 billion shares one unit between both ends.
// Filings print a loss as $(703) million.
const DOLLARS = new RegExp(
  `\\$\\(?(${AMOUNT})\\)?${SUFFIX}(?:\\s*(?:-|–|—|to|and)\\s*\\$?(${AMOUNT})${SUFFIX})?`,
  "gi",
);
// "71% to 72%", "71 to 72%" and "71-72%", but not the year in "2026 and 72%", or the quarter in "Q2 to 58%".
const PERCENTS = new RegExp(
  `(?<![\\w.,])((?!20\\d\\d\\b)${AMOUNT}|20\\d\\d(?=\\s?%))(?:(?:\\s?%\\s*(?:-|–|—|to|and)|\\s*(?:-|–|—|to))\\s*[-+−]?(${AMOUNT}))?\\s?(%|percent\\b|(?:percentage )?points?\\b)`,
  "gi",
);

// "400 basis points" is the same as 4 points.
const BASIS_POINTS = new RegExp(`(?<![$\\d.,])(${AMOUNT})\\s(?:basis points?|bps)\\b`, "gi");
const BARE = new RegExp(`(?<![$\\d.,])(${AMOUNT})\\s(trillion|billion|million)\\b`, "gi");

const quantity = (text: string, at: number, amount: string, scale: number, unit: Quantity["unit"]): Quantity => ({
  text,
  at,
  value: Number(amount.replaceAll(",", "")) * scale,
  tolerance: 0.5 * 10 ** -(amount.split(".")[1]?.length ?? 0) * scale,
  unit,
});

const scaleOf = (name?: string) => (name ? SCALE[name.toLowerCase()] : undefined);

/** The amounts and percentages in a passage. Signs are left out, since prose says "fell 27%". */
export function quantitiesIn(passage: string): Quantity[] {
  const found: Quantity[] = [];
  let rest = passage;
  for (const match of passage.matchAll(DOLLARS)) {
    const [whole, first, firstScale, second, secondScale] = match;
    // "$5 billion and 12%": the second number belongs to something else.
    const isRange = second !== undefined && (secondScale !== undefined || firstScale === undefined);
    const own =
      second === undefined || isRange ? whole : whole.slice(0, whole.indexOf(firstScale!) + firstScale!.length);
    const shared = scaleOf(secondScale);
    found.push(quantity(own, match.index, first!, scaleOf(firstScale) ?? (isRange ? shared : undefined) ?? 1, "$"));
    if (isRange) found.push(quantity(own, match.index, second, shared ?? 1, "$"));
    // Blank out what was read but keep its length, so that positions still line up.
    rest = rest.slice(0, match.index) + " ".repeat(own.length) + rest.slice(match.index + own.length);
  }
  for (const match of rest.matchAll(PERCENTS)) {
    const [text, first, second, unit] = match;
    const kind = unit!.toLowerCase().includes("point") ? "points" : "%";
    found.push(quantity(text, match.index, first!, 1, kind));
    if (second) found.push(quantity(text, match.index, second, 1, kind));
  }
  for (const match of rest.matchAll(BASIS_POINTS))
    found.push(quantity(match[0], match.index, match[1]!, 0.01, "points"));
  for (const match of rest.matchAll(BARE))
    found.push(quantity(match[0], match.index, match[1]!, scaleOf(match[2])!, "none"));
  return found.sort((a, b) => a.at - b.at);
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Finds everything in a tool result that can be cited. */
export function sourcesIn(result: unknown, url: string | null = null): Source[] {
  if (Array.isArray(result)) return result.flatMap((item) => sourcesIn(item, url));
  if (!isObject(result)) return [];
  const here = typeof result.source_url === "string" ? result.source_url : url;
  const nested = Object.values(result).flatMap((value) => sourcesIn(value, here));
  if (typeof result.ref !== "string") return nested;
  const text = Object.entries(result)
    .filter(([key, value]) => key !== "ref" && key !== "source_url" && typeof value === "string")
    .map(([, value]) => value)
    .join(" · ");
  const name = String(result.name ?? result.section ?? result.period ?? "Guidance");
  const { value, year_ago, last_fiscal_year_end, change } = result as Record<string, string | undefined>;
  const before = year_ago ?? last_fiscal_year_end;
  const figure = value && { value, ...(before ? { before } : {}), ...(change ? { change } : {}) };
  return [{ ref: result.ref, name, url: here, text, ...(figure ? { figure } : {}) }, ...nested];
}

/** Splits a line into pieces small enough that a citation clearly belongs to the numbers beside it. The pieces
 * join back into the line. */
const passagesIn = (line: string) =>
  line.trim().startsWith("|") ? [line] : line.split(/(?<=[.!?;](?:\s?\[\[[^\]]+\]\])*\s+)(?=[A-Z“"*$])/);

const refsIn = (passage: string) =>
  [...passage.matchAll(REF)].flatMap((match) => match[1]!.split(/[,;]\s*/)).map((ref) => ref.trim());

const TABLE_SCALE = /\bin (billions|millions|thousands)\b/i;
const AMOUNT_CELL = /^\$?\s?\(?(\d[\d,]*(?:\.\d+)?)\)?$/;

/** Amounts in the tables of a 10-K or 10-Q passage, where "8,664" under "in millions" is $8.7 billion. */
function tableAmounts(text: string): Quantity[] {
  let scale = scaleOf(text.match(TABLE_SCALE)?.[1]?.slice(0, -1)) ?? 1;
  return text.split("\n").flatMap((line) => {
    scale = scaleOf(line.match(TABLE_SCALE)?.[1]?.slice(0, -1)) ?? scale;
    if (scale === 1 || !line.includes(" | ")) return [];
    return line.split(" | ").flatMap((cell) => {
      const amount = cell.trim().match(AMOUNT_CELL)?.[1];
      // A column headed 2026 is a year.
      return amount && !/^20\d\d$/.test(amount) ? [quantity(cell, 0, amount, scale, "$")] : [];
    });
  });
}

const PERCENT_CELL = /^\(?(\d[\d.]*)\)?\s?%$/;
const BARE_CELL = /^\(?(\d{1,3}(?:\.\d+)?)\)?$/;

/** Percentages in such a table. Filings often print the sign only in a column's first row. */
function tablePercents(text: string): Quantity[] {
  const columns = new Set<number>();
  return text.split("\n").flatMap((line) => {
    if (!line.includes(" | ")) {
      columns.clear();
      return [];
    }
    return line.split(" | ").flatMap((cell, column) => {
      const signed = cell.trim().match(PERCENT_CELL)?.[1];
      if (signed) columns.add(column);
      const bare = signed ?? (columns.has(column) && cell.trim().match(BARE_CELL)?.[1]);
      // "Price added 7 points" is how a sentence says that a column of growth has 7% under "Price".
      return bare ? [quantity(cell, 0, bare, 1, "%"), quantity(cell, 0, bare, 1, "points")] : [];
    });
  });
}

/** Some filings say once, at the top, that amounts are in millions, and then write "$289" in their sentences. */
const FILING_SCALE = /\((?:dollars?|amounts|dollar amounts)\s+in (billions|millions|thousands)\b/i;
const HAS_SCALE = /\b(?:trillion|billion|million|thousand|bn|mn)\b|\d\s?[tbmk]\b/i;

function sentenceAmounts(text: string): Quantity[] {
  const scale = scaleOf(text.match(FILING_SCALE)?.[1]?.slice(0, -1));
  if (!scale) return [];
  return quantitiesIn(text)
    .filter((own) => own.unit === "$" && own.tolerance === 0.5 && !HAS_SCALE.test(own.text))
    .map((own) => ({ ...own, value: own.value * scale, tolerance: own.tolerance * scale }));
}

/** A long section comes in parts, and only the first may say what its amounts are in. Tells the others too. */
export function shareScale(sources: Source[]): Source[] {
  const said = new Map<string, string>();
  for (const { url, text } of sources) {
    const scale = text.match(FILING_SCALE)?.[1];
    if (url && scale) said.set(url, scale.toLowerCase());
  }
  return sources.map((source) => {
    const scale = source.url && !source.figure && said.get(source.url);
    return scale && !FILING_SCALE.test(source.text)
      ? { ...source, text: `(amounts in ${scale})\n${source.text}` }
      : source;
  });
}

const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const SPELLED = new RegExp(`\\b(${DIGITS.join("|")})(?=\\s+basis points?\\b)`, "gi");
const withDigits = (text: string) => text.replace(SPELLED, (word) => String(DIGITS.indexOf(word.toLowerCase())));

const known = new WeakMap<Source, Quantity[]>();

/** A filing section holds hundreds of numbers, so each source is read once. */
function numbersOf(source: Source): Quantity[] {
  let numbers = known.get(source);
  if (!numbers) {
    const text = withDigits(source.text);
    numbers = [...quantitiesIn(text), ...sentenceAmounts(text), ...tableAmounts(text), ...tablePercents(text)];
    known.set(source, numbers);
  }
  return numbers;
}

const sameUnit = (a: Quantity, b: Quantity) =>
  a.unit === b.unit || (a.unit === "none" && b.unit === "$") || (a.unit === "$" && b.unit === "none");

/** Whether one of the numbers, rounded the way the claim is, gives the claim. */
const fits = (claim: Quantity, numbers: Quantity[]) =>
  numbers.some((number) => sameUnit(number, claim) && Math.abs(number.value - claim.value) <= claim.tolerance * 1.001);

const agrees = (claim: Quantity, source: Source) => fits(claim, numbersOf(source));

const UP = "rose|rise|risen|rising|grew|grow|grown|growth|up|increased?|climbed|jumped|gained|surged|soared|expanded";
const DOWN =
  "fell|fall|fallen|falling|down|declined?|dropped|drop|decreased?|shrank|slid|slipped|eased|dipped|sank|tumbled|plunged|collapsed";
const DIRECTION = new RegExp(`\\b(?:(${UP})|(${DOWN}))\\b`, "gi");
const LOSS = /negative|loss|lost|deficit|shortfall|burn|minus|outflow/i;
const COMPARISON =
  /\b(from|ago|earlier|versus|vs|against|compared|than|last|before|prior|previous|previously|year-end|end of|start of)\b/i;

/** Which way a sentence says a number went: its own sign, or the closest word before it, or one right after. */
function directionOf(claim: Quantity, passage: string, from: number): "up" | "down" | null {
  const before = passage.slice(from, claim.at);
  const sign = before.match(/(?:^|[\s|(*])([-+−])$/)?.[1];
  if (sign) return sign === "+" ? "up" : "down";
  // "Growth fell to 40%" gives a level, not a change.
  if (/\b(to|at|from)\s+[*]*$/i.test(before)) return null;
  const end = claim.at + claim.text.length;
  const word =
    [...before.slice(-60).matchAll(DIRECTION)].at(-1) ?? [...passage.slice(end, end + 20).matchAll(DIRECTION)][0];
  if (!word) return null;
  return word[1] ? "up" : "down";
}

/** What's wrong with using this number from this source in this sentence, if anything. */
function misuse(claim: Quantity, { figure }: Source, passage: string, from: number): Problem | null {
  if (!figure) return null;
  if (fits(claim, quantitiesIn(figure.value))) {
    const negative = /^[-−]/.test(figure.value);
    const signed = /[-−(]\s?$/.test(passage.slice(0, claim.at));
    return negative && !signed && !LOSS.test(passage) ? "wrong sign" : null;
  }
  if (figure.change && fits(claim, quantitiesIn(figure.change))) {
    const said = directionOf(claim, passage, from);
    return said && said !== (figure.change.startsWith("-") ? "down" : "up") ? "wrong direction" : null;
  }
  const isRow = passage.trim().startsWith("|");
  if (figure.before && fits(claim, quantitiesIn(figure.before)) && !isRow && !COMPARISON.test(passage))
    return "year-ago figure";
  return null;
}

/** Numbers from the reader's own question, such as an amount they want to invest, need no citation. Neither does a
 * number the same line has just cited, when it's only pointed back to, as in "more than $21.4 billion". */
export function checkCitations(answer: string, sources: Source[], question = ""): CitationCheck {
  const asked = quantitiesIn(question);
  const check: CitationCheck = { numbers: 0, matched: 0, problems: [], unknownRefs: [], refs: [] };
  const passages = answer.split("\n").flatMap((line) => {
    const matched: Quantity[] = [];
    return passagesIn(line).map((passage) => ({ passage, matched }));
  });
  for (const { passage, matched } of passages) {
    const refs = refsIn(passage);
    // One ref can come back from two tools, such as a release and a series, with different details.
    const cited = sources.filter((source) => refs.includes(source.ref));
    for (const ref of refs) {
      if (!cited.some((source) => source.ref === ref)) check.unknownRefs.push(ref);
      else if (!check.refs.includes(ref)) check.refs.push(ref);
    }
    const text = passage.replace(REF, " ");
    const same = (claim: Quantity) => (own: Quantity) => own.unit === claim.unit && own.value === claim.value;
    let from = 0;
    for (const claim of quantitiesIn(text)) {
      const start = from;
      from = claim.at + claim.text.length;
      const lead = text.slice(0, claim.at);
      if (asked.some(same(claim)) && (!refs.length || /\byour\s+$/i.test(lead))) continue;
      if (matched.some(same(claim)) && /\b(than|from|above|below|that|the)\s+[*]*$/i.test(lead)) continue;
      check.numbers++;
      const fitting = cited.filter((source) => agrees(claim, source));
      const problems = fitting.map((source) => misuse(claim, source, text, start));
      if (problems.includes(null)) {
        check.matched++;
        matched.push(claim);
      } else {
        const problem = problems[0] ?? (refs.length ? "doesn't match its source" : "no citation");
        check.problems.push({ number: claim.text.trim(), problem });
      }
    }
  }
  return check;
}

/** A piece of an answer: plain text, or text that leads to its source. */
export interface Piece {
  text: string;
  source?: Source;
}

/** Turns a line's citation marks into links on the numbers they support. A ref that supports words, such as a
 * reason given in a 10-Q, becomes a link of its own with no text. */
export function linkNumbers(line: string, sources: Source[]): Piece[] {
  return passagesIn(line).flatMap((passage) => {
    const refs = refsIn(passage);
    const cited = refs.flatMap((ref) => sources.filter((source) => source.ref === ref));
    const text = passage.replace(/\s*\[\[[^[\]]+\]\]/g, "");
    const pieces: Piece[] = [];
    const used = new Set<string>();
    let from = 0;
    for (const claim of quantitiesIn(text)) {
      const source = claim.at < from ? undefined : cited.find((candidate) => agrees(claim, candidate));
      if (!source) continue;
      // The sign in "+24.5%" belongs to the link, or a line could break after it.
      const start = claim.at - (text.slice(from, claim.at).match(/(?<![\w)])[-+−]$/)?.[0].length ?? 0);
      const end = claim.at + claim.text.length;
      pieces.push({ text: text.slice(from, start) }, { text: text.slice(start, end), source });
      from = end;
      used.add(source.ref);
    }
    const rest = text.slice(from);
    pieces.push({ text: rest.trimEnd() });
    for (const source of cited) {
      if (used.has(source.ref)) continue;
      used.add(source.ref);
      pieces.push({ text: "", source });
    }
    pieces.push({ text: rest.slice(rest.trimEnd().length) });
    return pieces.filter((piece) => piece.text || piece.source);
  });
}
