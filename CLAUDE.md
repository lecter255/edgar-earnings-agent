# Earnings Brief

An agent that writes earnings briefs from SEC filings, with every number linked to its source. README.md has the architecture, docs/decisions.md the reasons.

## Commands

- `pnpm check`: lint, types and tests. It has to pass before every push. Needs no network.
- `pnpm build && pnpm dev`: the app at localhost:8787. `.dev.vars` holds `ANTHROPIC_API_KEY`, `SEC_CONTACT_EMAIL` and `SITE_ACCESS_KEY` (any code).
- `pnpm evals --name x --split tuning`: costs money. In GitHub, start the Evals workflow.
- `pnpm topic`: tries the check that turns away unrelated questions. Costs about a cent.
- `pnpm demos MSFT`: writes the saved brief a company's page opens with.
- `pnpm releases`: looks for new earnings releases and missing figures. Runs every weekday in GitHub.
- `pnpm record`: saves SEC responses that tests and evals replay.

## Rules

1. The model never does arithmetic. A new derived figure goes in `src/sec/figures.ts`.
2. Every value a parser returns carries the cell it came from. `tests/filing.test.ts` follows each one back.
3. `src/sec/companies.ts` has the rules for the nine checked companies, and `src/sec/general.ts` those for all others. A figure read with general rules has to pass `src/sec/checks.ts` before anyone sees it.
4. When a parser changes, raise `PARSER` in `src/sec/edgar.ts`, or production keeps its cached results.
5. Don't look at failures in held-out eval cases while improving the agent.
6. The SEC contact address and API keys never go in the repository, in logs or in a message to anyone but the SEC.
7. Work that takes CPU runs in a Durable Object. A plain Worker gets 10 ms.
8. Reading is free for everyone. So is `/mcp`, whose caller pays for the model. Live runs and `/usage` need the access code, and so must anything new that costs money (`needsCode` in `src/worker/lock.ts`). The code is the Actions secret `SITE_ACCESS_KEY`, and never goes in the repository or a log. `SITE_PUBLIC` set to `"false"` in `wrangler.jsonc` closes the whole site.
9. Before anyone may ask without the code, look again at `FOLLOW_UP_EFFORT` in `src/config.ts`.
10. Merging to main deploys, after CI passes on that commit.
