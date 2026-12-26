import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Source } from "../../src/agent/citations.ts";
import type { Charts as ChartData } from "../../src/app/charts.ts";
import type { FilingView, TabId } from "../../src/app/filing.ts";
import { placeOf } from "./answer.ts";
import { ask, COMPANIES, filingFor, isLive, marketToken, savedBrief, type Ticker } from "./api.ts";
import { Brief } from "./Brief.tsx";
import { Charts } from "./Charts.tsx";
import { Filing } from "./Filing.tsx";
import { Header } from "./Header.tsx";
import { RunBar } from "./RunBar.tsx";
import { newTurn, savedTurn, type Turn, withEvent } from "./turn.ts";

/** One column, with the tables above the brief. The same width as in styles.css. */
const PHONE = matchMedia("(max-width: 820px)");
const onPhoneChange = (update: () => void) => {
  PHONE.addEventListener("change", update);
  return () => PHONE.removeEventListener("change", update);
};

const tickerIn = (path: string): Ticker =>
  COMPANIES.find((c) => c.ticker === path.slice(1).toUpperCase())?.ticker ?? "MSFT";

export function App() {
  const [ticker, setTicker] = useState(() => tickerIn(location.pathname));

  useEffect(() => {
    const onBack = () => setTicker(tickerIn(location.pathname));
    addEventListener("popstate", onBack);
    return () => removeEventListener("popstate", onBack);
  }, []);

  const go = (next: Ticker) => {
    history.pushState(null, "", `/${next.toLowerCase()}`);
    setTicker(next);
    scrollTo(0, 0);
  };

  // A new key drops everything about the last company: its conversation, its filing and any run under way.
  return <Company key={ticker} ticker={ticker} go={go} />;
}

function Company({ ticker, go }: { ticker: Ticker; go: (ticker: Ticker) => void }) {
  const { name } = COMPANIES.find((c) => c.ticker === ticker)!;
  const [home, setHome] = useState<FilingView | null>(null);
  const [charts, setCharts] = useState<ChartData | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [token, setToken] = useState(marketToken.get);

  /** The filing on show: the brief's own, or another one that a citation led to. */
  const [other, setOther] = useState<FilingView | null>(null);
  const [tab, setTab] = useState<TabId>("key");
  const [selected, setSelected] = useState<string | null>(null);
  const [cameFromBrief, setCameFromBrief] = useState(false);
  const conversationId = useRef(crypto.randomUUID());
  const running = useRef<AbortController | null>(null);
  const filingRef = useRef<HTMLElement>(null);
  const briefRef = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = `${name} · Earnings Brief`;
    let current = true;
    savedBrief(ticker).then(
      (saved) => {
        if (!current) return;
        setHome(saved.filing);
        setCharts(saved.charts);
        setTurns([savedTurn(saved.question, saved.savedOn, saved.result)]);
      },
      () => current && setProblem("The saved brief didn’t load. Check your connection and reload the page."),
    );
    isLive().then(
      (open) => current && setLive(open),
      // Asking will say what's wrong, so there's no need to block it here.
      () => {},
    );
    return () => {
      current = false;
      running.current?.abort();
    };
  }, [ticker, name]);

  const phone = useSyncExternalStore(onPhoneChange, () => PHONE.matches);
  const filing = other ?? home;
  const latest = turns.at(-1);
  const busy = latest?.status === "running";

  const send = async (question: string, isBrief: boolean) => {
    if (busy || !home) return;
    const control = new AbortController();
    running.current = control;
    // A brief written live starts over, so its follow-ups build on it and not on the saved one.
    const before = { turns, conversation: conversationId.current };
    if (isBrief) conversationId.current = crypto.randomUUID();
    setProblem(null);
    const earlier = isBrief ? [] : turns.flatMap((turn) => turn.sources);
    const turn = newTurn(question, isBrief, earlier);
    setTurns((all) => (isBrief ? [turn] : [...all, turn]));
    if (isBrief) {
      setOther(null);
      setSelected(null);
      scrollTo(0, 0);
    }
    const change = (update: (turn: Turn) => Turn) =>
      setTurns((all) => all.map((t, i) => (i === all.length - 1 ? update(t) : t)));
    try {
      await ask(
        {
          question,
          conversationId: conversationId.current,
          company: ticker,
          period: home.period,
          ...(token ? { marketToken: token } : {}),
        },
        (event) => change((t) => withEvent(t, event)),
        control.signal,
      );
    } catch (error) {
      if (control.signal.aborted) return;
      const message = error instanceof Error ? error.message : "Something went wrong. Try again.";
      isLive().then(setLive, () => {});
      if (isBrief) {
        // A failed rewrite shouldn't cost the reader the brief they had.
        conversationId.current = before.conversation;
        setTurns(before.turns);
        setProblem(message);
      } else change((t) => ({ ...t, status: "failed", error: message }));
    }
  };

  const changeToken = (next: string | null) => {
    if (next) marketToken.set(next);
    else marketToken.remove();
    setToken(next);
    // The agent's tools can't change halfway through a conversation, so the next question starts a new one.
    conversationId.current = crypto.randomUUID();
  };

  const showPlace = useCallback((view: FilingView, ref: string) => {
    const places = view.marks[ref];
    if (!places?.length) return false;
    setSelected(ref);
    // Stay on the open tab when it has the number too.
    setTab((open) => (places.some((p) => p.tab === open) ? open : places[0]!.tab));
    return true;
  }, []);

  const bringFilingIntoView = useCallback(() => {
    const tables = filingRef.current?.firstElementChild?.getBoundingClientRect();
    // Beside the brief they're already on screen. On a phone they're above it.
    if (tables && (tables.bottom < innerHeight * 0.4 || tables.top > innerHeight * 0.6)) {
      filingRef.current?.scrollIntoView({ block: "start" });
      setCameFromBrief(true);
    }
  }, []);

  const openSource = useCallback(
    async (source: Source) => {
      const outside = () => source.url && window.open(source.url, "_blank", "noopener");
      const place = placeOf(source.ref);
      if (!home || !place) return void outside();
      const isHome = place.ticker === home.ticker && place.quarter === home.quarter;
      const isOther = other && place.ticker === other.ticker && place.quarter === other.quarter;
      let view = isHome ? home : isOther ? other : null;
      try {
        view ??= await filingFor(place.ticker, place.quarter);
      } catch {
        return void outside();
      }
      if (!showPlace(view, source.ref)) return void outside();
      setOther(isHome ? null : view);
      bringFilingIntoView();
    },
    [home, other, showPlace, bringFilingIntoView],
  );

  const openTab = (next: TabId) => {
    setOther(null);
    setSelected(null);
    setTab(next);
    filingRef.current?.scrollIntoView({ block: "start" });
    filingRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
  };

  const cited = useMemo(
    () => new Set(turns.flatMap((t) => [...t.text.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]!))),
    [turns],
  );

  const brief = (
    <Brief
      key="brief"
      ref={briefRef}
      name={name}
      filing={home}
      turns={turns}
      problem={problem}
      live={live}
      hasPrices={token !== null}
      changeToken={changeToken}
      selected={selected}
      openSource={openSource}
      send={send}
    />
  );
  const tables = (
    <Filing
      key="filing"
      ref={filingRef}
      filing={filing}
      home={home}
      tab={tab}
      setTab={(next) => {
        setTab(next);
        setSelected(null);
      }}
      cited={cited}
      selected={selected}
      goHome={() => {
        setOther(null);
        setSelected(null);
      }}
    />
  );

  return (
    <div className="page">
      <Header ticker={ticker} go={go} turn={turns[0] ?? null} />
      <main>
        <div className="screen">
          <div className="columns">{phone ? [tables, brief] : [brief, tables]}</div>
          <RunBar turn={latest ?? null} />
        </div>
        {cameFromBrief && (
          <button
            type="button"
            className="back"
            onClick={() => {
              setCameFromBrief(false);
              const mark = briefRef.current?.querySelector('[data-selected="true"]') ?? briefRef.current;
              mark?.scrollIntoView({ block: "center" });
            }}
          >
            Back to the brief
          </button>
        )}
        {charts && home && <Charts charts={charts} filing={home} openTab={openTab} />}
      </main>
      <footer className="foot">
        <p>
          Written by an AI agent from public SEC filings. It can be wrong, so follow the links before you rely on a
          number. Not financial advice.
        </p>
        <nav aria-label="About">
          <a href="https://github.com/lecter255/edgar-earnings-agent">Code on GitHub</a>
          <a href="https://github.com/lecter255/edgar-earnings-agent#use-the-tools-from-your-own-mcp-client">
            Use the tools over MCP
          </a>
          <a href="https://derekxie.com/projects/earnings-brief/">How it was built</a>
          <a href="https://derekxie.com">Derek Xie</a>
        </nav>
      </footer>
    </div>
  );
}
