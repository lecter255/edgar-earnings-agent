import type { ReactNode } from "react";
import type { Amount, Charts as ChartData } from "../../src/app/charts.ts";
import type { FilingView, TabId } from "../../src/app/filing.ts";
import { short } from "../../src/format.ts";

const usd = (value: number) => short(value, "USD").replace("-", "−");
const points = (value: number) => `${Number(value.toFixed(1))}%`;
/** Colors for business lines, largest first. */
const PARTS = ["c1", "c2", "c3", "c4", "c5", "c6", "n"];

/** Something in a chart that shows its exact value on hover, touch or keyboard focus. */
function Mark({ tip, className = "", ...rest }: { tip: string; className?: string; style?: React.CSSProperties }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: focus is how the keyboard gets the exact value
    <div className={`chart-mark ${className}`} role="img" tabIndex={0} aria-label={tip} data-tip={tip} {...rest} />
  );
}

function Card(props: {
  width: "full" | "wide" | "narrow";
  title: string;
  takeaway: string;
  link: string;
  open: () => void;
  children: ReactNode;
}) {
  return (
    <article className={`card ${props.width}`}>
      <h3>{props.title}</h3>
      <p>{props.takeaway}</p>
      {props.children}
      <button type="button" className="link" onClick={props.open}>
        {props.link}
      </button>
    </article>
  );
}

function Segments({ parts }: { parts: Amount[] }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return (
    <div className="segments">
      <div className="bar">
        {parts.map((part, i) => (
          <Mark
            key={part.name}
            tip={`${part.name}: ${part.label}, ${points((part.value / total) * 100)} of revenue`}
            className={PARTS[i]}
            style={{ flexGrow: part.value / total }}
          />
        ))}
      </div>
      <ul>
        {parts.map((part, i) => (
          <li key={part.name}>
            <i className={PARTS[i]} />
            <b>{part.label}</b>
            {part.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Each step starts where the last one ended. The axis goes below zero when more was spent than came in. */
function Waterfall({ cash }: { cash: NonNullable<ChartData["cash"]> }) {
  const { start, uses, left } = cash;
  let level = start.value;
  const steps = [
    { ...start, from: 0, to: start.value, color: start.value < 0 ? "c2" : "c1" },
    ...uses.map((use) => {
      const from = level;
      level -= use.value;
      return {
        ...use,
        label: usd(-use.value),
        from,
        to: level,
        color: use.name === "Capital expenditures" ? "c2" : "c3",
      };
    }),
    {
      ...left,
      name: left.value < 0 ? "Gap to fund" : "Left over",
      label: usd(left.value),
      from: 0,
      to: left.value,
      color: left.value < 0 ? "gap" : "c1",
    },
  ];
  const top = Math.max(0, ...steps.flatMap((s) => [s.from, s.to]));
  const bottom = Math.min(0, ...steps.flatMap((s) => [s.from, s.to]));
  const place = (value: number) => ((value - bottom) / (top - bottom)) * 100;
  return (
    <div className="waterfall" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((step) => {
        const high = place(Math.max(step.from, step.to));
        const low = place(Math.min(step.from, step.to));
        return (
          <div key={step.name}>
            <div className="plot">
              <span className="zero" style={{ bottom: `${place(0)}%` }} />
              <Mark
                tip={`${step.name}: ${step.label}`}
                className={step.color}
                style={{ bottom: `${low}%`, height: `${Math.max(high - low, 0.8)}%` }}
              />
              <b style={{ bottom: `${high}%` }}>{step.label}</b>
            </div>
            <span className="name">{SHORT[step.name] ?? step.name}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Names short enough to fit under a bar on a phone. */
const SHORT: Record<string, string> = {
  "Capital expenditures": "Capital spending",
  "Share repurchases": "Buybacks",
};

/** Whole squares that add up to 100, with the largest leftovers rounded up. */
function squares(shares: number[]): number[] {
  const whole = shares.map(Math.floor);
  const order = shares.map((share, i) => ({ i, rest: share - whole[i]! })).sort((a, b) => b.rest - a.rest);
  for (let k = 0; whole.reduce((a, b) => a + b, 0) < 100; k++) whole[order[k % order.length]!.i]!++;
  return whole;
}

function PerHundred({ per100 }: { per100: NonNullable<ChartData["per100"]> }) {
  const { operatingProfit, operatingExpenses, costOfRevenue } = per100;
  const lines = [
    { value: operatingProfit, color: "c1", name: operatingProfit < 0 ? "operating loss" : "operating profit" },
    { value: operatingExpenses, color: "c2", name: "running the company" },
    { value: costOfRevenue, color: "n", name: "delivering the products" },
  ];
  const legend = (
    <ul className="legend">
      {lines.map((line) => (
        <li key={line.name}>
          <i className={line.color} />
          <b>
            {line.value < 0 ? "−" : ""}${Math.abs(line.value).toFixed(operatingProfit < 0 ? 1 : 0)}
          </b>
          {line.name}
        </li>
      ))}
    </ul>
  );
  // In a loss the costs come to more than $100, which 100 squares can't show.
  if (operatingProfit < 0)
    return (
      <div className="loss">
        {lines.slice(1).map((line) => (
          <Mark
            key={line.name}
            tip={`${line.name}: $${line.value.toFixed(1)} of each $100`}
            className={line.color}
            style={{ width: `${Math.min(100, line.value)}%` }}
          />
        ))}
        {legend}
      </div>
    );
  const count = squares(lines.map((line) => line.value));
  return (
    <div className="hundred">
      <div
        className="dots"
        role="img"
        aria-label={`Of $100 of sales, ${lines.map((l) => `$${l.value.toFixed(1)} is ${l.name}`).join(", ")}`}
      >
        {lines.flatMap((line, i) =>
          Array.from({ length: count[i]! }, (_, k) => (
            <i key={`${line.color}-${k}`} className={line.color} title={`$${line.value.toFixed(1)} ${line.name}`} />
          )),
        )}
      </div>
      {legend}
    </div>
  );
}

function Growth({ series }: { series: ChartData["growth"]["points"] }) {
  const values = series.map((p) => p.percent);
  const top = Math.max(...values, 0) * 1.12;
  const bottom = Math.min(...values, 0) * 1.12;
  const x = (i: number) => (series.length === 1 ? 50 : (i / (series.length - 1)) * 100);
  const y = (value: number) => 100 - ((value - bottom) / (top - bottom || 1)) * 100;
  const line = series.map((p, i) => `${x(i)},${y(p.percent)}`).join(" ");
  // The first, the last and the year-ago quarter say enough. The rest have tooltips.
  const named = new Set([0, series.length - 5, series.length - 1]);
  return (
    <div className="line">
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
        <polygon points={`0,${y(0)} ${line} 100,${y(0)}`} />
        <polyline points={line} />
      </svg>
      {series.map((p, i) => (
        <div key={p.period} className="point" style={{ left: `${x(i)}%` }}>
          <Mark
            tip={`${p.period}: ${points(p.percent)}`}
            className={named.has(i) ? "dot" : "dot minor"}
            style={{ top: `${y(p.percent)}%` }}
          />
          {named.has(i) && (
            <>
              <b
                className={
                  i > 0 && series[i - 1]!.percent > p.percent + (top - bottom) / 5 && y(p.percent) < 85
                    ? "under"
                    : undefined
                }
                style={{ top: `${y(p.percent)}%` }}
              >
                {points(p.percent).replace("-", "−")}
              </b>
              <span>{shortPeriod(p.period)}</span>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

const shortPeriod = (period: string) => period.replace(/FY20(\d\d)/, "FY$1");

function Pairs({ quarters }: { quarters: ChartData["cashAgainstCapex"] }) {
  const top = Math.max(...quarters.flatMap((q) => [q.cash.value, q.capex.value]), 1);
  return (
    <>
      <div className="key">
        <span>
          <i className="c1" />
          Cash from operations
        </span>
        <span>
          <i className="c2" />
          Capital spending
        </span>
      </div>
      <div className="pairs">
        {quarters.map((q, i) => (
          <div key={q.period}>
            <div className="plot">
              {[q.cash, q.capex].map((bar, k) => (
                <div key={bar.name} className="slot">
                  {i === quarters.length - 1 && <b>{bar.label}</b>}
                  <Mark
                    tip={`${bar.name}, ${q.period}: ${bar.label}`}
                    className={k ? "c2" : "c1"}
                    style={{ height: `${(Math.max(bar.value, 0) / top) * 100}%` }}
                  />
                </div>
              ))}
            </div>
            <span className="name">{shortPeriod(q.period)}</span>
          </div>
        ))}
      </div>
    </>
  );
}

/** Sentences under the titles. They're worked out from the values, never written by the model. */
const say = {
  segments(parts: Amount[]) {
    const total = parts.reduce((sum, part) => sum + part.value, 0);
    const largest = parts.reduce((a, b) => (b.value > a.value ? b : a));
    return `${largest.name} brought in ${Math.round((largest.value / total) * 100)} of every 100 dollars.`;
  },
  cash({ start, uses }: NonNullable<ChartData["cash"]>) {
    const capex = uses.find((use) => use.name === "Capital expenditures");
    if (!capex || start.value <= 0) return "From cash the business made to what was left.";
    const share = capex.value / start.value;
    return share > 1
      ? `Capital spending was ${share.toFixed(1)} times the cash the business brought in.`
      : `Capital spending took ${Math.round(share * 100)} cents of every dollar the business brought in.`;
  },
  growth(series: ChartData["growth"]["points"]) {
    const now = series.at(-1)!;
    const before = series.at(-5);
    if (!before) return "Compared with a year earlier.";
    const gap = now.percent - before.percent;
    if (Math.abs(gap) < 1) return `${points(now.percent)} over the past year, about the same pace as a year ago.`;
    return `${points(now.percent)} over the past year. A year ago it was growing ${points(before.percent)}.`;
  },
  pairs(quarters: ChartData["cashAgainstCapex"]) {
    const covered = quarters.filter((q) => q.cash.value >= q.capex.value).length;
    if (covered === quarters.length) return "Cash coming in was more than capital spending in every quarter shown.";
    if (!covered) return "Capital spending was more than the cash coming in, in every quarter shown.";
    return `Cash coming in covered capital spending in ${covered} of these ${quarters.length} quarters.`;
  },
};

export function Charts({
  charts,
  filing,
  openTab,
}: {
  charts: ChartData;
  filing: FilingView;
  openTab: (tab: TabId) => void;
}) {
  const { segments, cash, per100, growth, cashAgainstCapex } = charts;
  const revenue = filing.tabs.find((tab) => tab.id === "key")?.rows[0]?.now;
  const parts = segments?.toSorted(
    (a, b) => Number(a.name === "Other") - Number(b.name === "Other") || b.value - a.value,
  );
  const missing = [
    !parts && "revenue by business line",
    !cash && "where the cash went",
    !per100 && "what it keeps from $100 of sales",
    growth.points.length < 2 && "growth over time",
    cashAgainstCapex.length < 2 && "cash against capital spending",
  ].filter(Boolean);
  return (
    <section className="charts" id="charts" aria-labelledby="charts-title">
      <h2 id="charts-title">The quarter in charts</h2>
      <p>The same filings, drawn. Every chart opens the table it came from.</p>
      <div className="cards">
        {parts && (
          <Card
            width="full"
            title={`Where the ${revenue} came from`}
            takeaway={say.segments(parts)}
            link="Segment results"
            open={() => openTab("segments")}
          >
            <Segments parts={parts} />
          </Card>
        )}
        {cash && (
          <Card
            width="wide"
            title="Where the cash went"
            takeaway={say.cash(cash)}
            link="Cash flow statement"
            open={() => openTab("cashflow")}
          >
            <Waterfall cash={cash} />
          </Card>
        )}
        {per100 && (
          <Card
            width="narrow"
            title="What it keeps from $100 of sales"
            takeaway={per100.operatingProfit < 0 ? "Costs came to more than sales." : "Each square is one dollar."}
            link="Income statement"
            open={() => openTab("income")}
          >
            <PerHundred per100={per100} />
          </Card>
        )}
        {growth.points.length > 1 && (
          <Card
            width="narrow"
            title={growth.title}
            takeaway={say.growth(growth.points)}
            link={growth.title === "Revenue growth" ? "Income statement" : "Segment results"}
            open={() => openTab(growth.title === "Revenue growth" ? "income" : "segments")}
          >
            <Growth series={growth.points} />
          </Card>
        )}
        {cashAgainstCapex.length > 1 && (
          <Card
            width="wide"
            title={filing.bestEffort ? "Does cash cover investment?" : "Can it afford the buildout?"}
            takeaway={say.pairs(cashAgainstCapex)}
            link="Cash flow statement"
            open={() => openTab("cashflow")}
          >
            <Pairs quarters={cashAgainstCapex} />
          </Card>
        )}
      </div>
      {missing.length > 0 && <p className="missing">Not enough in the filings to draw {missing.join(" or ")}.</p>}
    </section>
  );
}
