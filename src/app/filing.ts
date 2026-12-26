import type { Edgar } from "../sec/edgar.ts";
import { quarterFigures } from "../sec/figures.ts";
import type { Cell } from "../sec/html.ts";
import { periodLabel, quarterIndex } from "../sec/periods.ts";
import type { StatementKind } from "../sec/release.ts";
import { latestRelease } from "../sec/series.ts";
import { refFor } from "../tools/tools.ts";

/** A release's tables as printed, and where each figure sits in them, so the page can show the brief and the
 * filing side by side. */
export interface FilingView {
  company: string;
  ticker: string;
  period: string;
  quarter: number;
  filed: string;
  url: string;
  /** In the order printed. A statement that runs over a page break has more than one table. */
  statements: { kind: StatementKind; tables: { id: number; rows: Cell[][] }[] }[];
  /** Citation ref to the cell it points at. Figures worked out from others point at the ones they came from. */
  marks: Record<string, { table: number; row: number; cell: number }[]>;
}

export async function filingView(edgar: Edgar, quarter?: number): Promise<FilingView | null> {
  const release = quarter === undefined ? await latestRelease(edgar) : await edgar.release(quarter);
  if (!release) return null;
  const { ticker, name } = edgar.company;
  const index = quarterIndex(release.period);
  const figures = await quarterFigures(edgar, release);
  const cellsOf = (id: string): FilingView["marks"][string] => {
    const figure = figures.find((f) => f.id === id);
    if (figure?.at) return [{ table: figure.at.block, row: figure.at.row, cell: figure.at.cell }];
    return (figure?.parts ?? []).flatMap(cellsOf);
  };
  return {
    company: name,
    ticker,
    period: periodLabel(release.period),
    quarter: index,
    filed: release.filed,
    url: release.url,
    statements: release.statements.map(({ kind, blocks }) => ({
      kind,
      tables: blocks.map((id) => ({ id, rows: release.tables[id]! })),
    })),
    marks: Object.fromEntries(figures.map((f) => [refFor(ticker, index, f.id), cellsOf(f.id)])),
  };
}
