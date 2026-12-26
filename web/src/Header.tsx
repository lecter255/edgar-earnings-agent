import { useEffect, useState } from "react";
import { COMPANIES, type Ticker } from "./api.ts";
import type { Turn } from "./turn.ts";

type Theme = "light" | "dark";
const current = () => (document.documentElement.dataset.theme as Theme | undefined) ?? "light";

function ThemeButton() {
  const [theme, setTheme] = useState<Theme>(current);

  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const follow = () => {
      if (!localStorage.getItem("theme")) apply(system.matches ? "dark" : "light");
    };
    system.addEventListener("change", follow);
    return () => system.removeEventListener("change", follow);
  }, []);

  function apply(next: Theme) {
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }

  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="theme"
      aria-label={`Switch to ${next} mode`}
      onClick={() => {
        localStorage.setItem("theme", next);
        apply(next);
      }}
    >
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24">
        {theme === "dark" ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </>
        ) : (
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        )}
      </svg>
    </button>
  );
}

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function Header({ ticker, go, turn }: { ticker: Ticker; go: (ticker: Ticker) => void; turn: Turn | null }) {
  return (
    <header className="top">
      <a className="logo" href="/">
        Earnings Brief
      </a>
      <nav className="tickers" aria-label="Companies">
        {COMPANIES.map((company) => (
          <a
            key={company.ticker}
            href={`/${company.ticker.toLowerCase()}`}
            title={company.name}
            aria-current={company.ticker === ticker ? "page" : undefined}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              go(company.ticker);
            }}
          >
            {company.ticker}
          </a>
        ))}
      </nav>
      <span className="status">
        {turn && (turn.savedOn ? `Saved run, ${day(turn.savedOn)}` : turn.status === "running" ? "Live" : "Live run")}
      </span>
      <ThemeButton />
    </header>
  );
}
