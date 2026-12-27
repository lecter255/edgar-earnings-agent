import { Fragment, type ReactNode, type Ref, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Piece, Source } from "../../src/agent/citations.ts";
import type { FilingView } from "../../src/app/filing.ts";
import { LIMITS } from "../../src/config.ts";
import { type Block, readAnswer } from "./answer.ts";
import type { Turn } from "./turn.ts";

interface Props {
  ref: Ref<HTMLElement>;
  name: string;
  /** True for a company nobody has checked by hand. */
  isNew: boolean;
  filing: FilingView | null;
  turns: Turn[];
  problem: string | null;
  /** False once live questions have used up their budget. */
  live: boolean;
  /** True when the reader still has to give the access code for anything live. */
  locked: boolean;
  /** Whether the reader has added a token for share prices. */
  hasPrices: boolean;
  changeToken: (token: string | null) => void;
  selected: string | null;
  openSource: (source: Source) => void;
  send: (question: string) => void;
  writeBrief: () => void;
}

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });

type Style = { bold: boolean; italic: boolean };

/** Reads bold and italic marks. They can open before a linked number and close after it, so `style` carries over from
 * one piece to the next. */
function styled(text: string, style: Style): ReactNode[] {
  return text.split(/(\*\*|\*)/).flatMap((part, i) => {
    if (part === "**") style.bold = !style.bold;
    else if (part === "*") style.italic = !style.italic;
    else if (part) {
      const inner = style.italic ? <em>{part}</em> : part;
      return [<Fragment key={`${i}-${part}`}>{style.bold ? <b>{inner}</b> : inner}</Fragment>];
    }
    return [];
  });
}

const isAmount = ({ text }: Piece) => /^[-+−]?\$/.test(text);

/** The piece that stands out for each source: its amount if there is one, and otherwise its first number. */
function mainPieces(pieces: Piece[]): Set<Piece> {
  const main = new Map<string, Piece>();
  for (const piece of pieces) {
    if (!piece.source || !piece.text) continue;
    const { ref } = piece.source;
    const known = main.get(ref);
    if (!known || (isAmount(piece) && !isAmount(known))) main.set(ref, piece);
  }
  return new Set(main.values());
}

/** Punctuation that follows a number, which may not start a line of its own. */
const closing = (piece?: Piece) => (piece && !piece.source ? (piece.text.match(/^[.,;:!?)]+/)?.[0] ?? "") : "");

/** A real minus sign and apostrophe, as in the tables beside the brief. */
const typeset = (text: string) => text.replace(/^-(?=[$\d])/, "−").replace(/(?<=\w)'/g, "’");

function Pieces({ pieces, selected, openSource }: { pieces: Piece[] } & Pick<Props, "selected" | "openSource">) {
  const main = mainPieces(pieces);
  const style: Style = { bold: false, italic: false };
  let lastPassage = "";
  return pieces.map((piece, i) => {
    const key = `${i}-${piece.text}`;
    const { source } = piece;
    if (!source) {
      const taken = pieces[i - 1]?.source && pieces[i - 1]!.text ? closing(piece).length : 0;
      return <Fragment key={key}>{styled(typeset(piece.text.slice(taken)), style)}</Fragment>;
    }
    // A passage in a 10-K or 10-Q backs words, not a number, so its link stands after them.
    if (!piece.text) {
      const form = source.ref.match(/10-[KQ]/)?.[0];
      // Two parts of one filing open the same document.
      if (source.url === lastPassage) return null;
      lastPassage = source.url ?? "";
      return (
        <button key={key} type="button" className="passage" title={source.name} onClick={() => openSource(source)}>
          {form ??
            source.ref.replace(/^[A-Z0-9-]+\.20(\d\d)Q(\d)\..*$|^.*$/, (_, year, q) =>
              q ? `Q${q} FY${year}` : "Source",
            )}
        </button>
      );
    }
    return (
      <span key={key} className="held">
        <button
          type="button"
          className={main.has(piece) ? "mark" : "mark quiet"}
          data-selected={selected === source.ref}
          title={`Show in the filing: ${source.name}`}
          onClick={() => openSource(source)}
        >
          {typeset(piece.text)}
        </button>
        {closing(pieces[i + 1])}
      </span>
    );
  });
}

/** The headline's own words set its size, so a long one doesn't push the brief off the screen. */
const headlineSize = (pieces: Piece[]) => {
  const length = pieces.reduce((sum, piece) => sum + piece.text.length, 0);
  return length > 140 ? "small" : length > 85 ? "medium" : "large";
};

function BlockView({ block, ...links }: { block: Block } & Pick<Props, "selected" | "openSource">) {
  switch (block.kind) {
    case "headline":
      return (
        <h1 data-size={headlineSize(block.pieces)}>
          <Pieces pieces={block.pieces.filter((piece) => piece.text)} {...links} />
        </h1>
      );
    case "heading":
      return (
        <h2>
          <Pieces pieces={block.pieces} {...links} />
        </h2>
      );
    case "paragraph":
      return (
        <p>
          <Pieces pieces={block.pieces} {...links} />
        </p>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List>
          {block.items.map((item, i) => (
            <li key={i}>
              <Pieces pieces={item} {...links} />
            </li>
          ))}
        </List>
      );
    }
    case "table":
      return (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table has to scroll from the keyboard too
        <section className="answer-table" tabIndex={0} aria-label="Comparison table">
          <table>
            <thead>
              <tr>
                {block.head.map((cell, i) => (
                  <th key={i} scope="col">
                    <Pieces pieces={cell} {...links} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) => (
                    <td key={i}>
                      <Pieces pieces={cell} {...links} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      );
  }
}

function Answer({
  turn,
  filing,
  selected,
  openSource,
}: { turn: Turn } & Omit<
  Props,
  | "ref"
  | "turns"
  | "isNew"
  | "send"
  | "writeBrief"
  | "name"
  | "problem"
  | "live"
  | "locked"
  | "hasPrices"
  | "changeToken"
>) {
  const { text, sources, isBrief, status } = turn;
  const blocks = useMemo(() => readAnswer(text, sources, isBrief), [text, sources, isBrief]);
  const noGuidance = isBrief && filing !== null && !filing.guidance.now.length;

  // Each heading and what follows it, so that a section can be set apart.
  const sections: Block[][] = [];
  for (const block of blocks) {
    if (block.kind === "heading" || block.kind === "headline" || !sections.length) sections.push([block]);
    else if (sections.at(-1)![0]!.kind === "headline") sections.push([block]);
    else sections.at(-1)!.push(block);
  }
  const citations = turn.result?.citations;

  return (
    <div className="answer" data-running={status === "running" && text !== ""} aria-busy={status === "running"}>
      {sections.map((blocksInIt, i) => {
        const heading = blocksInIt[0]!.kind === "heading" ? blocksInIt[0]!.pieces.map((p) => p.text).join("") : "";
        const gap = noGuidance && /management expects|guidance/i.test(heading);
        const inside = blocksInIt.map((block, j) => (
          <BlockView key={j} block={block} selected={selected} openSource={openSource} />
        ));
        return (
          <div key={i} className={gap ? "section gap" : "section"}>
            {inside}
          </div>
        );
      })}
      {status === "running" && !text && (
        <p className="working" role="status">
          {turn.note.trim() || (turn.steps.length ? "Reading the filings" : "Deciding what to look up")}
          <span className="caret" aria-hidden="true" />
        </p>
      )}
      {status === "failed" && (
        <p className="failed" role="alert">
          {turn.error}
        </p>
      )}
      {citations && citations.numbers > 0 && (
        <p className="checked">
          {citations.matched === citations.numbers
            ? `Checked by code: all ${citations.numbers} numbers appear in the source they link to.`
            : `Checked by code: ${citations.matched} of ${citations.numbers} numbers appear in the source they link to. Treat the others with care.`}{" "}
          The check can’t judge the sentence around a number, so follow the link when it matters.
        </p>
      )}
      {turn.result?.stoppedEarly && turn.result.stoppedEarly !== "declined" && (
        <p className="checked">
          {turn.result.stoppedEarly === "tool limit"
            ? "This run used all its tool calls, so the answer may leave something out."
            : `This run reached its ${turn.result.stoppedEarly}, so the answer may be incomplete.`}
        </p>
      )}
    </div>
  );
}

/** Share prices need the reader's own Tiingo token, because free price data may not be passed on. */
function Prices({ hasPrices, changeToken }: Pick<Props, "hasPrices" | "changeToken">) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  if (hasPrices)
    return (
      <p className="prices">
        Share prices are on.{" "}
        <button type="button" className="link" onClick={() => changeToken(null)}>
          Remove my token
        </button>
      </p>
    );
  if (!open)
    return (
      <p className="prices">
        <button type="button" className="link" onClick={() => setOpen(true)}>
          Add share prices
        </button>
      </p>
    );
  return (
    <form
      className="prices"
      onSubmit={(event) => {
        event.preventDefault();
        changeToken(token.trim());
      }}
    >
      <p>
        With a free token from <a href="https://www.tiingo.com/account/api/token">Tiingo</a>, you can also ask how the
        shares moved after past reports. The token stays in this browser. It’s sent with your questions to fetch prices,
        and never saved on the server.
      </p>
      <label htmlFor={id}>Tiingo token</label>
      <div>
        <input
          id={id}
          type="password"
          autoComplete="off"
          pattern="[a-zA-Z0-9]{20,64}"
          title="Letters and digits, as Tiingo shows it"
          required
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
        <button type="submit">Save</button>
        <button type="button" className="link" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AskBox({
  name,
  bestEffort,
  busy,
  send,
  hasPrices,
  changeToken,
}: { name: string; bestEffort: boolean; busy: boolean; send: (question: string) => void } & Pick<
  Props,
  "hasPrices" | "changeToken"
>) {
  const id = useId();
  const [question, setQuestion] = useState("");
  const ideas = [
    ...(bestEffort
      ? ["Why did revenue change?", "What are the main risks?"]
      : ["Why did capital spending change?", "Is cash flow keeping up with it?"]),
    ...(hasPrices ? ["Give me a market read"] : []),
  ];
  const submit = (text: string) => {
    if (!text.trim() || busy) return;
    send(text.trim());
  };
  // Only once it's on its way. If the access code comes first, the question is still there.
  useEffect(() => {
    if (busy) setQuestion("");
  }, [busy]);
  return (
    <>
      {!busy && (
        <div className="ideas">
          {ideas.map((idea) => (
            <button key={idea} type="button" onClick={() => submit(idea)}>
              {idea}
            </button>
          ))}
        </div>
      )}
      {!busy && <Prices hasPrices={hasPrices} changeToken={changeToken} />}
      <div className="ask-area">
        <form
          className="ask"
          onSubmit={(event) => {
            event.preventDefault();
            submit(question);
          }}
        >
          <label htmlFor={id}>Follow-up question</label>
          <input
            id={id}
            type="text"
            enterKeyHint="send"
            autoComplete="off"
            maxLength={LIMITS.questionLength}
            placeholder={`Ask a follow-up about ${name}`}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <button type="submit" aria-label="Send question" disabled={busy || !question.trim()}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
              <path d="M9 15V3M4 8l5-5 5 5" />
            </svg>
          </button>
        </form>
      </div>
    </>
  );
}

export function Brief({
  ref,
  name,
  isNew,
  filing,
  turns,
  problem,
  live,
  locked,
  hasPrices,
  changeToken,
  selected,
  openSource,
  send,
  writeBrief,
}: Props) {
  const busy = turns.at(-1)?.status === "running";
  const last = useRef<HTMLElement>(null);
  // A new follow-up starts below what's on screen.
  useEffect(() => {
    if (turns.length > 1) last.current?.scrollIntoView({ block: "start" });
  }, [turns.length]);
  return (
    <section ref={ref} className="brief" aria-label="Brief">
      {filing && (
        <p className="meta">
          <span>
            {name}, {filing.periodEnd ? `quarter ended ${longDate(filing.periodEnd)}` : filing.period}
          </span>
        </p>
      )}
      {problem && <p role="alert">{problem}</p>}
      {!turns.length && !filing && !problem && (
        <div className="loading" role="status" aria-label="Loading the brief">
          {isNew && <p>Reading {name}’s filings at the SEC. The first time takes a few seconds.</p>}
        </div>
      )}
      {!turns.length && filing && (
        <div className="first-brief">
          <h1>No brief for this quarter yet</h1>
          <p>
            {live && locked
              ? "The tables and charts are ready, and free. Writing the brief costs money, so it needs an access code. Once written, it’s saved for everyone."
              : live
                ? "The tables and charts are ready. An agent can read the filings and write the brief in about a minute. It’s then saved for everyone after you."
                : "The tables and charts are ready. Live briefs are closed for now, so this one can’t be written yet."}
          </p>
          {live && (
            <button type="button" onClick={writeBrief}>
              Write the brief
            </button>
          )}
        </div>
      )}
      {turns.map((turn, i) => (
        <article key={i} ref={i === turns.length - 1 ? last : undefined} className="turn">
          {!turn.isBrief && <h2 className="question">{turn.question}</h2>}
          <Answer turn={turn} filing={filing} selected={selected} openSource={openSource} />
        </article>
      ))}
      {turns.length > 0 &&
        (live || turns.length > 1 ? (
          <AskBox
            name={name}
            busy={busy}
            bestEffort={isNew}
            send={send}
            hasPrices={hasPrices}
            changeToken={changeToken}
          />
        ) : (
          <p className="closed">
            Live questions are closed for now. The saved briefs, the filings and the charts all still work.
          </p>
        ))}
    </section>
  );
}
