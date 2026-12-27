import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Source } from "../../src/agent/citations.ts";
import type { Charts as ChartData } from "../../src/app/charts.ts";
import type { FilingView, TabId } from "../../src/app/filing.ts";
import { briefQuestion } from "../../src/app/saved.ts";
import { placeOf } from "./answer.ts";
import {
  ask,
  checkedCompany,
  companyPage,
  filingFor,
  type Listed,
  marketToken,
  NeedsCode,
  Said,
  savedBrief,
  status,
} from "./api.ts";
import { Brief } from "./Brief.tsx";
import { Charts } from "./Charts.tsx";
import { CodeDialog, type Wanted } from "./CodeDialog.tsx";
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

const tickerIn = (path: string) =>
  (path.match(/^\/([a-z0-9.-]{1,10})\/?$/i)?.[1] ?? "MSFT").toUpperCase().replace(".", "-");

export function App() {
  /** `chosen` is set when the reader picked the company here, which asks for a brief too if it has none. */
  const [place, setPlace] = useState<{ ticker: string; chosen?: Listed }>(() => ({
    ticker: tickerIn(location.pathname),
  }));

  useEffect(() => {
    const onBack = () => setPlace({ ticker: tickerIn(location.pathname) });
    addEventListener("popstate", onBack);
    return () => removeEventListener("popstate", onBack);
  }, []);

  const choose = (company: Listed) => {
    if (company.ticker === place.ticker) return;
    history.pushState(null, "", `/${company.ticker.toLowerCase()}`);
    setPlace({ ticker: company.ticker, chosen: company });
    scrollTo(0, 0);
  };
  /** Some companies have several tickers and one page. */
  const moveTo = useCallback((ticker: string) => {
    history.replaceState(null, "", `/${ticker.toLowerCase()}`);
    setPlace((from) => ({ ...from, ticker }));
  }, []);

  // A new key drops everything about the last company: its conversation, its filing and any run under way.
  return <Company key={place.ticker} {...place} choose={choose} moveTo={moveTo} />;
}

function Company({
  ticker,
  chosen,
  choose,
  moveTo,
}: {
  ticker: string;
  chosen?: Listed;
  choose: (company: Listed) => void;
  moveTo: (ticker: string) => void;
}) {
  const checked = checkedCompany(ticker);
  const [home, setHome] = useState<FilingView | null>(null);
  const [charts, setCharts] = useState<ChartData | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  /** Why the page can't show this company at all. */
  const [noPage, setNoPage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  /** Whether this browser has given the access code. Null until the server says. */
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  /** What the reader wanted when the code was asked for, to carry on with it afterwards. */
  const [asking, setAsking] = useState<{ wanted: Wanted; next: () => void } | null>(null);
  /** The newest quarter, when the page shows an older one because only that has a brief. */
  const [newer, setNewer] = useState<string | null>(null);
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

  const name = checked?.name ?? home?.company ?? chosen?.name ?? null;
  useEffect(() => {
    document.title = `${name ?? ticker} · Earnings Brief`;
  }, [name, ticker]);

  useEffect(() => {
    let current = true;
    if (checkedCompany(ticker))
      savedBrief(ticker).then(
        (saved) => {
          if (!current) return;
          setHome(saved.filing);
          setCharts(saved.charts);
          setTurns([savedTurn(saved.question, saved.savedOn, saved.result)]);
        },
        () => current && setProblem("The saved brief didn’t load. Check your connection and reload the page."),
      );
    else
      companyPage(ticker).then(
        (page) => {
          if (!current) return;
          if (page.ticker !== ticker || !("filing" in page)) return moveTo(page.ticker);
          setHome(page.filing);
          setCharts(page.charts);
          setNewer(page.newer ?? null);
          if (page.brief) setTurns([savedTurn(page.brief.question, page.brief.savedOn, page.brief.result)]);
        },
        (error) =>
          current &&
          setNoPage(
            error instanceof Said
              ? error.message
              : "The filings didn’t load. Check your connection and reload the page.",
          ),
      );
    status().then(
      (now) => {
        if (!current) return;
        setLive(now.live);
        setUnlocked(now.unlocked);
      },
      // Asking will say what's wrong, so there's no need to block it here.
      () => {},
    );
    return () => {
      current = false;
      running.current?.abort();
    };
  }, [ticker, moveTo]);

  const phone = useSyncExternalStore(onPhoneChange, () => PHONE.matches);
  const filing = other ?? home;
  const latest = turns.at(-1);
  const busy = latest?.status === "running";

  const send = async (question: string, isBrief: boolean, hasCode = unlocked) => {
    if (busy || !home) return;
    const askForCode = () =>
      setAsking({ wanted: isBrief ? "brief" : "question", next: () => void send(question, isBrief, true) });
    if (hasCode === false) return askForCode();
    const control = new AbortController();
    running.current = control;
    setProblem(null);
    const earlier = isBrief ? [] : turns.flatMap((turn) => turn.sources);
    const turn = newTurn(question, isBrief, earlier);
    setTurns((all) => (isBrief ? [turn] : [...all, turn]));
    const change = (update: (turn: Turn) => Turn) =>
      setTurns((all) => all.map((t, i) => (i === all.length - 1 ? update(t) : t)));
    try {
      await ask(
        {
          question,
          brief: isBrief,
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
      if (error instanceof NeedsCode) {
        setUnlocked(false);
        setTurns((all) => all.slice(0, -1));
        return askForCode();
      }
      const message = error instanceof Error ? error.message : "Something went wrong. Try again.";
      status().then(
        (now) => setLive(now.live),
        () => {},
      );
      if (isBrief) {
        setTurns([]);
        setProblem(message);
      } else change((t) => ({ ...t, status: "failed", error: message }));
    }
  };

  const writeBrief = () => home && send(briefQuestion(home.company, home.period), true);
  // Picking a company asks for its brief, so nobody has to ask twice. A link doesn't, because then every crawler
  // that follows one would pay for a brief.
  const wantsBrief = useRef(chosen !== undefined && !checked);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page has loaded
  useEffect(() => {
    if (!home || !wantsBrief.current) return;
    wantsBrief.current = false;
    if (!turns.length) void writeBrief();
  }, [home]);

  /** Leaves the older quarter and its brief for the newest one, whose tables are free. */
  const openNewest = async () => {
    try {
      const page = await companyPage(ticker, true);
      if (!("filing" in page)) return;
      setHome(page.filing);
      setCharts(page.charts);
      setTurns(page.brief ? [savedTurn(page.brief.question, page.brief.savedOn, page.brief.result)] : []);
      setNewer(null);
      setOther(null);
      setSelected(null);
      conversationId.current = crypto.randomUUID();
      scrollTo(0, 0);
    } catch {
      setProblem("The newest quarter didn’t load. Try again in a moment.");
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
      name={name ?? ticker}
      isNew={!checked}
      filing={home}
      turns={turns}
      problem={problem}
      live={live}
      locked={unlocked === false}
      hasPrices={token !== null}
      changeToken={changeToken}
      selected={selected}
      openSource={openSource}
      send={(question) => send(question, false)}
      writeBrief={writeBrief}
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
      <Header ticker={ticker} name={name} choose={choose} turn={turns[0] ?? null} />
      <main>
        {noPage ? (
          <NoPage name={name ?? ticker} reason={noPage} />
        ) : (
          <>
            {home?.bestEffort && <BestEffort {...home.bestEffort} name={home.company} form={home.form} />}
            {newer && home && (
              <aside className="best-effort" aria-label="A newer quarter">
                <p>
                  <b>{newer} is out.</b> This page shows {home.period}, the last quarter with a brief.{" "}
                  <button type="button" className="link" onClick={openNewest} disabled={busy}>
                    Open {newer}
                  </button>
                </p>
              </aside>
            )}
            <div className="screen">
              <div className="columns">{phone ? [tables, brief] : [brief, tables]}</div>
              {(checked || latest) && <RunBar turn={latest ?? null} />}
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
          </>
        )}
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
          <a
            href="/usage"
            onClick={(event) => {
              if (unlocked !== false || event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              setAsking({ wanted: "usage", next: () => location.assign("/usage") });
            }}
          >
            Usage
          </a>
          <a href="https://derekxie.com">Derek Xie</a>
        </nav>
      </footer>
      {asking && (
        <CodeDialog
          wanted={asking.wanted}
          close={() => setAsking(null)}
          done={() => {
            setUnlocked(true);
            setAsking(null);
            asking.next();
          }}
        />
      )}
    </div>
  );
}

/** Stands above a page that nobody has checked, so that its numbers aren't taken for the checked kind. */
function BestEffort({
  name,
  form,
  confirmed,
  total,
  missing,
}: NonNullable<FilingView["bestEffort"]> & { name: string; form: string }) {
  return (
    <aside className="best-effort" aria-label="How far to trust this page">
      <p>
        <b>Best effort.</b> Nobody has checked how {name}’s filings are read.{" "}
        {confirmed === total ? `All ${total}` : `${confirmed} of ${total}`} main figures match the company’s own data at
        the SEC{confirmed === total ? "." : ", and the rest have nothing to compare with."}
        {missing.length > 0 && ` Not found: ${missing.join(", ").toLowerCase()}.`}
        {form !== "8-K" && ` Read from the Form ${form}, not a press release.`}
      </p>
    </aside>
  );
}

function NoPage({ name, reason }: { name: string; reason: string }) {
  // The server's reason can end with a link to the company's filings.
  const [, words, link] = reason.match(/^(.*?)(?: Its filings are at (https:\/\/www\.sec\.gov\/\S+))?$/s) ?? [];
  return (
    <section className="no-page">
      <h1>No page for {name}</h1>
      <p role="alert">{words}</p>
      {link && (
        <p>
          <a href={link}>See its filings on sec.gov</a>
        </p>
      )}
      <p>Pick another company from the box at the top.</p>
    </section>
  );
}
