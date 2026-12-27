# Earnings Brief

[![CI](https://github.com/lecter255/edgar-earnings-agent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/lecter255/edgar-earnings-agent/actions/workflows/ci.yml)

An agent that reads a company's SEC filings and writes a one-page earnings brief. Every number links to the row of the filing it came from. Nine companies in the AI spending cycle have been checked by hand: Microsoft, Alphabet, Amazon, Meta, NVIDIA, AMD, Arista, Apple and Palantir. Any other company that files quarterly reports with the SEC works too, as a best effort.

**The site: [earnings.derekxie.com](https://earnings.derekxie.com).** Every saved brief is free to read, and so are the tables and charts of any other company. What costs money needs an access code: a brief nobody has asked for yet, and follow-up questions. So does `/usage`, which shows the owner what live runs cost. You can also [run it yourself](#run-it-yourself).

Derek Xie directed this project and made the product decisions. It was built with Claude Code.

## How it works

```mermaid
flowchart LR
  page[Web page<br/>React] -- question --> conversation[Conversation<br/>agent loop]
  conversation -- streamed events --> page
  conversation <-- messages --> claude[Claude API]
  conversation -- MCP --> server[MCP server<br/>4 tools]
  other[Your MCP client] -- MCP --> server
  server --> company[Company filings<br/>parser and cache]
  company -- 5 requests a second --> sec[SEC EDGAR]
```

1. **Tools.** An MCP server with four read-only tools: find filings, read an earnings release, get a metric over time, and read a section of a 10-K or 10-Q. A fifth reads share prices for people who bring their own token. The web app's agent and outside clients use the same server.
2. **Parser.** Earnings releases are HTML tables made for people. The parser reads the figures, works out missing quarters from year-to-date totals, and computes changes, margins and free cash flow. The model never does arithmetic.
3. **Any other company.** The nine have reading rules of their own. The rest share one general set, and code compares each whole-company figure with what the company itself tagged for the SEC. A figure that disagrees is replaced by the tagged one, one with nothing to compare is marked, and a missing one is shown as missing. The page says how many matched.
4. **Agent loop.** Written directly on the Claude API, without a framework. The latest Claude Opus writes a brief at high effort, once for each company and quarter, and every later reader gets the same one. Follow-up questions go to Opus at medium effort. Before that, the latest Claude Haiku turns away questions that have nothing to do with the company, for a small part of a cent. Runs have limits on tool rounds, time and cost.
5. **Citations.** The model marks each figure with the ref the tool gave it. Code then checks every number in the answer against that source, and the page turns it into a link to the printed row.
6. **Hosting.** Cloudflare Workers. The loop, the parser and the MCP server run in Durable Objects.

[docs/decisions.md](docs/decisions.md) explains why, with the alternatives. [evals/README.md](evals/README.md) covers how it's tested.

## Use the tools from your own MCP client

The MCP server allows 30 requests a minute. It needs the access code too, so add `--header "x-access-key: YOUR_CODE"` to this command.

```sh
claude mcp add --transport http earnings-brief https://earnings.derekxie.com/mcp
```

Then ask something like "Compare capital spending at Amazon and Microsoft over the last six quarters."

| Tool | What it gives |
|---|---|
| `get_earnings_release` | One quarter's figures, segments, changes, margins and guidance, each with a ref and a link |
| `get_financial_series` | One metric over up to 12 quarters |
| `get_filing_section` | Text from a 10-K or 10-Q, such as management's discussion or risk factors |
| `find_filings` | A list of filings with dates and links |
| `get_market_context` | Share price, indicators and past moves after earnings. Listed only when you send your own [Tiingo](https://www.tiingo.com/) token |

To turn on the last one, add `--header "x-tiingo-token: YOUR_TOKEN"` to the command. The free plan's data is for personal use, so everyone brings their own. The token is passed on to Tiingo and never stored.

## How well does it work?

28 questions, three runs each. A run passes only if every check on it passes: the right figures, every number cited and matching, the right tools, and a judge's yes on each statement about the writing. Eight questions were held out, so their failures weren't looked at while the prompt was tuned.

| | Baseline | Final |
|---|---|---|
| 20 tuning questions | 42 of 60 (70%) | 55 of 60 (92%) |
| 8 held-out questions | 15 of 24 (63%) | 22 of 24 (92%) |

No final run got a figure wrong. Five of the seven failures were a number without a citation, and two were a term the judge found unexplained.

After tuning had ended, 18 fresh questions were written and asked once. 46 of 54 runs passed (85%). They showed that briefs often cited guidance one sentence too late, so one more round fixed that, and 18 newer questions were asked once:

| | Before | After |
|---|---|---|
| The 28 questions above | 77 of 84 (92%) | 77 of 84 (92%) |
| 18 questions it had never seen, a new set each time | 46 of 54 (85%) | 45 of 54 (83%) |
| Briefs with a number that isn't cited or doesn't match | 5 of 30 | 0 of 30 |

The round fixed what it was meant to fix. The overall score didn't move, because new questions find new gaps. Two of those are fixed since: the agent now gets the one-time charges that a release calls out, and can cite a filing in a list. So expect about 5 in 6 answers to pass every check, and the usual failure to be a missing link and not a wrong figure. No run in either set got a figure wrong.

A full brief takes about 26 seconds and costs about $0.20.

These scores are from before December 27, when all follow-ups moved to Opus, first at low effort and then at medium. Until then, lookups went to Claude Sonnet and analysis to Opus at high effort. Low effort for everything passed 79 of 84 on the same 28 questions. Medium was only tried on 15 of them, once each, and passed all 15. A lookup takes about 4 seconds and costs about $0.05, and a question that needs explaining costs about $0.10.

All of these questions are about the first seven companies. Apple, Palantir and the best-effort companies came later and haven't been through the evals. Their figures are tested against the SEC's data.

[evals/](evals/README.md) has the method, every failure and what changed between runs.

## Run it yourself

You need Node 22, pnpm, a [Claude API key](https://platform.claude.com/), and an email address for the SEC, which asks automated clients to say who they are.

```sh
pnpm install
printf 'ANTHROPIC_API_KEY=...\nSEC_CONTACT_EMAIL=...\nSITE_ACCESS_KEY=pick-any-code\n' > .dev.vars
pnpm build && pnpm dev
```

`pnpm check` runs the linter, the type checker and the tests. The tests replay saved SEC responses, so they need no key and no network.

## What it doesn't do

1. It has no analyst estimates, so it can't say whether a company beat them.
2. Guidance given only on an earnings call isn't filed with the SEC. The brief says so instead of guessing.
3. It can still be wrong. The citation check proves that a number matches its source, not that the sentence around it is right.
4. For a company outside the nine, a page can lack a table or a line of business, because every company lays out its release differently. Foreign companies that report on Form 6-K or 20-F, and funds, have no page.
5. It isn't financial advice, and it won't say what to buy.

## License

[MIT](LICENSE)
