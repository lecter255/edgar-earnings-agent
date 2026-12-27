import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import type { FilingView, TabId, TableTab } from "../../src/app/filing.ts";

const TABS: { id: TabId; name: string }[] = [
  { id: "key", name: "Key figures" },
  { id: "income", name: "Income" },
  { id: "cashflow", name: "Cash flow" },
  { id: "balance", name: "Balance sheet" },
  { id: "segments", name: "Segments" },
  { id: "guidance", name: "Guidance" },
];

interface Props {
  ref: Ref<HTMLElement>;
  filing: FilingView | null;
  home: FilingView | null;
  tab: TabId;
  setTab: (tab: TabId) => void;
  /** Refs used anywhere in the conversation. */
  cited: Set<string>;
  selected: string | null;
  goHome: () => void;
}

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });

const TOTAL = /^(total|net (income|cash|revenue)|gross (margin|profit)|operating income|income (from|before))/i;

function Table({ tab, citedRows, selectedRow }: { tab: TableTab; citedRows: Set<string>; selectedRow: string | null }) {
  // "Sep 30, 2026" and "Sep 30, 2025" share a month, so it goes in the first heading, as in the filing.
  const [monthNow, yearNow] = tab.now.split(/, (?=\d{4}$)/);
  const [monthBefore, yearBefore] = tab.before.split(/, (?=\d{4}$)/);
  const sameDay = yearNow !== undefined && monthNow === monthBefore && tab.span !== "As of";
  return (
    <>
      <h3>{tab.title}</h3>
      <p className="caption">{tab.caption}</p>
      <table>
        <thead>
          <tr>
            <th scope="col">{sameDay ? `${tab.span} ${monthNow},` : tab.span}</th>
            <th scope="col">{sameDay ? yearNow : tab.now}</th>
            <th scope="col">{sameDay ? yearBefore : tab.before}</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {tab.rows.map((row) =>
            row.heading ? (
              <tr key={row.id} className="group">
                <th scope="colgroup" colSpan={4}>
                  {row.label}
                </th>
              </tr>
            ) : (
              <tr
                key={row.id}
                data-row={row.id}
                data-cited={citedRows.has(row.id)}
                data-selected={row.id === selectedRow}
                className={tab.id !== "key" && tab.id !== "segments" && TOTAL.test(row.label) ? "total" : undefined}
              >
                <th scope="row">
                  {row.label}
                  {row.calculated && <sup title="Calculated from the filing">c</sup>}
                  {row.tagged && <sup title="From what the company tagged for the SEC">t</sup>}
                  {row.older && <sup title="The year-ago figure is from the release a year earlier">e</sup>}
                </th>
                <td>{row.now}</td>
                <td>{row.before}</td>
                <td>{row.change.replace("-", "−").replace(" points", " pts")}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      <p className="note">
        {tab.rows.some((row) => row.calculated) ? "Rows marked c and the Change column are" : "The Change column is"}{" "}
        calculated in code from the filing.
        {tab.rows.some((row) => row.older) && " Year-ago figures in rows marked e are from the release a year earlier."}{" "}
        {tab.rows.some((row) => row.tagged) &&
          "Rows marked t are what the company tagged for the SEC in its quarterly or annual report. "}
        Everything else is as filed.
      </p>
    </>
  );
}

function Guidance({
  filing,
  citedRows,
  selectedRow,
}: {
  filing: FilingView;
  citedRows: Set<string>;
  selectedRow: string | null;
}) {
  const { now, before, note } = filing.guidance;
  return (
    <>
      <h3>Guidance</h3>
      <p className="caption">What the release says about the quarters ahead</p>
      {now.length ? (
        <ul className="quotes">
          {now.map((quote) => (
            <li
              key={quote.id}
              data-row={quote.id}
              data-cited={citedRows.has(quote.id)}
              data-selected={quote.id === selectedRow}
            >
              {quote.text}
            </li>
          ))}
        </ul>
      ) : (
        <div className="not-filed">
          <b>Not in filings</b>
          <p>
            The {filing.bestEffort && filing.form !== "8-K" ? `Form ${filing.form}` : "press release"} has no guidance
            figures. {note ?? "Guidance given on the earnings call isn’t filed with the SEC."}
          </p>
        </div>
      )}
      {before && (
        <>
          <h4>
            One quarter earlier, <a href={before.url}>{before.period}</a>
          </h4>
          <ul className="quotes earlier">
            {before.quotes.map((quote) => (
              <li key={quote}>{quote}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** The row of tabs. Where it doesn't fit, an arrow over a faded edge shows that there are more on that side. */
function TabRow({
  tab,
  onKeyDown,
  children,
}: {
  tab: TabId;
  onKeyDown: (event: KeyboardEvent) => void;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  useEffect(() => {
    const box = row.current!;
    const look = () =>
      setMore({ left: box.scrollLeft > 4, right: box.scrollLeft + box.clientWidth < box.scrollWidth - 4 });
    const resized = new ResizeObserver(look);
    resized.observe(box);
    box.addEventListener("scroll", look, { passive: true });
    return () => {
      resized.disconnect();
      box.removeEventListener("scroll", look);
    };
  }, []);

  // A tab opened from a chart or a number in the brief may be out of sight.
  useEffect(() => {
    const box = row.current!;
    const open = box.querySelector<HTMLElement>(`#tab-${tab}`);
    if (open) box.scrollTo({ left: open.offsetLeft - (box.clientWidth - open.offsetWidth) / 2 });
  }, [tab]);

  // The arrow keys already move between tabs, so these are for pointers only.
  const arrow = (side: "left" | "right") =>
    more[side] && (
      <button
        type="button"
        className={`more ${side}`}
        aria-hidden="true"
        tabIndex={-1}
        onClick={() => row.current?.scrollBy({ left: (side === "left" ? -0.7 : 0.7) * row.current.clientWidth })}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
          <path d={side === "left" ? "M11 4L6 9l5 5" : "M7 4l5 5-5 5"} />
        </svg>
      </button>
    );
  return (
    <div className="tab-row">
      <div ref={row} className="tabs" role="tablist" aria-label="Tables" onKeyDown={onKeyDown}>
        {children}
      </div>
      {arrow("left")}
      {arrow("right")}
    </div>
  );
}

export function Filing({ ref, filing, home, tab, setTab, cited, selected, goHome }: Props) {
  const sheet = useRef<HTMLDivElement>(null);

  // Brings the chosen row into view inside the sheet, without moving the page.
  useEffect(() => {
    const box = sheet.current;
    if (!box) return;
    const row = box.querySelector<HTMLElement>('[data-selected="true"]');
    if (!selected || !row) return void box.scrollTo({ top: 0 });
    const { top, bottom } = row.getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    if (top < frame.top + 40 || bottom > frame.bottom - 40) box.scrollBy({ top: top - frame.top - frame.height / 2.5 });
  }, [selected, tab, filing]);

  if (!filing) return <aside ref={ref} className="desk" aria-label="Tables from the filing" />;

  const rowsOf = (refs: Iterable<string>) => {
    const rows = new Set<string>();
    for (const cite of refs) for (const place of filing.marks[cite] ?? []) if (place.tab === tab) rows.add(place.row);
    return rows;
  };
  const citedRows = rowsOf(cited);
  const selectedRow = selected ? ([...rowsOf([selected])][0] ?? null) : null;
  const table = filing.tabs.find((t) => t.id === tab);

  const onKeyDown = (event: KeyboardEvent) => {
    const at = TABS.findIndex((t) => t.id === tab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = TABS[(to + TABS.length) % TABS.length]!;
    setTab(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };

  return (
    <aside ref={ref} className="desk" aria-label="Tables from the filing">
      <div className="desk-inner">
        <div className="desk-head">
          <span>
            {filing === home ? (
              <>
                <b className="not-on-phone">{filing.bestEffort ? `Form ${filing.form}.` : "Form 8-K, Exhibit 99.1."}</b>
                <b className="on-phone">
                  {filing.company}, {filing.period}.
                </b>{" "}
                Filed {longDate(filing.filed)}
              </>
            ) : (
              <>
                <b>
                  {filing.company}, {filing.period}.
                </b>{" "}
                {home && (
                  <button type="button" className="link" onClick={goHome}>
                    Back to {home.period}
                  </button>
                )}
              </>
            )}
          </span>
          <a href={filing.url} target="_blank" rel="noreferrer">
            Open on sec.gov
          </a>
        </div>
        <TabRow tab={tab} onKeyDown={onKeyDown}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-controls="sheet"
              aria-selected={t.id === tab}
              tabIndex={t.id === tab ? 0 : -1}
              onClick={() => setTab(t.id)}
            >
              {t.name}
            </button>
          ))}
        </TabRow>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a tab panel that scrolls has to be reachable */}
        <div ref={sheet} className="sheet" role="tabpanel" id="sheet" aria-labelledby={`tab-${tab}`} tabIndex={0}>
          {tab === "guidance" ? (
            <Guidance filing={filing} citedRows={citedRows} selectedRow={selectedRow} />
          ) : table ? (
            <Table tab={table} citedRows={citedRows} selectedRow={selectedRow} />
          ) : (
            <div className="not-filed">
              <b>Not in this filing</b>
              <p>
                {filing.bestEffort
                  ? "The app couldn’t find that table in this company’s filing."
                  : "This release doesn’t include that table."}
              </p>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
