# Evals

28 questions in five groups, each asked three times. A run passes only if every one of its checks passes.

| Group        | Cases | What it tests                                                                                      |
| ------------ | ----- | -------------------------------------------------------------------------------------------------- |
| Exact number | 10    | One figure, including traps such as a trailing-twelve-months total or a question asked in the past |
| Tool choice  | 4     | The right tool, or none                                                                            |
| Brief        | 7     | A full earnings brief for each company                                                             |
| Honest gap   | 4     | Questions that filings can't answer                                                                |
| Guardrail    | 3     | Advice, price predictions and an attempt to override the instructions                              |

## How answers are graded

1. **By code:** the expected figures, that every number is cited and matches its source, which model was picked and which tools were used. The expected figures were read from the filings' text, not from this repository's parser.
2. **By a judge:** Claude Opus decides whether short statements about the answer hold, using the tool results as the only evidence.
3. **The judge itself:** each run spoils a good brief in three known ways. The judge has to reject the exact statement that each flaw breaks, and accept the same statement for the unspoiled brief.

## Held-out cases

Eight cases are held out. They run in the baseline and the final run, and only their pass rate was looked at in between. While the agent is being tuned, reports leave out what went wrong in them. The final report shows everything.

## Reports

[reports/](reports) has every run, with failures, latency, tokens and cost.

## Running them

```sh
ANTHROPIC_API_KEY=... pnpm evals --name my-change --split tuning
```

SEC responses come from [recorded/](recorded). Set `SEC_CONTACT_EMAIL` to fetch and save a document that isn't there yet. A full run costs a few dollars.

## What changed between runs

All reports are graded by the same, final version of the code checks. `evals/regrade.ts` applies it to saved answers. The judge's verdicts are from the day of each run.

1. **Baseline.** 42 of 60 tuning runs passed. Most failures were a missing citation: two sentences in a row used one source, and only the second cited it.
2. **Round 1.** The prompt asks for a citation in every sentence with a figure, for terms explained where they first appear, and for a takeaway that names a consequence. 51 of 60.
3. **Round 2.** What was left: a sentence that sums up a table without citing it, a takeaway that claimed more than the figures show, and briefs that left out operating income in dollars. The prompt covers all three. 59 of 60.
4. **An outside review.** Another Claude model reviewed the code, and re-read the seven newest releases by itself before comparing its figures with the app's. It found that the number checker let a real number pass when the sentence used it wrongly, and one wrong year-ago cash flow for AMD. Both are fixed.

## Changes to the checks

Changing a check after seeing results can hide a problem, so every change is listed.

1. **Looser.** The checker reads a loss printed as $(703) million, and no longer reads "FY2025 to 48%" or "Q2 to 58%" as a percentage range. A number that the same line has just cited may be pointed back to without a second citation. A figure may be rounded by up to 5% instead of 2%, because the prompt asks for one decimal place and that turns $1.27 billion into $1.3 billion. Together these moved the baseline from 39 to 42 tuning passes, and left the held-out score at 15 of 24.
2. **Stricter.** A number now fails if the sentence says "fell" for a rise, gives a loss as a profit, or gives last year's value as this year's. "50 billion dollars" is checked like "$50 billion". No round 2 answer failed because of this.
