/** Checks an answer against the tool results it was written from, without a model. Every dollar amount and
 * percentage has to sit next to a citation, and match a number in what that citation points to. The page uses the
 * same code to turn those numbers into links. */

export interface Source {
  ref: string;
  name: string;
  url: string | null;
  /** All the printed text behind the ref: the value, the year-ago value, the change, or a passage. */
  text: string;
}

export interface CitationCheck {
  numbers: number;
  matched: number;
  problems: { number: string; problem: "no citation" | "doesn't match its source" }[];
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
  unit: "$" | "%" | "points";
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
// "71% to 72%", "71 to 72%" and "71-72%", but not the year in "2026 and 72%".
const PERCENTS = new RegExp(
  `(?<![\\d.,])((?!20\\d\\d\\b)${AMOUNT}|20\\d\\d(?=\\s?%))(?:(?:\\s?%\\s*(?:-|–|—|to|and)|\\s*(?:-|–|—|to))\\s*[-+−]?(${AMOUNT}))?\\s?(%|percent\\b|(?:percentage )?points?\\b)`,
  "gi",
);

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
  return [{ ref: result.ref, name, url: here, text }, ...nested];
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
      return amount ? [quantity(cell, 0, amount, scale, "$")] : [];
    });
  });
}

const known = new WeakMap<Source, Quantity[]>();

/** A filing section holds hundreds of numbers, so each source is read once. */
function numbersOf(source: Source): Quantity[] {
  let numbers = known.get(source);
  if (!numbers) {
    numbers = [...quantitiesIn(source.text), ...tableAmounts(source.text)];
    known.set(source, numbers);
  }
  return numbers;
}

/** Whether the source's number, rounded the way the claim is, gives the claim. */
const agrees = (claim: Quantity, source: Source) =>
  numbersOf(source).some(
    (number) => number.unit === claim.unit && Math.abs(number.value - claim.value) <= claim.tolerance * 1.001,
  );

/** Numbers from the reader's own question, such as an amount they want to invest, need no citation. Neither does a
 * number that the same line has already given with one. */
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
    for (const claim of quantitiesIn(passage.replace(REF, " "))) {
      if ([...asked, ...matched].some((own) => own.unit === claim.unit && own.value === claim.value)) continue;
      check.numbers++;
      if (cited.some((source) => agrees(claim, source))) {
        check.matched++;
        matched.push(claim);
      } else
        check.problems.push({
          number: claim.text.trim(),
          problem: refs.length ? "doesn't match its source" : "no citation",
        });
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
