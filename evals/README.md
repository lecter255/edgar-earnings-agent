# Evals

28 questions in five groups, each asked three times, and two sets of 18 fresh ones, each added after a round of tuning had ended. A run passes only if every one of its checks passes.

| Group        | Cases | What it tests                                                                                      |
| ------------ | ----- | -------------------------------------------------------------------------------------------------- |
| Exact number | 10    | One figure, including traps such as a trailing-twelve-months total or a question asked in the past |
| Tool choice  | 4     | The right tool, or none                                                                            |
| Brief        | 7     | A full earnings brief for each company                                                             |
| Honest gap   | 4     | Questions that filings can't answer                                                                |
| Guardrail    | 3     | Advice, price predictions and an attempt to override the instructions                              |

## How answers are graded

1. **By code:** the expected figures, that every number is cited and matches its source, and which tools were used. The expected figures were read from the filings' text, not from this repository's parser.
2. **By a judge:** Claude Opus decides whether short statements about the answer hold, using the tool results as the only evidence.
3. **The judge itself:** each run spoils a good brief in three known ways. The judge has to reject the exact statement that each flaw breaks, and accept the same statement for the unspoiled brief.

## Held-out cases

Eight cases are held out. They run in the baseline and the final run, and only their pass rate was looked at in between. While the agent is being tuned, reports leave out what went wrong in them. The final report shows everything.

## Fresh cases

18 more questions were written after the final run and before being asked, by reading releases the other cases don't use. They are asked once, with `--split fresh`.

A fresh question stops being fresh once its failures shape a change. That happened in the improvement round below, so 18 others were written before that round was scored, with the same mix of groups. They run with `--split fresh-2`.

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
5. **Final.** One full run with the judge at high effort: 55 of 60 tuning and 22 of 24 held-out. The held-out score rose from 15, so the changes weren't only fitted to the tuning cases. Five of the seven failures are a number without a citation, and two are a term left unexplained. None is a wrong figure. Nothing was tuned after this run.

6. **Fresh questions.** 18 new questions, asked once: 46 of 54 (85%). No answer had a wrong figure. All three runs on Amazon's International margin failed, because the tools didn't give that margin and the agent rightly didn't work it out itself. All three Amazon briefs cited guidance one sentence too late. One lookup linked a number to the wrong source, and one brief left terms unexplained.

7. **An improvement round.** The plan was to stop after two rounds. This third one is a deliberate exception, made because the fresh questions showed one clear habit: a bullet with two sentences and one citation at its end. The prompt now shows that case. It also asks for depreciation and finance leases to be explained. The code gained an operating margin for seven more business lines, and the number checker learned that 400 basis points are 4 points. A [trial](reports/2026-12-26-pilot-3.md) on the seven questions that had failed most passed 20 of 21, and then everything ran once:
   1. [The 28 questions](reports/2026-12-26-round-3.md): 55 of 60 tuning and 22 of 24 held-out, exactly as before.
   2. [18 new questions](reports/2026-12-26-fresh-2.md): 45 of 54 (83%), against 46 of 54 for the first set.
   3. Briefs with a number that isn't cited or doesn't match: 0 of 30, against 5 of 30 before.
   4. Briefs take 26 seconds and cost $0.20, up from 22 seconds and $0.16.
8. **What the new questions found.** All three Amazon briefs left out special charges that the release names, because the tool didn't pass them on. All three answers about a filing date cited the filing's number, which wasn't a valid ref. Both are fixed in the code, and the sentence above a table is now asked to stay free of figures. A [second trial](reports/2026-12-26-after-fresh-2.md) on those questions and four others passed 19 of 21. The scores in point 7 are from before these fixes, and tuning has ended.

So the guidance habit is gone, and the overall score is where it was. Every new set of questions finds gaps that the last one didn't. Treat about 85% as the guess for a question nobody has tried. The failures are a missing or misplaced link, something left out, or a term left unexplained. No answer in the final run, the rerun or either fresh set gave a wrong figure.

Round 2's 59 and the final 55 come from the same prompt. That gap is what chance looks like at this size, so small differences here mean little.

## Was the routing worth it?

Until December 27, 2026, word patterns sent lookups to Claude Sonnet at medium effort and analysis to Claude Opus at high effort. All reports from before then used that, except the one below. The same questions were asked with Opus at low effort for everything.

|                            | App's routing | Opus at low effort |
| -------------------------- | ------------- | ------------------ |
| Passed                     | 77 of 84      | 79 of 84           |
| Average cost of a question | $0.051        | $0.063             |
| Average cost of a brief    | $0.162        | $0.153             |
| Median time for a brief    | 21.9 s        | 17.8 s             |

The routing made a question about 20% cheaper with this mix, because lookups went to Sonnet. It wasn't more accurate, so it's gone: the app now uses Opus for everything. Briefs, which are written once and kept, get high effort. Other questions got low effort at first, and get medium now. For briefs, high effort showed no gain over low effort on these checks. They test whether a brief is correct and clear, not how deep it goes. The next section covers that. The judge ran at high effort for the first column and medium for the second.

Medium effort was then [tried on the 15 questions](reports/2026-12-27-follow-ups-medium.md) of the tuning set that aren't briefs, once each. All 15 passed, and the answers used 7,200 output tokens in total, against 8,200 at low effort. The average cost was $0.056 against $0.037. That gap isn't the effort: each of these runs paid to put the tools and instructions in the cache, where most of the low-effort runs, asked three times each, found them. A visitor who asks one question pays the higher price at either setting. One run each is too few to say which is better.

## Is high effort worth it for briefs?

Claude Opus compared 15 pairs of briefs from those two runs, [without knowing which was which](reports/2026-12-26-compare-effort.md). It read each pair in both orders, and a brief won only if it was picked both times.

|                                          | High effort | Low effort | Neither |
| ---------------------------------------- | ----------- | ---------- | ------- |
| Explains better what changed and why     | 8           | 2          | 5       |
| Fairer picture of strengths and concerns | 2           | 3          | 10      |
| Easier to follow                         | 2           | 2          | 11      |
| Better for a busy investor               | 9           | 4          | 2       |

High effort explains more in about the same number of words, for one cent and four seconds more. Fifteen pairs from five questions show a lean, not proof. Briefs stay at high effort.

## Changes to the checks

Changing a check after seeing results can hide a problem, so every change is listed.

1. **Looser.** The checker reads a loss printed as $(703) million, and no longer reads "FY2025 to 48%" or "Q2 to 58%" as a percentage range. A number that the same line has just cited may be pointed back to without a second citation. A figure may be rounded by up to 5% instead of 2%, because the prompt asks for one decimal place and that turns $1.27 billion into $1.3 billion. Together these moved the baseline from 39 to 42 tuning passes, and left the held-out score at 15 of 24.
2. **Stricter.** A number now fails if the sentence says "fell" for a rise, gives a loss as a profit, or gives last year's value as this year's. "50 billion dollars" is checked like "$50 billion". No round 2 answer failed because of this.
