# agentic-fin-tracker

[![tests](https://github.com/joaquinganan/agentic-fin-tracker/actions/workflows/tests.yml/badge.svg)](https://github.com/joaquinganan/agentic-fin-tracker/actions/workflows/tests.yml)

A personal-finance tracker that reads the transaction alerts Dominican banks send by email (LAFISE, BANESCO,
BHD, BDI, POPULAR, Scotiabank, QIK, Banreservas), turns them into categorized transactions in Google Sheets, keeps a live Dashboard, and sends
a daily, a monthly and a yearly summary email. It runs on Google Apps Script, bound to the spreadsheet, with no servers or
paid services.

> **An AI-built system, quality-assured by a human.**
> Every line of code in this repository — the Apps Script system and the automated test suite — was written by
> AI (Anthropic's Claude) through conversation. **[Joaquín Gañán](https://github.com/joaquinganan)** did,
> essentially, everything a QA engineer does: defined what the system had to do, tested it against real data,
> found and documented the defects, decided what "fixed" meant, and verified every release.

### ▶ Demo (about a minute and a half)

<p align="center">
  <a href="https://joaquinganan.dev/demos/agentic-fin-tracker.html">
    <img src="docs/demo/agentic-fin-tracker-demo-poster.png" width="80%" alt="Watch the 90-second demo of Agentic Finance Tracker">
  </a>
</p>
<p align="center"><sub>
  <a href="https://joaquinganan.dev/demos/agentic-fin-tracker.html">Watch on joaquinganan.dev</a> ·
  <a href="docs/demo/agentic-fin-tracker-demo.mp4">MP4 in this repo</a> —
  all data is synthetic; every screen is a render of the real code (v1.1.71): the parser run, Setup Wizard, emails,
  broker paste dialog, Unrecognized and Start here — and the Dashboard and Holdings sheets, built by the tracker with its
  own formulas evaluated (Google Sheets can't be rendered outside Sheets).
</sub></p>

<p align="center">
  <img src="docs/images/daily-email.png" width="46%" alt="Daily summary email">
  &nbsp;
  <img src="docs/images/monthly-email.png" width="46%" alt="Monthly summary email">
</p>
<p align="center"><sub>Daily and monthly summary emails, rendered with synthetic data.</sub></p>

---

## How it was built — the QA role

The AI wrote the code; the quality came from the QA loop around it. Joaquín's work on the project:

- **Requirements and acceptance.** Defined the features, the Dashboard and email behaviour, the category rules
  for his real merchants, privacy constraints, and accepted or rejected each release.
- **Exploratory testing in production.** Ran every release against his real Gmail and real bank alerts, and
  reviewed the resulting rows, categories and Dashboard numbers line by line.
- **Defect reporting with evidence.** Reported each problem with the artifacts needed to reproduce it:
  screenshots of the affected rows, Apps Script execution logs, and the original `.eml` of the offending email.
  Most root causes were only visible in those real samples — see the table below.
- **Test data.** Supplied the real bank emails that became the (anonymized) fixtures of the regression suite.
- **Release verification.** Checked the deployed version in the execution log (`SCRIPT_VERSION`) before
  re-testing — several "still broken" reports turned out to be undeployed code, which is why that check exists.
- **Scope and risk calls.** Requested a full code review and had every finding implemented — including the
  automated test suite it recommended — and a privacy pass (no personal data in code, docs or tests).

### Defects found through QA

A selection of real defects — most found by testing with real data, some by code review — each now covered by
an automated test.

| Defect | Evidence | Root cause | Fixed |
|---|---|---|---|
| Paying the credit card counted as a new expense | Screenshot of card-payment rows | The real subject used a different wording than the guessed keyword | v1.1.17 |
| A real merchant rewritten as "unparsed" on every run | `.eml` sample | A "garbled text" rule matched a legitimate name (`HOLA …`) and ran in every recategorize | v1.1.18 |
| The last day of every month never imported | Code review, then simulation | Gmail's `before:` is exclusive; the run on the 1st searched an empty window | v1.1.19 |
| A restaurant purchase typed as a bank transfer | Code review, confirmed on the real `.eml` | Substring match: `ACH` inside "CACHAREPA" | v1.1.19 |
| A declined charge saved as spending, plus the balance as a 2nd row | Found while fixing the above | The generic fallback ran after the row-level "declined" filter | v1.1.19 |
| A card reversal saved as a new expense | `.eml` of both emails in the thread | "Reversada" rows with no merchant weren't recognized | v1.1.23 |
| The same transfer notice counted twice | Screenshot of the Gmail thread | Two emails, identical content → two message ids | v1.1.23 |
| The daily 6 AM run never worked | Production runs | `SpreadsheetApp.getUi()` doesn't exist in a time-triggered run | v1.1.12 |
| Two real purchases on the same day and amount → one lost | Production data | Deduplication compared only day + amount | v1.1.13 |
| Every emoji in the summary email arrived as "������" | Screenshot of the email | `GmailApp.sendEmail` breaks characters outside Unicode's BMP | v1.1.25 |

The full history — what was wrong, how it was found and what changed — is in [CHANGELOG.md](CHANGELOG.md).

---

## What it does

- **Reads bank alerts** from Gmail by sender, for purchases, transfers and card payments, with an extractor per
  bank and alert type built from real emails, plus a generic fallback.
- **Reads statements in PDF**, the locked ones too, with its own reader (no Drive API): what no alert said is added, and
  nothing is taken unless it adds up to the statement's own totals.
- **Categorizes** with ordered keyword rules plus your own **Custom Rules** (including `Exclude`, for transfers
  between your own accounts). Card payments are excluded automatically; reversals are saved as negative rows that
  cancel the original purchase. One movement can be **split** among several categories.
- **Deduplicates** by Gmail message id and by the bank's own reference number.
- **Investments** (Investment Ledger → Holdings): HAPI's emails (orders and dividends), Interactive Brokers' Flex report,
  deposits from bank transfers, and the statements of pension and investment funds; stocks and ETFs valued with
  `GOOGLEFINANCE` and crypto with Coinbase's public price, updated between runs and with the time of each price; a daily history, returns (Modified Dietz, XIRR), a table by year, a
  record of each finished year with its positions, and investments sections in the summary emails.
- **Readable data sheets:** a coloured chip per category, and the rows that need attention — transfers without a
  category, unreadable merchants — highlighted automatically.
- **Dashboard** with KPI cards, each category against its usual month, fixed vs. variable and spend by bank, in two sizes (FHD
  and 2K / 4K); the year as a heat map (**Year**) and a "Which card for what" cashback matrix (**Cards**). It converts
  USD/EUR/COP to DOP at Google's rates, or yours.
- **Dominican payroll deductions** for DOP salaries: automatic ARS/SFS, AFP (with 2026 caps) and ISR (DGII
  scale), or entered manually — plus other monthly income, added with no deductions.
- **Your credit cards** (set in the Setup Wizard): card, statement and payment days, with cashback rates and
  rules from a catalogue of each program's public terms, and the banks' **promotions**, from a shared list reviewed before
  it is published.
- **📘 Start here:** a panel that checks the setup against the sheet and says what is left or what broke.
- **Daily email:** yesterday's spending against a typical day (the median of 60 days, big one-off purchases named
  apart), month pace against income, last 7 days, categories against their usual month, transfers to review, rule-based recommendations, card tips and a data-health line.
- **Monthly email** (on the 1st): left over and savings rate, comparisons, a day-by-day heat calendar,
  subscriptions detected, cashback left on the table, and year to date.
- **Yearly email** (on January 17): where the net income went, every category month by month, what changed, top stores,
  subscriptions, cashback and bank fees, investments and savings.

```mermaid
flowchart LR
  G[Gmail<br/>bank alerts] -->|by sender, date window| P[Parse<br/>filters · type · bank extractor]
  P --> C[Categorize<br/>Custom Rules → defaults]
  C --> S[(Transactions<br/>single source of truth)]
  S --> R[Recategorize +<br/>rebuild Raw_BANK, Bank and Incoming Transfers]
  S --> D[Dashboard<br/>live formulas]
  S --> E1[Daily email]
  S --> E2[Monthly email]
  S --> E3[Yearly email]
```

---

## Repository layout

```
src/                  Apps Script sources (bound to the spreadsheet) + appsscript.json
  01_main.gs          menu, Setup Wizard, config, triggers, run pipeline, DR payroll
  02_categorizer.gs   categories, shared keyword engine, Custom Rules
  03_gmailMonitor.gs  Gmail search, filters, type detection, bank extractors
  04_sheetsWriter.gs  save / dedup, recategorize, derived sheets, Dashboard
  05_dailySummary.gs  email kit + daily summary
  06_monthlySummary.gs monthly summary
  07_investments.gs   investment ledger, broker emails, holdings
  08_startHere.gs     📘 Start here: the checklist / health check sidebar
  09_pdfText.gs       reads bank statement PDFs (inflate, fonts, text positions) — no Drive API
  10_ibkr.gs          Interactive Brokers: Flex Web Service connection (Connect IBKR)
  11_split.gs         Split Transaction: one movement shared among categories
  12_pdfDecrypt.gs    opens password-protected statement PDFs
  13_promotions.gs    the banks' promotions: the Promotions sheet and the shared list
  14_rewards.gs       card program rules: month's progress, payments due, missed cashback, recurring charges
  15_fundStatements.gs pension and investment fund statements (AFP Popular, BHD Fondos)
  16_investmentYears.gs the record of each investment year: Investment Years and Year-end Positions
  17_livePrices.gs    Holdings' prices between runs (every 5 minutes), with the time of each one
  18_yearlySummary.gs yearly summary
dist/FinancialTracker.gs   every file of src/ as ONE file — what you paste (generated: npm run bundle)
data/promotions.json  the shared list of the banks' promotions (how it is updated: tools/promotions-update.md)
tools/bundle.js       builds and checks dist/
tests/                automated test framework (see below)
docs/USER_GUIDE.md    setup and day-to-day use (en español: docs/GUIA.md)
CHANGELOG.md          every release, with the defect behind it
```

## Getting started

Follow **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)** (en español: **[docs/GUIA.md](docs/GUIA.md)**): create a Google Sheet, open *Extensions › Apps Script*,
paste **[dist/FinancialTracker.gs](dist/FinancialTracker.gs)** as the project's only code file, save, reload the sheet
and use **📊 Tracker › Setup Wizard**, then **📊 Tracker › 📘 Start here** — a checklist of what's left, checked against the
sheet. Updating is the same: replace that file's content with the new one.

With [clasp](https://github.com/google/clasp), you can push from this repo instead: `clasp pull` once (it brings your
project's `appsscript.json`, which you move into `dist/`), copy `.clasp.json.example` to `.clasp.json` with your script
id, then `npm run bundle && clasp push`. A push replaces every file of the project with `dist/`.

---

## Test automation framework

The Apps Script code runs unchanged in Node — no transpiling, no dependencies:

```
npm test            # node --test tests/*.test.js  (Node 18+)
```

- **Harness** (`tests/harness.js`). Loads every `.gs` file into **one shared V8 context**, exactly as Apps
  Script does, with small stubs for `Logger`, `Session` and `Utilities`. `GS_ROOT=<dir>` runs the same suite
  against another copy of the code. This is how every fix was checked against the previous version, to prove the
  test really catches the bug, and `GS_NOW=<day>` as if it were another day.
- **Strict mock** (`tests/sheets_mock.js`). An in-memory `SpreadsheetApp`, `GmailApp`, `LockService`,
  `ScriptApp`, `PropertiesService` and `HtmlService`. Calling an API method that doesn't exist throws, as does
  writing outside a sheet's size, merging over an existing merge, or writing a value under a merged cell.
  `getUi()` throws as in a time-triggered run, so layout and API mistakes fail here, not in production.
- **Real fixtures** (`tests/fixtures/`). Anonymized bodies of real bank emails (and a few synthetic ones based on
  confirmed formats), each with its expected transactions in `manifest.json`, run end to end through the parser.
- **Formula lint.** Every Dashboard formula is checked for balanced syntax, real Sheets functions only, and
  existing named ranges.
- **Rendering checks.** Both emails are verified to be ASCII-only HTML (because of the Gmail emoji defect), and
  were reviewed rendered in Chromium at desktop and mobile widths.
- **Privacy guards.** Tests fail if the code contains a personal email address, a numeric placeholder in the Setup
  Wizard, or a hard-coded statement date.
- **CI.** GitHub Actions runs the suite on Node 22 and 24 on every push and pull request, over `src/` and over the single file
  in `dist/`.

`categorizer`, `parsing`, `pipeline` and `integration.test.js` cover the core; from there each version brings its own file
(`v124.test.js` on), with a test for every defect it fixes: over 900 in all. What each one covers, how to add a real email as a
new fixture, and the manual checks a mock can't cover are in [tests/README.md](tests/README.md).

---

## Privacy

The code contains no personal data: the Setup Wizard suggests the email of the Google account that opens it, and
every other default is empty. Test fixtures are anonymized: names, card and account numbers, and confirmation
numbers were replaced. Summary emails are sent from the user's own Gmail. Your transactions, amounts and
emails never leave Google. The script connects outside it for three things only: public crypto prices (Coinbase), this repository's
public list of promotions (GitHub) and, only if you connect it, your own Interactive Brokers report.

## License

[MIT](LICENSE). Built collaboratively with AI (Claude): free to use, modify and adapt.

## Working on it with Claude

`CLAUDE.md` is the shared project context (conventions, known pitfalls, pending work). Claude Code loads it
automatically; in a Claude chat, attach it. It's updated with every version, alongside `CHANGELOG.md`.
