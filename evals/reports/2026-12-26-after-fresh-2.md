# after-fresh-2, 2026-12-26

The app's own routing. Models: `claude-opus-5-6` and `claude-sonnet-5-6`. Judge: `claude-opus-5-6, high effort`. 7 cases, 3 runs each.

A run passes only if every one of its checks passes. 193 of 195 single checks passed.

| Group        | Tuning cases       | Held-out cases |
| ------------ | ------------------ | -------------- |
| exact number | 3 of 3 (100%)      | –              |
| tool choice  | 8 of 9 (89%)       | –              |
| brief        | 8 of 9 (89%)       | –              |
| **All**      | **19 of 21 (90%)** | **–**          |
| 95% range    | 71% to 97%         | –              |

The range treats every run as independent. Three runs of one question aren't quite, so the real one is a little wider.

| Setup                            | Runs | Pass           | Until first words, median | Total, median | Total, 90th percentile | Tool calls, median | Cost, average |
| -------------------------------- | ---- | -------------- | ------------------------- | ------------- | ---------------------- | ------------------ | ------------- |
| Claude Opus 5.6, high effort     | 9    | 8 of 9 (89%)   | 22.3 s                    | 26.7 s        | 32.1 s                 | 10                 | $0.252        |
| Claude Sonnet 5.6, medium effort | 12   | 11 of 12 (92%) | 4.0 s                     | 4.0 s         | 5.5 s                  | 1                  | $0.013        |

Tokens: 166 new input, 599,629 read from cache, 342,244 written to cache, 37,772 output. Cost: $2.43 for the agent and $1.51 for the judge.
SEC responses are replayed from disk, so tool time is shorter than in the live app.

## Can the judge be trusted?

Not checked in this run.

## Cases

| Case                           | Question                                                                                             | Passed |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- | ------ |
| amzn-quarter-not-trailing      | What was Amazon's free cash flow in just the second quarter of 2025, not the trailing twelve months? | 3 of 3 |
| azure-trend                    | Show Azure's growth rate for each of the last six quarters.                                          | 2 of 3 |
| brief-msft                     | Write an earnings brief for Microsoft's latest quarter.                                              | 3 of 3 |
| brief-googl                    | Write an earnings brief for Alphabet's Q3 2025.                                                      | 3 of 3 |
| fresh2-nvda-data-center-series | List NVIDIA's data center revenue for each of the last four quarters.                                | 3 of 3 |
| fresh2-msft-annual-report      | On what date did Microsoft file its most recent annual report?                                       | 3 of 3 |
| fresh2-brief-amzn              | Write an earnings brief for Amazon's Q4 2025.                                                        | 2 of 3 |

## Failures

### azure-trend, run 2

1. every number cited and matching: 39% to 40%: no citation; 39% to 40%: no citation

### fresh2-brief-amzn, run 2

1. every number cited and matching: AMZN.2025Q4
