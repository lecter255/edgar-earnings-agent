import { Parser } from "htmlparser2";

export interface Cell {
  text: string;
  /** First grid column the cell covers, and the column after its last. */
  from: number;
  to: number;
}

export interface TextBlock {
  kind: "text";
  text: string;
}

export interface TableBlock {
  kind: "table";
  rows: Cell[][];
}

export type Block = TextBlock | TableBlock;

const BREAKS = new Set(["p", "div", "br", "li", "h1", "h2", "h3", "h4", "h5", "h6", "hr"]);
const clean = (text: string) => text.replace(/[\s\u200b]+/g, " ").trim();

/** Splits a filing into paragraphs and tables, in order. Tables keep their grid positions, because EDGAR
 * documents line numbers up with their headings only through column spans. */
export function readBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let paragraph = "";
  let hidden = 0;
  const open: {
    rows: Cell[][];
    row: Cell[] | null;
    column: number;
    held: number[];
    cell: string | null;
    span: number;
    rowSpan: number;
  }[] = [];

  const endParagraph = () => {
    const text = clean(paragraph);
    if (text && text !== "•") blocks.push({ kind: "text", text });
    paragraph = "";
  };

  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === "ix:header" || name === "script" || name === "style" || name === "head") hidden++;
      if (hidden) return;
      const table = open.at(-1);
      if (name === "table") {
        if (!table) endParagraph();
        open.push({ rows: [], row: null, column: 0, held: [], cell: null, span: 1, rowSpan: 1 });
      } else if (name === "tr" && table) {
        table.row = [];
        table.column = 0;
      } else if ((name === "td" || name === "th") && table?.row) {
        while ((table.held[table.column] ?? 0) > 0) table.held[table.column++]!--;
        table.cell = "";
        table.span = Math.max(1, Number.parseInt(attributes.colspan ?? "1", 10) || 1);
        table.rowSpan = Math.max(1, Number.parseInt(attributes.rowspan ?? "1", 10) || 1);
      } else if (BREAKS.has(name)) {
        if (table) {
          if (table.cell !== null) table.cell += " ";
        } else endParagraph();
      }
    },
    ontext(text) {
      if (hidden) return;
      const table = open.at(-1);
      if (!table) paragraph += text;
      else if (table.cell !== null) table.cell += text;
    },
    onclosetag(name) {
      if (name === "ix:header" || name === "script" || name === "style" || name === "head") {
        hidden--;
        return;
      }
      if (hidden) return;
      const table = open.at(-1);
      if (!table) {
        if (BREAKS.has(name)) endParagraph();
        return;
      }
      if ((name === "td" || name === "th") && table.cell !== null && table.row) {
        const text = clean(table.cell);
        if (text) table.row.push({ text, from: table.column, to: table.column + table.span });
        if (table.rowSpan > 1) {
          for (let c = table.column; c < table.column + table.span; c++) table.held[c] = table.rowSpan - 1;
        }
        table.column += table.span;
        table.cell = null;
      } else if (name === "tr" && table.row) {
        if (table.row.length) table.rows.push(table.row);
        table.row = null;
      } else if (name === "table") {
        open.pop();
        if (table.rows.length === 0) return;
        const parent = open.at(-1);
        if (parent)
          parent.cell = `${parent.cell ?? ""} ${table.rows
            .flat()
            .map((c) => c.text)
            .join(" ")}`;
        else blocks.push({ kind: "table", rows: table.rows });
      }
    },
  });
  parser.write(html);
  parser.end();
  endParagraph();
  return blocks;
}
