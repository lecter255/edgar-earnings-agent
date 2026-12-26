import type { Block } from "./html.ts";

export const SECTIONS = {
  business: { name: "Business", title: /^business/i },
  risk_factors: { name: "Risk Factors", title: /^risk factors/i },
  mdna: { name: "Management’s Discussion and Analysis", title: /^management.s discussion/i },
  market_risk: { name: "Market Risk Disclosures", title: /^quantitative and qualitative/i },
  legal_proceedings: { name: "Legal Proceedings", title: /^legal proceedings/i },
  financial_statements: {
    name: "Financial Statements and Notes",
    title: /^(condensed )?(consolidated )?financial statements/i,
  },
} as const;

export type SectionId = keyof typeof SECTIONS;

export interface SectionPart {
  /** Subheadings in this part, so a reader can pick the part they need. */
  headings: string[];
  text: string;
}

/** About 3,000 tokens, small enough that reading a few parts stays cheap. */
const PART_LENGTH = 12_000;

const ITEM = /^item\s*\d+[a-c]?\s*[.:—-]?\s*(?=[a-z])/i;
const PAGE_FURNITURE = /^(part i+(, i+)*|item \d+[a-c]?(, \d+[a-c]?)*|\d{1,3}|table of contents)$/i;

const asText = (block: Block) =>
  block.kind === "text"
    ? block.text
    : block.rows
        .map((row) =>
          row
            .map((c) => c.text)
            .join(" | ")
            .replaceAll("$ | ", "$")
            .replaceAll(" | %", "%"),
        )
        .join("\n");

/** The title in an "Item 7. Management's Discussion…" line, or null. Some filings lay these out as tables. */
function itemTitle(block: Block): string | null {
  const text = block.kind === "table" && block.rows.length > 2 ? "" : asText(block).replaceAll(" | ", " ");
  if (text.length > 250 || !ITEM.test(text)) return null;
  return text.replace(ITEM, "").trim();
}

const isHeading = (text: string) =>
  text.length < 90 && /^[A-Z]/.test(text) && !/[.;:,]$/.test(text) && !/^\(?(in |unaudited)/i.test(text);

/** Cuts a 10-K or 10-Q into its named sections, each split into parts. */
export function readSections(blocks: Block[]): Partial<Record<SectionId, SectionPart[]>> {
  const sections: Partial<Record<SectionId, SectionPart[]>> = {};
  let parts: SectionPart[] | null = null;
  for (const block of blocks) {
    const title = itemTitle(block);
    if (title !== null) {
      const id = (Object.keys(SECTIONS) as SectionId[]).find((key) => SECTIONS[key].title.test(title));
      // A table of contents names every section first, so the last heading with that title is the real one.
      parts = id ? [] : null;
      if (id && parts) sections[id] = parts;
      continue;
    }
    if (!parts) continue;
    const text = asText(block);
    if (PAGE_FURNITURE.test(text)) continue;
    let part = parts.at(-1);
    if (!part || part.text.length + text.length > PART_LENGTH) {
      part = { headings: [], text: "" };
      parts.push(part);
    }
    if (block.kind === "text" && isHeading(text)) part.headings.push(text);
    part.text += `${part.text ? "\n\n" : ""}${text}`;
  }
  return sections;
}
