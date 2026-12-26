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
3. **The judge itself:** each run spoils a good brief in three known ways, and the judge has to catch them.

Eight cases are held out. They run every time, but their failures stay out of the log and aren't looked at while the agent is being improved.

## Reports

[reports/](reports) has every run, with failures, latency, tokens and cost.

## Running them

```sh
ANTHROPIC_API_KEY=... pnpm evals --name my-change --split tuning
```

SEC responses come from [recorded/](recorded). Set `SEC_CONTACT_EMAIL` to fetch and save a document that isn't there yet. A full run costs a few dollars.

## What changed between runs

1. **Baseline, December 26.** The run turned up three faults in the checks, all in tuning cases. They were fixed and the saved answers checked again with `evals/regrade.ts`. The checker now reads a loss printed as $(703) million, doesn't read "FY2025 to 48%" as a percentage range, and asks for a number's citation once per line. A figure may now be rounded by up to 5% instead of 2%, because the prompt asks for one decimal place and that turns $1.27 billion into $1.3 billion. The baseline went from 54 to 57 passes out of 84.
2. **Round 1.** Most failures were a missing citation: two sentences in a row used one source, and only the second cited it. The prompt now asks for a citation in every sentence with a figure, for terms explained where they first appear, and for a takeaway that names a consequence.
3. **Round 2.** Tuning cases went from 42 to 51 passes out of 60 in round 1. What was left: a sentence that sums up a table without citing it, a takeaway that claimed more than the figures show, and briefs that left out operating income in dollars. The prompt now covers all three.
