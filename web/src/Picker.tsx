import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { COMPANIES, type Listed, savedBriefs, searchCompanies } from "./api.ts";

interface Props {
  ticker: string;
  /** Null until the page knows it. */
  name: string | null;
  choose: (company: Listed) => void;
}

const SEARCH_DELAY_MS = 150;

const matches = ({ ticker, name }: Listed, typed: string) =>
  ticker.toLowerCase().startsWith(typed) ||
  name
    .toLowerCase()
    .split(" ")
    .some((_, i, words) => words.slice(i).join(" ").startsWith(typed));

/** A box that names the open company, and turns into a search when it's used. The checked companies come first, and
 * typing also searches every company on the SEC's list. */
export function Picker({ ticker, name, choose }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [others, setOthers] = useState<{ query: string; found: Listed[]; failed?: boolean }>({ query: "", found: [] });
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Enter was pressed before the search came back. */
  const eager = useRef(false);

  const [saved, setSaved] = useState<Listed[]>([]);

  // Again each time it opens, because someone may have just had one written.
  useEffect(() => {
    if (open) savedBriefs().then(setSaved, () => {});
  }, [open]);

  const query = typed.trim().toLowerCase();
  const checked = COMPANIES.filter((company) => !query || matches(company, query));
  const searching = query !== "" && others.query !== query;
  const found = query ? others.found : [];
  // While a new search runs, only the old results that still fit stay.
  const general = searching ? found.filter((company) => matches(company, query)) : found;
  const free = saved.filter((company) => !query || matches(company, query));
  // Someone who types a whole ticker means that company, even when a checked one starts with the same letters.
  const exact = [...free, ...general].filter((company) => company.ticker.toLowerCase() === query).slice(0, 1);
  const isExact = ({ ticker }: Listed) => ticker === exact[0]?.ticker;
  const written = free.filter((company) => !isExact(company));
  const rest = general.filter((company) => !isExact(company) && !free.some((c) => c.ticker === company.ticker));
  const options = [...exact, ...checked, ...written, ...rest];

  const close = () => {
    setOpen(false);
    setTyped("");
    setActive(0);
    eager.current = false;
  };
  const pick = (company: Listed) => {
    close();
    input.current?.blur();
    choose(company);
  };

  useEffect(() => {
    if (!query) return;
    const control = new AbortController();
    const timer = setTimeout(() => {
      searchCompanies(query, control.signal).then(
        (companies) => setOthers({ query, found: companies }),
        () => control.signal.aborted || setOthers({ query, found: [], failed: true }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [query]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the search for what was typed has come back
  useEffect(() => {
    if (!searching && eager.current) {
      eager.current = false;
      if (options[0]) pick(options[0]);
    }
  }, [searching]);

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-at="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      close();
      input.current?.blur();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (!open) return setOpen(true);
      if (searching && active === 0) eager.current = true;
      else if (options[active]) pick(options[active]);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    if (!open) return setOpen(true);
    if (options.length) setActive((active + step + options.length) % options.length);
  };

  const row = (company: Listed) => {
    const at = options.indexOf(company);
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard moves through the options from the input
      <div
        key={company.ticker}
        id={`${id}-${at}`}
        data-at={at}
        role="option"
        tabIndex={-1}
        aria-selected={at === active}
        className="option"
        // Keeps the focus in the input, so that the list doesn't close before the click lands.
        onPointerDown={(event) => event.preventDefault()}
        onPointerMove={() => setActive(at)}
        onClick={() => pick(company)}
      >
        <b>{company.ticker}</b>
        <span>{company.name}</span>
        {company.ticker === ticker && <i>Open now</i>}
      </div>
    );
  };
  const group = (title: string, companies: Listed[]) =>
    companies.length > 0 && (
      // biome-ignore lint/a11y/useSemanticElements: a listbox groups its options this way
      <div role="group" aria-label={title}>
        <p aria-hidden="true">{title}</p>
        {companies.map(row)}
      </div>
    );

  return (
    <div className="picker" data-open={open}>
      <label htmlFor={id}>Company</label>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
        <path d="M12.5 12.5L16 16M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z" />
      </svg>
      <input
        ref={input}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && options.length ? `${id}-${active}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        maxLength={60}
        placeholder={open ? "Name or ticker" : undefined}
        value={open ? typed : name ? `${name} (${ticker})` : ticker}
        onChange={(event) => {
          setOpen(true);
          setTyped(event.target.value);
          setActive(0);
          eager.current = false;
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      <svg aria-hidden="true" className="arrow" width="18" height="18" viewBox="0 0 18 18">
        <path d="M4 7l5 5 5-5" />
      </svg>
      {open && (
        // biome-ignore lint/a11y/noStaticElementInteractions: only stops a press on the scrollbar from closing the list
        <div className="options" ref={list} onPointerDown={(event) => event.preventDefault()}>
          <div role="listbox" id={`${id}-list`} aria-label="Companies">
            {group("Exact ticker", exact)}
            {group("Saved briefs, checked by hand", checked)}
            {group("Saved briefs, best effort", written)}
            {group("Other companies", rest)}
          </div>
          <p className="hint" role="status">
            {searching
              ? "Searching the SEC’s list"
              : others.failed && query
                ? "The search didn’t answer. Try again in a moment."
                : query && !options.length
                  ? `No U.S.-listed company matches “${typed.trim()}”.`
                  : rest.length
                    ? "Tables and charts are free for any company. A new brief needs an access code."
                    : "Saved briefs are free to read. For any other U.S. company, type its name or ticker."}
          </p>
        </div>
      )}
    </div>
  );
}
