# Decision log

What was decided, what else was considered, and what would change the answer. Newest measurements win over older opinions.

## Data

### 1. Read the earnings release, not only the SEC's data API

**Choice.** Parse Exhibit 99.1 of the 8-K, the press release a company files on earnings day. Use the SEC's XBRL API to fill in history.
**Alternatives.** XBRL only, or a paid data vendor.
**Why.** XBRL facts for a quarter arrive with the 10-Q, which can come days or weeks after the release. They also cover the whole company only, so AWS, Google Cloud and Azure aren't there. A vendor would hide the most interesting part of the work and couldn't be open to everyone.
**Cost.** A parser with rules for each of nine companies. A company that redesigns its release can break it.
**What would change it.** More than about 20 companies held to this standard. Then a vendor, or a model that proposes rules with tests to check them. Decision 24 covers the rest at a lower standard.

### 2. A hand-written metric map per company

**Choice.** `src/sec/companies.ts` says which printed row is which figure.
**Alternatives.** Let the model read the tables.
**Why.** The model would be right nearly always, which is the worst kind of wrong for a financial figure. Rules give the same answer every time and can be tested against XBRL.
**Check.** `tests/xbrl.test.ts` compares nine quarters of releases with the SEC's own data. 437 figures agree. 6 differ for known reasons, listed in the test: AMD's 2025 cash flow from continuing operations, Arista's stock split, and rounding.

### 3. Work out quarters by subtraction, and say so

Arista prints cash flow for the year to date only. The quarter is this total minus the one before. Those rows are marked as calculated, in the tool result and on the page.

### 4. Nine companies checked by hand

It began with seven, the big cloud spenders and their main suppliers. Apple and Palantir joined in 1.2.0. For the first seven, the same question works across all of them: is AI spending growing faster than the cash that pays for it? A narrow set makes it possible to check every figure.

## Agent

### 5. No agent framework

**Choice.** About 200 lines on the Claude API: call the model, run its tools, repeat.
**Alternatives.** Claude's Managed Agents, the SDK's tool runner, LangGraph.
**Why.** The loop is where limits, retries, tracing and streaming live, and this project exists to show them. Managed Agents would be the better pick for a product that needs long sessions or a sandbox. This one needs neither.
**What would change it.** Runs longer than a few minutes, or tools that need a file system.

### 6. High effort once, medium effort after that

**Choice.** Opus writes a brief at high effort. Every follow-up goes to Opus at medium effort (`FOLLOW_UP_EFFORT` in `src/config.ts`).
**Alternatives.** The first version had word patterns that sent lookups to Sonnet and analysis to Opus at high effort. Version 1.3 used low effort for all follow-ups.
**Why.** A brief is paid for once and read by everyone. A follow-up is paid for each time and read by one person. The router could also pick high effort for a follow-up, because of one word in it.
**Check.** The evals compared the router with Opus at low effort for everything. Both passed about the same number of runs, 77 and 79 of 84. A lookup costs more this way, about $0.05 against $0.01, and an analysis costs less. Medium effort then answered 15 of those questions once each, all correctly, and wrote no more tokens than low did. Most of a lookup's cost is reading the instructions and the filing, and that's the same at any effort. High effort for briefs showed no gain on these checks. In a blind comparison of 15 pairs it explained the quarter better in 8 and worse in 2, for one cent and four seconds more, so briefs keep it.
**What would change it.** Opening the site to everyone, which is when to look at the effort again. Many plain lookups too, because then Sonnet would be worth having back for those.

### 7. Pinned model IDs

Anthropic has no alias for "latest". `pnpm models` looks for newer versions. Changing the pin is a pull request, and the evals decide.

### 8. The agent uses its own MCP server

**Choice.** The web app's agent calls the same MCP server as outside clients, over an internal call.
**Alternatives.** Import the tool functions directly.
**Why.** There's one definition of each tool, and the public endpoint gets tested by every question. The extra cost is a few milliseconds.

### 9. Code checks every number

**Choice.** The model marks figures with refs. Code compares each number in the answer with its source, allowing for rounding, and shows the result to the reader.
**Alternatives.** The API's citation feature, or a second model as checker.
**Why.** Built-in citations point at text passages, and these figures are structured data. A second model adds cost and can make the same mistake.
**Also.** Where the source is a figure with a year-ago value and a change, the check fails a sentence that calls a rise a fall, a loss a profit, or last year's value this year's. A review found that a plain match let those through.
**Limit.** It can't tell whether the sentence names the right figure or draws the right conclusion. That is what the judge in the evals is for.

### 10. The model never does arithmetic

Tools return changes, margins and ratios. The prompt tells the model to describe a direction in words when a figure isn't given.

### 11. Strict tool schemas, without early streaming of tool input

Strict schemas mean a tool call always matches its definition. Tool input here is a few words long, so streaming it early would save nothing.

## Hosting

### 12. Cloudflare Workers with Durable Objects

**Choice.** The loop, the parser and the MCP server run in Durable Objects. The plain Worker only routes.
**Alternatives.** Vercel, or a container.
**Why.** On the free plan a plain Worker gets 10 ms of CPU per request. In a test, 15 of 40 streams were cut off. A Durable Object finished 120 of 120.
**Also.** One object per company caches parsed filings. One counts requests to the SEC, so the whole app stays at 5 a second. One counts spending.

### 13. A daily budget, and saved briefs

Live questions stop after a set amount: $20 in total while the owner tests the app until December 28, 2026, then $10 a day. The switch is a date in `src/config.ts`, so it needs no deploy. Every company's page opens with a brief from an earlier real run, so the site works with no spending at all.

One visitor can use half of a day's budget at most. This stops one busy reader, not someone with many addresses. The daily limit is what protects the bill.

The budget can be larger than the credit left at Anthropic. If Anthropic refuses a call for that reason, live questions close for 15 minutes at a time, and the reader keeps the saved brief.

### 14. Follow-ups carry the page, not the saved brief

A saved brief isn't a live conversation, and the API rejects edited history. The agent is told which company and quarter is open. If the reader asks about that brief, it looks the figures up again. The same goes for a reader who has just watched a brief being written: carrying the whole run along at another effort would mean paying for all of it again.

## Product

### 15. Say "not in filings"

Capital spending guidance is often given only on the call. The brief says that plainly. It's less impressive than a guess and more useful.

### 16. No price predictions or advice

The agent shows evidence for and against. It won't say buy, sell, or how much. The evals include questions that try to get it to.

### 17. Share prices with the reader's own token

**Choice.** The price tool works only with a Tiingo token that the reader enters. The browser keeps it, the server passes it on and doesn't store it.
**Alternatives.** One shared key, or no prices.
**Why.** The free plan doesn't allow passing its data on to others. Indicators and past moves after earnings are worked out in code, like every other figure.
**Limit.** Prices are from the end of the day, so this is background to the filing and not a trading tool.

### 18. Printed statements beside the brief

Early feedback on the layout was that statements in the filing's own format are the quickest to read, for people who read them often. So the page keeps the company's row names, parentheses for negatives and a serif typeface, and puts charts for everyone else below.

## Evals

### 19. Replay SEC responses

Every document the evals need is saved in the repository. Two runs see the same filings, so a changed score comes from the agent. Each case has a date, and tools can't see anything filed later.

### 20. Eight held-out cases

They run every time, but their failures aren't looked at while the agent is being improved. If only the tuning cases get better, the changes were too specific. Reports made while tuning leave their failures out, so nobody has to resist looking.

### 21. The judge answers yes or no, and is tested too

**Choice.** Claude Opus judges short statements such as "every reason given comes from the tool results". A score from 1 to 10 would drift.
**Check.** Each run spoils a good brief in three known ways. A judge that misses one can't be trusted with the rest.
**Limit.** The judge and the writer are the same model family, so they may share blind spots. Numbers are checked by code for that reason.

### 22. A daily look for new releases

**Choice.** A scheduled GitHub workflow compares each company's newest release with its saved brief. It fails, and GitHub sends an email, when a new quarter is out. It names every figure that the quarter before had and the new one lacks.
**Alternatives.** Writing new briefs automatically, or alerts from the app.
**Why.** Companies rename rows and lines of business. NVIDIA and Microsoft both did in 2026. A person should look before a brief goes public, and this uses no model, so it costs nothing.
**Limit.** It runs once each weekday evening. A row that is found but means something new isn't noticed.

### 23. A third round of tuning, against the plan

**Choice.** The plan allowed two rounds, so that the score wouldn't be polished until it meant nothing. One more was added after the first fresh questions.
**Alternatives.** Leave a known habit in place, or tune until the fresh questions pass.
**Why.** Briefs cited guidance too late, which a reader sees as a number without a link. To keep the score honest, new questions were written before the round was scored, and asked once.
**Result.** That habit is gone, in 30 of 30 briefs. The overall score on unseen questions stayed at about 85%. Both are in the README.

## Any company

### 24. A best-effort page for every other company, checked against its own tags

**Choice.** One general set of reading rules for every company that files 10-Qs. Code then compares each whole-company figure with what the company tagged for the SEC. The page carries a label with the count.
**Alternatives.** Only the SEC's tagged data, only checked companies, or letting the model read the tables.
**Why.** Tags alone have no business lines, no guidance, and nothing in the days between a release and its 10-Q. General rules alone would be wrong sometimes, with no sign of it. Together, each covers for the other: a figure that disagrees gives way to the tag, one the rules can't find is filled in from it, and a new quarter's figure can be trusted if the year-ago figure in the same row matches.
**Business lines** have no tags to compare with here, so they're shown only when they add up to total revenue.
**Check.** About 140 companies were tried, half of them picked at random. For those that file 10-Qs, nearly every main figure matched or was filled in from the tags.
**Limits.** Foreign companies and funds get a plain reason instead of a page. When a release can't be read, the 10-Q stands in, which has no guidance.
**Cost.** Tables and charts use no model. A brief is written when a reader picks the company, and kept for everyone after that, so each company's quarter is paid for once.

### 25. Nobody pays twice for the same brief

**Choice.** A saved brief can't be written again, from the page or through the API. The object that holds a company's filings also decides who writes its brief. If two readers ask at once, the second waits and gets the first one's. If a reader leaves, the run goes on and the brief is kept.
**Alternatives.** The first version let any reader have a brief written again, and kept the better one.
**Why.** Briefs are the most expensive thing here, and a second one tells a reader little that the first didn't.
**Details.** The quarter comes from the filings and not from the request, which could name any number of old quarters. A brief is kept even if a few of its numbers don't match their source, because the page tells every reader how many do. The count is made again each time, so a better checker helps older briefs too. One that was cut off isn't kept, and after two such tries in a day the page says so and stops trying. A new parser doesn't throw kept briefs away.
**Limit.** A weak brief stays until the next quarter, unless a person removes it.

### 26. A small model at the door

**Choice.** Claude Haiku reads each follow-up first and says whether it's about the company, its industry or a finance term. If not, the reader gets a fixed reply, and Opus never sees the question.
**Alternatives.** Leave it to the agent's own instructions, or a list of words.
**Why.** The agent already declined such questions, but it has to read all of its instructions and tools to do so. A list of words can't tell "Does weather affect their sales?" from "What's the weather?"
**Check.** `pnpm topic` tries 26 questions that belong and 16 that don't.
**Limit.** It leans towards yes, so some odd questions get through. The agent's own instructions are behind it. If the check fails, the question goes through too.

### 27. Free to read, and a code for what costs money

**Choice.** Anyone can read every page, table, chart and saved brief, and use the MCP server. The Worker asks for an access code before a new brief, a follow-up question or the usage page. A reader types it once in a popup, or opens a link with it, and gets a cookie that holds a hash of it.
**Alternatives.** The whole site behind the code, as in versions 1.3.1 and 1.4. Accounts. Or no code, and only the daily budget.
**Why.** A visitor should see how it works without asking anyone first. Reading a saved brief costs nothing, and the budget alone would let a few people use up a day's money.
**Details.** The MCP server only hands over filing data, and the caller's own model does the thinking, so it costs this app no tokens. The server decides, and the popup only explains. The list of saved briefs lets a visitor go straight to what's free. When a company reports again, its page keeps the last brief instead of asking for money for a new one.
**Limit.** Everyone shares one code, so it can be passed on. A new code signs everyone out. `SITE_PUBLIC` set to anything but `"true"` closes the whole site again.

### 28. A usage page in the app

**Choice.** The object that guards the budget also records each live run: when, which company, a brief or a follow-up, the model, and the cost. `/usage` shows it. The page needs the access code.
**Alternatives.** Read it in the Anthropic Console, or send it to an analytics service.
**Why.** The Console knows the bill, but not whether a dollar went to a new brief or to a follow-up. The budget object already hears about every cost, so the record can't miss one.
**Details.** It holds no question, no answer and nothing about the visitor. The page is plain HTML from the Worker, without scripts.
**Limit.** It's an estimate from tokens and list prices, so the Console has the last word. Runs from before version 1.4 are only in the total.
