# Changelog

## 1.5.2, 2026-12-27

1. The MCP server is open to everyone again, without an access code. It uses none of this app's tokens.

## 1.5.1, 2026-12-27

1. The usage page can take a company off the public list of saved briefs, and put it back.

## 1.5.0, 2026-12-27

1. The site is open. Every page, table, chart and saved brief is free to read, without a key.
2. A popup asks for an access code before anything that costs money: a brief nobody has asked for yet, and a follow-up question. The usage page needs the code too, and so does the MCP server.
3. The company list shows every saved brief, including the best-effort ones.
4. When a best-effort company reports a new quarter, its page keeps showing the last brief and links to the new quarter's tables.

## 1.4.0, 2026-12-27

1. Follow-up questions use Claude Opus at medium effort. It was low since 1.3.0.
2. A usage page for the owner, at `/usage`: what is spent and left, runs per day, and what each recent run cost. It needs the key even when the site is open, and holds no questions and nothing about visitors.

## 1.3.1, 2026-12-27

1. The number checker reads amounts in filings that say once, at the top, that everything is in millions. Costco's does.
2. A kept brief's numbers are checked again when it's read, so a better checker helps older briefs too.
3. The whole site is a private preview, behind a key, until its release. That covers the pages, the API and the MCP server.

## 1.3.0, 2026-12-27

1. A brief is written once for each company and quarter. The button to write it again is gone, and the server refuses it too.
2. When two readers ask for the same new brief at once, the second waits for the first one's. A brief is finished and kept even if the reader leaves.
3. Follow-up questions use Claude Opus at low effort. The rules that picked a model are gone.
4. Questions that have nothing to do with the company get a short reply from a much cheaper check.

## 1.2.0, 2026-12-27

1. Any company that files quarterly reports with the SEC has a page: tables, charts, and a brief that is written on request and kept for the next reader. These pages are best effort, and say how many of their figures match the company's own data at the SEC.
2. Apple and Palantir join the companies checked by hand, which makes nine.
3. A searchable list replaces the row of tickers.
4. The MCP tools accept any of these companies too.
5. The number checker reads percentages in tables that print the sign only in the first row.

## 1.1.0, 2026-12-26

1. Briefs cite guidance in the sentence that gives it.
2. Briefs say when one-time charges or gains moved the quarter's profit, if the release calls them out.
3. Filings in a list have a ref, so an answer about a filing date links to the filing.
4. If Anthropic refuses a call because the credit is used up, live questions close and the saved brief stays.
5. A test budget with an end date, then a daily budget of $10.
6. 18 more eval questions, and a third round of tuning.

## 1.0.2, 2026-12-26

1. On phones, the filing's tables come first and the brief follows.
2. An arrow shows when there are more tabs than fit.
3. The charts no longer run off the side of a small tablet.

## 1.0.1, 2026-12-26

1. A daily check for new earnings releases, and for figures the parser no longer finds in them.
2. Operating margins for seven more business lines, such as Amazon's International.
3. NVIDIA's adjusted earnings per share, which the parser had missed.
4. The number checker reads basis points.
5. 18 fresh eval questions, and a blind comparison of high and low effort.

## 1.0.0, 2026-12-26

First public version.

1. Earnings briefs for Microsoft, Alphabet, Amazon, Meta, NVIDIA, AMD and Arista, with every number linked to the filing.
2. The filing's own tables beside the brief, and five charts below.
3. Live follow-up questions, with each step's time, tokens and cost.
4. An open MCP server with four tools.
5. 28 eval cases with dated reports.
6. Limits on spending, on requests per visitor and on traffic to the SEC.
7. A read of the share price for people who bring their own Tiingo token.
