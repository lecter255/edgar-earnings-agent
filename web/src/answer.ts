import { linkNumbers, type Piece, type Source } from "../../src/agent/citations.ts";

export type Block =
  | { kind: "headline" | "heading" | "paragraph"; pieces: Piece[] }
  | { kind: "list"; ordered: boolean; items: Piece[][] }
  | { kind: "table"; head: Piece[][]; rows: Piece[][][] };

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

/** Reads the little Markdown the prompt asks for, and turns citation marks into links. The bold sentence that opens a
 * brief becomes its headline. */
export function readAnswer(answer: string, sources: Source[], isBrief: boolean): Block[] {
  // While the answer streams in, its last citation mark or bold mark can be half written.
  const text = answer.replace(/\s*\[(\[[^\]]*\]?)?$/, "").replace(/\*+$/, (marks) => (marks.length === 1 ? "" : marks));
  const link = (line: string) => linkNumbers(line, sources);
  const blocks: Block[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || /^-{3,}$/.test(line)) continue;
    const last = blocks.at(-1);
    const item = line.match(/^(?:[-*•]|(\d+)[.)])\s+(.*)/);
    if (/^#{1,4}\s/.test(line)) {
      blocks.push({ kind: "heading", pieces: link(line.replace(/^#+\s*/, "").replaceAll("**", "")) });
    } else if (line.startsWith("|")) {
      const rows: string[] = [];
      while (lines[i]?.trim().startsWith("|")) rows.push(lines[i++]!);
      i--;
      // A ref can stand anywhere in the row, so every cell may use any ref of the row.
      const marks = (row: string) => (row.match(/\[\[[^\]]+\]\]/g) ?? []).join("");
      const read = (row: string) =>
        cells(row).map((cell) => link(`${cell.replace(/\s*\[\[[^\]]+\]\]/g, "")} ${marks(row)}`).filter((p) => p.text));
      const body = rows.slice(1).filter((row) => !/^[|\s:-]+$/.test(row));
      blocks.push({ kind: "table", head: read(rows[0]!), rows: body.map(read) });
    } else if (item) {
      const pieces = link(item[2]!);
      const ordered = item[1] !== undefined;
      if (last?.kind === "list" && last.ordered === ordered) last.items.push(pieces);
      else blocks.push({ kind: "list", ordered, items: [pieces] });
    } else if (isBrief && !blocks.length && line.startsWith("**")) {
      blocks.push({ kind: "headline", pieces: link(line.replaceAll("**", "")) });
    } else {
      blocks.push({ kind: "paragraph", pieces: link(line) });
    }
  }
  return blocks;
}

/** What a ref such as MSFT.2027Q1.revenue points at. Null for the ones that name a passage in a 10-K or 10-Q. */
export function placeOf(ref: string): { ticker: string; quarter: number } | null {
  const match = ref.match(/^([A-Z0-9-]+)\.(\d{4})Q(\d)\.(?!10-)/);
  return match && { ticker: match[1]!, quarter: Number(match[2]) * 4 + Number(match[3]) - 1 };
}
