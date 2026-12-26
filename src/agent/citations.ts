/** Checks an answer against the tool results it was written from, without a model. Every dollar amount and
 * percentage has to sit next to a citation, and match a number in what that citation points to. */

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
const DOLLARS = new RegExp(`\\$(${AMOUNT})${SUFFIX}(?:\\s*(?:-|–|—|to|and)\\s*\\$?(${AMOUNT})${SUFFIX})?`, "gi");
// "71% to 72%", "71 to 72%" and "71-72%", but not the year in "2026 and 72%".
const PERCENTS = new RegExp(
  `((?!20\\d\\d\\b)${AMOUNT}|20\\d\\d(?=\\s?%))(?:(?:\\s?%\\s*(?:-|–|—|to|and)|\\s*(?:-|–|—|to))\\s*[-+−]?(${AMOUNT}))?\\s?(%|percent\\b|(?:percentage )?points?\\b)`,
  "gi",
);

function quantity(text: string, amount: string, scale: number, unit: Quantity["unit"]): Quantity {
  const decimals = amount.split(".")[1]?.length ?? 0;
  return { text, value: Number(amount.replaceAll(",", "")) * scale, tolerance: 0.5 * 10 ** -decimals * scale, unit };
}

/** The amounts and percentages in a passage. Signs are left out, since prose says "fell 27%". */
export function quantitiesIn(passage: string): Quantity[] {
  const found: Quantity[] = [];
  const withoutDollars = passage.replace(
    DOLLARS,
    (text, first: string, firstScale?: string, second?: string, secondScale?: string) => {
      const scaleOf = (name?: string) => (name ? SCALE[name.toLowerCase()]! : undefined);
      const shared = scaleOf(secondScale);
      const isRange = second !== undefined && (shared !== undefined || !firstScale);
      found.push(quantity(text, first, scaleOf(firstScale) ?? (isRange ? shared : undefined) ?? 1, "$"));
      if (second !== undefined && isRange) found.push(quantity(text, second, shared ?? 1, "$"));
      // "$5 billion and 12%": the second number belongs to something else, so leave it to be read again.
      return second !== undefined && !isRange ? ` ${second}${secondScale ?? ""}` : " ";
    },
  );
  for (const [text, first, second, unit] of withoutDollars.matchAll(PERCENTS)) {
    const kind = unit!.toLowerCase().includes("point") ? "points" : "%";
    found.push(quantity(text, first!, 1, kind));
    if (second) found.push(quantity(text, second, 1, kind));
  }
  return found;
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
  return [
    { ref: result.ref, name: String(result.name ?? result.section ?? result.period ?? "Guidance"), url: here, text },
    ...nested,
  ];
}

/** Splits an answer into pieces small enough that a citation clearly belongs to the numbers beside it. */
const passages = (answer: string) =>
  answer
    .split(/\n+/)
    .flatMap((line) =>
      line.trim().startsWith("|") ? [line] : line.split(/(?<=[.!?;](?:\s?\[\[[^\]]+\]\])*)\s+(?=[A-Z“"*$])/),
    );

export function checkCitations(answer: string, sources: Source[]): CitationCheck {
  const check: CitationCheck = { numbers: 0, matched: 0, problems: [], unknownRefs: [], refs: [] };
  for (const passage of passages(answer)) {
    const refs = [...passage.matchAll(REF)].flatMap((match) => match[1]!.split(/[,;]\s*/)).map((ref) => ref.trim());
    // One ref can come back from two tools, such as a release and a series, with different details.
    const cited = refs.flatMap((ref) => sources.filter((source) => source.ref === ref));
    for (const ref of refs) {
      if (!cited.some((source) => source.ref === ref)) check.unknownRefs.push(ref);
      else if (!check.refs.includes(ref)) check.refs.push(ref);
    }
    const known = cited.flatMap((source) => quantitiesIn(source.text));
    for (const claim of quantitiesIn(passage.replace(REF, " "))) {
      check.numbers++;
      const matches = known.some(
        (k) => k.unit === claim.unit && Math.abs(k.value - claim.value) <= claim.tolerance * 1.001 + k.tolerance,
      );
      if (matches) check.matched++;
      else
        check.problems.push({
          number: claim.text.trim(),
          problem: refs.length ? "doesn't match its source" : "no citation",
        });
    }
  }
  return check;
}
