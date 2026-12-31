# User guide

Setting up and using the tracker in your own Google Sheet.

## 🚀 QUICK START

### Step 1: Create the Google Sheet first

1. Create a new Google Sheet
2. Name it "Financial Tracker"

### Step 2: Open Apps Script FROM the Sheet (important)

This script uses `SpreadsheetApp.getActiveSpreadsheet()` and an `onOpen()` menu trigger, both of which only work when the script is **bound to the Sheet** — not a standalone project. There is no Spreadsheet ID to paste anywhere; do NOT create the project at script.google.com directly.

1. In your new Google Sheet, go to the menu: **Extensions > Apps Script**
   - This opens an Apps Script project that's automatically linked to this Sheet.
2. Open **[dist/FinancialTracker.gs](../dist/FinancialTracker.gs)** in the repository, copy all of it, and paste it
   into `Code.gs`, replacing what's there. That one file is the whole tracker (you can rename it `FinancialTracker`).
3. Save the project (Ctrl+S / Cmd+S) and reload the Google Sheet: the **📊 Tracker** menu appears.

**Updating:** open `FinancialTracker.gs`, select everything (Ctrl+A), paste the new version, save. The second line says
which version it is, and **📘 Start here** shows it too.

**Coming from an old install in several files (`01_main.gs`, `02_categorizer.gs`…)?** Delete them all (⋮ next to each file › Delete),
then add `FinancialTracker.gs` as above. Don't keep both: the same code twice stops the project from loading (the
📊 Tracker menu disappears). Your data, settings and scheduled runs stay as they are.

### 📘 Start here — a checklist that checks itself

**📊 Tracker › 📘 Start here** opens a panel beside the sheet with every step: settings, the daily update, reading this
year's emails, emails waiting in Unrecognized, the password of locked PDF statements, the size of your screen, transfers without a category
and, if you track investments, your positions, where each account's return starts, balances to update, the connection to IBKR
and possible splits. Steps marked ○ are optional and don't count as pending. Every step is checked against the sheet — nothing
to tick by hand — so it is also the health check: when something breaks later, it shows up there again with a button
for what to do. Open it after the Setup Wizard, and whenever something looks off.

### Step 3: Run Setup Wizard

Other incomes (freelance, rent received…) and other deductions (a loan installment, a cooperative, insurance…) can be
added as many times as needed, each in DOP, USD or EUR: they're converted at the Dashboard's rates, incomes added in
full, deductions taken off your net income.

1. Reload the sheet and click menu: **📊 Tracker** > **🔧 Setup Wizard**
2. **Authorize** when prompted the first time (read your Gmail, edit the sheet, send you the summary emails), and open it again
3. Fill in your information:
   - Email, income currency, monthly gross salary and any other monthly income (no deductions)
   - Deductions: automatic (DOP salary, DR payroll rules) or entered manually
   - Banks to track (LAFISE, BANESCO, BHD, BDI, POPULAR, Scotiabank, QIK, Banreservas; a bank added in a newer version
     starts unticked in a saved setup, and a run that finds its emails says so) and, for each, your credit cards with their statement and payment days (**+ Another card** for a second card
     from the same bank, up to 4; pick *No credit card* to remove one; unticking a bank hides its cards until you tick it again, v1.1.188). Changing cards later (say, LAFISE Clásica →
     Visa Gold) is just this: open the wizard — it opens with your saved setup — change the card and save.
   - Your full name, as your banks write it (optional; needed with Banreservas, v1.1.192): its app emails the same receipt to who sends the money
     and to who receives it, and only the name tells which one you are. Without it, every receipt counts as money you sent.
   - Whether your **usual month** starts over each January (*Start it over each January*, not ticked; v1.1.201). It is the average the Dashboard and the
     emails compare with; from January to March, the last months of the year before complete it. Ticked, January has nothing to compare with and February
     only January; from April on it is the same. Change it at any time. The bills still to come this month keep counting.
   - Optionally, summary emails: daily, monthly (on the 1st) and/or yearly (on January 17; v1.1.202), recipient, hour, and what the daily one includes.
     The daily one compares yesterday with a **typical day** (the median of your last 60 days, bills, fixed costs
     and transfers left out (v1.1.202): it is about what you buy; on a day with a fixed cost, such as the rent, the subject says the day-to-day amount compared; money received toward a category, such as a roommate's share of the rent, comes off the month but not off the day's spending), warns only when it was one of your highest days (the top 10%), and names a big one-off purchase, such
     as a tank of fuel, on its own
4. Click **✅ Save Configuration**

### Step 4: Test Gmail Monitor

1. In Google Sheet, click: **📊 Tracker** > **🔄 Monitor Gmail Now**
2. System searches your banks' emails for the current month (read or unread)
3. Parses and imports them automatically
4. Check the **Transactions** sheet for results

---

## 📋 WHAT IT DOES

Reads your banks' notification emails (LAFISE, BANESCO, BHD, BDI, POPULAR, Scotiabank, QIK, Banreservas),
extracts each transaction, categorizes it, and keeps
a Google Sheet with a live Dashboard. Runs every day at 6:00 AM and on demand.

```
Gmail (by sender) → parse each message → filters (promotional / non-transactional / declined)
  → Type (the bank's own reading, then subject, then body) → bank+type extractor
    (generic fallback if none, except strict banks: BDI, Scotiabank, QIK, Banreservas → Unrecognized)
  → Custom Rules, then default categories → batch save (dedup by Gmail message id)
  → sort → recategorize + rebuild Raw_<BANK> / Bank Transfers / Incoming Transfers → Dashboard
```

**Transactions is the single source of truth.** `Raw_<BANK>`, `Bank Transfers` and `Incoming Transfers` are
rebuilt from it on every run (your **Notes** in `Raw_<BANK>` column G are preserved).

---

## 📊 SHEETS

| Sheet | What it holds |
|---|---|
| Dashboard | v1.1.116, the approved mock: a navy band with the month and year (**Current month** / **Current year** follow today; a year picked from the list stays until you run 📊 Dashboard — v1.1.95, v1.1.179) the month and year in the middle and the three rates at the far right with Google's under each (v1.1.130; v1.1.129: while you haven't edited one, the daily run copies Google's; edit one and they stay yours, delete the "rates edited" date to give them back); five cards — net income, **spent** (against the same days of the month before, and its pace), **% of income** against how much of the month has gone, remaining, **to review** (transfers without a category and emails not read); the categories by group with a bar against each one's usual month (a fixed category with about the same amount in the three months before: that amount, v1.1.181; the summary emails use the same usual month, over months that have ended, v1.1.191), the amount, its share and "vs. usual" (v1.1.169: in the month running, only what is past the whole usual month, in red; in a past month, ▲▼) (a category with nothing this month is grey); **Income & deductions** (its title has every figure; the lines folded); at the right **Your cards** (two rows a card: its days, what it needs now, the month's progress), **By bank** largest first, **Not spending** and **Fixed vs. variable** as bars; **Month by month** as a chart, its table folded. The year as a heat map is the **Year** tab; the card table, "Which card for what" and the promotions, the **Cards** tab (v1.1.109). Yellow cells are yours; they live in named ranges (`DASH_MONTH`, `DASH_YEAR`, `RATE_USD/EUR/COP`, `RATE_UPDATED`, `DASH_CARDS`) and survive every rebuild. |
| Transactions | `Date · Bank · Merchant · Amount · Currency · Category · Description · Email Subject · Timestamp (hidden) · IsCredit · IsCashback (hidden) · Type · MessageId (hidden) · TxRef (hidden — the bank's own transaction id)` |
| Year · Cards | Two more tabs of the Dashboard: the whole year by category and month as a heat map, and your cards with their promotions and "Which card for what" |
| Bank Transfers | Every Type = Transfer row |
| Incoming Transfers | Every Type = Incoming row: the money you received (see *Incoming transfers*) |
| Raw_<BANK> | Every Type = Transaction row for that bank, plus your Notes |
| Custom Rules | `UserEmail · Category · Keyword` — checked before the defaults, for any Type. Category **Exclude** leaves a row out of every total (self-transfers); **Investments & savings** too (money put aside). A category that isn't a default one gets its own Dashboard row, under Other. An old one-to-one category name (Rent, Electricity…) is renamed by Recategorize (v1.1.70). |
| Configuration | Key/value. The Dashboard reads it through named ranges (`CFG_MONTHLY_INCOME`, `CFG_ARS`, `CFG_AFP`, `CFG_TAX_RATE`, `CFG_INCOME_CURRENCY`), so row order no longer matters. |
| Categories | Auto-generated reference: each category with its group, Fixed/Variable, default keywords + your Custom Rules |
| Promotions | The promotions you type (📊 Tracker › 🏷️ Promotions); the shared list's are not in it |
| Unrecognized | The emails the tracker couldn't read, each with its reason (see *Unrecognized emails*) |
| Investment Ledger | Every movement and balance of your investments: Holdings is computed from it |
| Holdings | Positions, accounts, returns and years (see *Investments*) |
| Investment Years · Year-end Positions | Each year's results, kept as they closed · what the money was in (see *Investments*) |
| Investment Accounts · Portfolio History | The accounts with their Kind and deposit keyword · the value of each position, day by day |

**Type:** `Transaction` · `Transfer` · `Incoming` · `Card Payment` · `Cashback`. Transactions and transfers count as spending in
their category; Incoming is taken off the category you give it; Card Payment and Cashback never count.
**IsCredit** = money coming in (Card Payment, Cashback, or an explicit crédito/depósito in
that transaction's own text).

---

## 📌 CATEGORIES

26 defaults in 8 groups (v1.1.70; Couriers & shipping since v1.1.183; ★ = fixed, a bill every month):

| Group | Categories |
|---|---|
| Housing | Rent & housing ★ · Utilities ★ · Phone & internet ★ |
| Food | Groceries · Restaurants & cafés · Delivery |
| Mobility | Ride apps & taxis · Public transport & parking · Fuel & vehicle |
| Health & care | Health & pharmacy · Personal care · Pets · Gym ★ |
| Lifestyle | Subscriptions ★ · Shopping & home · Couriers & shipping · Leisure & going out · Education & books |
| Travel | Travel (airlines, airports and lodging sites; the rest of a trip by hand or a Custom Rule) |
| Bank & debt | Bank fees & taxes · Loan payments ★ · Insurance ★ |
| Other | Cash · Government & procedures · Payments to people · **Unclassified** (the fallback) |

Keywords are tried in their own order (`CATEGORY_MATCH_ORDER`; first match wins) — e.g. Delivery before Ride apps so
"UBER EATS" isn't a ride, Restaurants before Fuel so "BONJOUR TOTAL" isn't gas. Transfers get a category only from a
Custom Rule or by hand, except a bank's tax-and-commission row (Bank fees & taxes), a loan installment (Loan payments)
and a deposit to a broker in Investment Accounts (Investments & savings, never spending). Full keyword lists: the
**Categories** sheet.

**Keyword matching rule (v1.1.19):** keywords of 4 letters/digits or fewer (`BAR`, `BUS`,
`UBER`, `ACH`…) match whole words only; longer ones match anywhere in the text
(`SUPER` → SUPERMERCADO). The same rule is used by categories, Custom Rules, Type detection
and the email filters.

---

## 🔍 MENU (📊 Tracker)

In groups since v1.1.161, in this order: emails and movements; sheets; investments; summaries; settings; and Reset System apart.

- **📘 Start here** — the checklist that checks itself (see above).

*Emails and movements*

- **🔄 Monitor Gmail Now** — same as the 6 AM run: from the 1st of *yesterday's* month
  through today, both included.
- **📅 Monitor by Date Range** — any inclusive range; the window closes itself and the
  summary appears when the run ends. Use it for backlogs (a quarter at a time).
- **🔁 Recategorize Saved Transactions** — re-applies the current rules to every row
  (runs automatically at the end of every monitor run). Never changes merchant names.
- **✂️ Split Transaction** — (v1.1.80) one movement shared among categories: select its row in Transactions, Bank
  Transfers or Incoming Transfers, then give each part a category and an amount (saved only when they add up to the
  total). The row stays, as the reserved category **Split** (neither spending nor income), so it still matches its
  statement row or email and nothing is saved twice; its parts ("↳ …") are what the Dashboard and the summaries count (one purchase in the emails, v1.1.189).
  Open it again on the row (or a part) to change it, or **Undo the split**. 📘 Start here warns about a split that no
  longer adds up. **Each part has its own date** (the row's unless you change it, at most a year either way): a
  November part of an October payment counts in November, while the row keeps the date its statement row is matched on.

*Sheets*

- **📊 Dashboard** — rebuilds the layout (numbers are live formulas either way) and goes back to **Current year** (and, coming
  from another year, to **Current month**).
- **🏷️ Promotions** — the sheet for the promotions you type, one per row (see *Promotions* below).

*Investments* (see that section)

- **📈 Refresh Investments** — IBKR's report, the deposits from your bank transfers, and Holdings drawn again whole.
- **➕ Add Balance or Deposit** — the balance of a fund, a pension or a savings account, or a deposit no email or transfer tells.
- **📋 Paste Broker Positions** — a broker's portfolio, copied from its web page.
- **🔗 Connect IBKR** — the Query ID and token of your Interactive Brokers Flex Query.

*Summaries*

- **📬 Send Daily Summary Now** · **🗓️ Send Monthly Summary Now** — the email at once: yesterday's, or last month's.
- **🎆 Send Yearly Summary Now** — (v1.1.202) the last complete year or, from December 25, the one ending, so far: where your net income went, each
  category month by month, what changed, top stores and people, subscriptions, cashback and bank fees, investments and savings. By itself it goes out on
  January 17, when the statements of December have arrived; if one is missing, it says which.

*Settings*

- **🔧 Setup Wizard** — opens pre-filled with your current values; validates before saving.
- **🖥️ Display size** — (v1.1.124) **FHD** (1920 wide, the default) or **2K / 4K** (2560 wide; a 4K screen at 150 %
  Windows scaling is the same width, or use Sheets' zoom at 150 %). The wide Holdings shows every column of the positions
  (avg cost, cost basis and dividends are not folded) and, at their right, Accounts (each one in RD$ and US$), Performance and the value over
  time, with four more cards: cash, realized P/L, the day's movers and where it is. The wide Dashboard (v1.1.125) adds a third panel:
  the month chart and its table, open, beside the categories and your cards; fixed vs. variable and income & deductions
  become cards (the income lines stay folded, under the panels). The choice is the spreadsheet's (the layout is in the
  sheet); both are rebuilt when you change it.
- **🙈 Show / Hide Settings Tabs** — Investment Accounts, Configuration and Categories.
- **⚙️ View Config** — your settings as saved.
- **🗑️ Reset System** — deletes **everything the tracker made**: settings, Transactions, the transfer sheets, the Dashboard (with
  Year, Cards and Categories), Raw_, Custom Rules, Promotions, Unrecognized, the IBKR connection, the PDF password and the scheduled
  runs. **It can't be undone.** Only the investment sheets stay, since they hold what you typed.

Only one run can happen at a time; a second one is refused with a message.

---

## 🔧 TECHNICAL NOTES

- **Search:** `(from:<bank senders>) after:<epoch> before:<epoch>` — exact bounds in the
  script's time zone, end date included, paginated up to 2,000 threads per run. Messages
  outside the range inside a matched thread are skipped.
- **Duplicates:** Gmail message id + item index (`<id>_0`, `<id>_1`…). Rows saved before
  v1.1.13 (no MessageId) are matched by date + bank + amount.
- **Gmail side effects:** processed threads are marked read and labeled **Procesado** (the
  label is created on first use). A thread with an email that couldn't be parsed is left
  **unread** so you notice it.
- **Time zone:** `appsscript.json` → `"timeZone": "America/Santo_Domingo"` must match the
  spreadsheet's (File → Settings).

---

## 🚨 TROUBLESHOOTING

- **An odd line or color in a sheet:** reload the browser tab first. If it goes away it was only the screen's drawing; your
  data is fine.
- **Check the version first:** every run logs `SCRIPT_VERSION` (View → Executions). If it's
  not the latest, the fix you're testing isn't deployed.
- **A row still shows an old problem after an update:** saved rows aren't re-parsed. Delete
  the row, then run **📅 Monitor by Date Range** for that date (a re-run without deleting is
  skipped as a duplicate). Type and Category, however, are refreshed by Recategorize.
- **"Another run is already in progress":** wait for the running one's summary. A run killed
  by the 6-minute limit releases the lock automatically. A window says it without closing (v1.1.188): nothing was saved yet,
  press its button again in a couple of minutes.
- **"Could not parse" in the summary:** the thread was left unread in Gmail. Open the
  execution log, find `Amount not found | …`, and share that email's .eml.

---

## 🔒 Privacy

Your data stays in your spreadsheet and your Google account. The tracker connects outside Google for three things only, and
none of them is sent your transactions, amounts or emails: **Coinbase** (public prices of the crypto you hold, asked by symbol),
**GitHub** (it downloads this repository's public list of promotions) and, only if you connect it, **Interactive Brokers** (your
report, with a token that can only read reports). The password of your PDF statements is kept in your Google account's private
properties, and the PDFs are opened inside the script.

---

## Investments

1. **Investment Accounts** (created on the first run): one row per account. *Deposit keyword* identifies the bank
   transfers that fund it (for HAPI it is pre-filled with its DR collection account).
2. **Snapshot** each broker account once: **📊 Tracker › 📋 Paste Broker Positions**. In the broker's web app, open the
   portfolio, select from *Total balance* down to the last asset, copy and paste; check the preview and save. (It can
   also be typed in the Investment Ledger: one `Snapshot` row per ticker — Quantity, Price, Amount = cost basis — plus a
   `CASH` row.) Positions start from it and add only the movements after that day.
3. Funds and pensions: **AFP Popular and BHD Fondos are read by themselves** (v1.1.108, with the cédula saved in the Setup
   Wizard). For others, **📊 Tracker › ➕ Add Balance or Deposit** whenever you get a statement (units × unit
   price, or the balance). It adds a new `Valuation` row each time — Holdings shows the latest of each account.
   Saving the same account and date again updates that balance. To measure a return, add an earlier statement too
   (e.g. the balance on January 1): the earliest balance is where the account's history starts.
4. **📊 Tracker › 📈 Refresh Investments** rebuilds Holdings. Regular runs read broker emails and bank deposits on
   their own. Its figures are written again every time — don't edit it by hand; edit the ledger. Since v1.1.190 a regular run
   leaves its look alone unless something in it changed (an account, a warning, the size): if you changed a color or a width and
   want the original back, use Refresh Investments, which draws it whole.
5. Every run records the day's values in **Portfolio History**. Holdings shows the return of each account since it
   started being tracked, and a chart of the total; the daily and monthly emails include an Investments section
   (turn it off in the Setup Wizard). A pension or fund kept in pesos moves in dollars with the exchange rate alone: the
   daily one says how much of the day's change is only that (v1.1.202). Returns are annualized once an account has 180 days of history.
6. A new account needs no Snapshot if it starts empty: its movements are added from zero. Add it to Investment Accounts
   with the keyword of the transfers that fund it (not IBKR: its deposits come in its report, see below).

### Savings accounts

Since v1.1.165 Holdings shows your savings accounts in a block of their own, **Savings**, under the total invested: the balance, the
statement's date, its value in US$ and whether it is under the minimum you want to keep. They are in no return and not in *TOTAL
INVESTED*: that money comes and goes. BDI's *Cuenta Digital* (DOP and USD) is read from its monthly statement; for another bank, use
**➕ Add Balance or Deposit** with Kind = **Savings** (for an account listed with another Kind, choosing it there changes it, v1.1.188). Type the minimum, in US$, in the last column of **Investment Accounts**.

### Interactive Brokers (IBKR): connecting

IBKR doesn't email the amounts of its movements (its deposit notice says "USD ******"), so the tracker reads an IBKR
report — a **Flex Query** — with a token that **can only read reports**: it can't trade or move money, and you can
revoke it in IBKR at any time.

1. In IBKR, **Performance & Reports › Flex Queries**: create an **Activity Flex Query**, format **XML**, period *Last 30
   Calendar Days*, with the sections *Account Information* (Account ID and Currency only), *Cash Transactions*, *Open
   Positions*, *Trades* and *Cash Report*. Note the number shown next to the query (**Query ID**).
2. Same page, **Flex Web Service Configuration**: turn it on and generate the **token**. Note the date it expires.
3. In the sheet, **📊 Tracker › 🔗 Connect IBKR**: paste the Query ID, the token and the date it expires (*Token expires on*, optional), then *Save and test*. The tracker asks
   IBKR for the report and tells you what it holds (movements, trades, positions). The token is kept in the script
   properties, never in a sheet.

From then on, **every daily update reads the report** into the **Investment Ledger** (account *IBKR*): deposits and
withdrawals, buys and sells (with their commission), dividends (net: the tax withheld is a negative dividend), interest
and fees. Each row keeps IBKR's own number, so although the report repeats 30 days, nothing is saved twice. To read it
right away: **📈 Refresh Investments**.

- **Checked against IBKR:** the ledger's cash and shares must equal the report's. If they don't, the summary says so with
  both figures (a movement missing, or one typed by hand that the report already has).
- **What can't be read with certainty** (another currency, options, a cancelled trade, a field the Flex Query leaves
  out) goes to **Unrecognized** with the reason — never a guess.
- **A new account:** opened within the report's 30 days, nothing else is needed. If it already held cash or shares, the
  first read takes a *Snapshot* from IBKR's figures and positions start there.
- *IBKR* is listed in **Investment Accounts** **without a deposit keyword**: deposits come in the report, and a keyword
  would count each bank transfer as a second deposit.
- If IBKR is still preparing the report, the update waits 30 s at most: the next one collects it (or *Refresh
  Investments* a few minutes later). **📘 Start here** shows when it was last read and whether that failed.

IBKR builds the report from each business day's close, overnight: a movement shows up **the next day**. With the date saved, the daily
email, the update summary and 📘 Start here remind you 14 days before the token expires. Then generate a new one in IBKR
and save it in the same window, with its new date (leave the Query ID as it is).

## Unrecognized emails

The **Unrecognized** sheet lists every bank or broker email the tracker couldn't read, with the reason, what the email
says and a link to open it in Gmail. Send those emails (Gmail › ⋮ › Show original › Download) to get their format
supported; set Status to *Ignore* for ones that don't matter. Rows disappear by themselves once a later version reads
the email.

## Long runs

Apps Script stops any run at 6 minutes. The tracker stops reading emails before that, saves what it read and tells you
in the summary ("⏸ Stopped reading early…", "⏭ Left for the next run…"): run the same range again until those lines are
gone — emails already read are skipped, so each run gets further.

**Hidden after every run:** the Raw_<BANK> sheets, Portfolio History, Investment Accounts, Configuration and Categories
are hidden at the end of every update, Recategorize and Refresh Investments (the Investment Ledger stays visible: you may fix a row in it) —
they are rarely opened, and are still updated while hidden. To see one: the
sheet list (☰, bottom left) or 📊 Tracker › 🙈 Show / Hide Settings Tabs; the next update hides it again.

**While a run is on, don't edit the sheets it rewrites.** Since v1.1.80, the daily run, Monitor Gmail Now, Monitor by
Date Range, Recategorize and Refresh Investments protect Transactions, Bank Transfers, Incoming Transfers, the
Investment Ledger and Investment Years for as long as they run: Sheets asks before an edit ("warning only" — you can still confirm). The
other sheets the run rebuilds (Raw_, Dashboard, Holdings) are not protected: an edit there is lost anyway. A row typed in Bank Transfers or Incoming Transfers during a run can be wiped when the run
rebuilds that sheet, and a row inserted or deleted in Transactions can make a category land on the wrong row. The
protection goes away when the run ends; if a run is cut off at 6 minutes, the next run or reopening the sheet removes
it. A protection you set yourself on one of those sheets is never touched.

## Categories you set by hand

You can set or change a category directly in **Transactions**, **Bank Transfers** or **Incoming Transfers**: the tracker keeps it — recategorizing
and the daily run no longer overwrite it. To go back to the automatic category, clear the cell. For a transfer, either sheet will do: the last
change wins (v1.1.200).

**It also learns from it (v1.1.199).** Set the category of an *Unclassified* purchase in Transactions once, and the store's other *Unclassified* purchases,
saved and new, take it from the next run. Change it where you set it and they follow; clear it and they go back. It doesn't apply to stores the
tracker already knows, to a store you gave two categories (it doesn't guess), to *Exclude*, to transfers, or to a name the bank cut too short to tell
("INVERSIONES") or that only says the payment company ("PAYPAL"). For those, add a Custom Rule.
**📘 Start here** lists the stores learned, with the day of the purchase where you set the category (v1.1.200). (Edits in the Raw_ sheets aren't kept: those are copies.)

## Deposits and the return

An account's gain is its value now − its value at the start − the money put in since. Deposits are recorded by
themselves when they're bank transfers matching the account's keyword (Investment Accounts); anything else — another
route, a bank whose transfers aren't read yet, pension contributions — add with **➕ Add Balance or Deposit › A deposit**.
**Realized P/L** (v1.1.154) is what this year's sales gained or lost against their average cost, before fees. A sale's gain
leaves *Unrealized P/L*, and what you buy with the money starts there at zero; Performance includes both. It is a card at
2K / 4K, and at FHD it is in the note of *Unrealized P/L*. This year's sales before the latest
Snapshot count too (v1.1.155): their cost is worked back from the Snapshot through the purchases in the Investment Ledger. A
stock no longer held at the Snapshot has nothing to go by: it is left out, and the card says how many (*with no known cost*).

**TODAY** (v1.1.168) is the day's change of your positions. Before the market opens, on weekends and on holidays it says **LAST
SESSION** and its date, since the figure is that session's; it turns into TODAY with the day's first trade. Crypto counts
from its market's last daily close (00:00 UTC, 8:00 PM in Santo Domingo), as in TradingView (v1.1.185).

**Price as of** (v1.1.196) is the time of each price, in yours: the last trade of a stock or ETF, or when Coinbase gave a crypto's. With a date
("✓ Dec 29"), its market has not traded today. Prices update by themselves: crypto every 5 minutes, at any hour; stocks and ETFs on
weekdays, while a market is open in Europe or the US, but up to some 20 minutes behind, which is how Google gives them. So they may differ from
Google Finance's page. *Performance* and *By year* keep the prices of the last run.
If a stock's time is over 30 minutes old with the market open, run **📈 Refresh Investments**: it also schedules the updates again (📘 Start here says whether they are).

**Performance** takes pesos at each date's US$ rate (v1.1.193, from *Investment Years*): the return is in dollars, what the peso gained or lost
included, and the same *By year* gives.

**By year**, under the positions, has a row for each year and one per account: start and end values, net deposits, dividends, realized P/L, fees,
gain and return (the cards above count the running year only). A past year with nothing but fees is not listed. "—" as the return means an account has no value near January 1: the cell's note says which.

**The record of each year** (v1.1.193): two sheets keep each year's results as plain figures, from 2026 on.
- **Investment Years** — a TOTAL and a row per account, in its own currency and in US$, with the dates and where each value came from (the year's status and
  rates, in the TOTAL row). Each account has its color, the same in both sheets; in grey, what an account in US$ says twice.
  Your **savings accounts** (v1.1.200) go under the TOTAL and in none of its figures, with *savings* as their Status: their result is the interest, less what
  was withheld. *INVESTED + SAVINGS* is what everything adds up to. The first year starts at the first balance the tracker has. A balance you type by hand has no interest to tell.
  They don't hold the year back: if one's December statement comes later, only its row and the sum are completed, until March 31.
- **Year-end Positions** — what the money was in at the close (stocks, ETFs, crypto, cash, funds and pension) and what each did in the year, those
  sold in full too. Brokers first, then funds and pension; in each account, its cash, stocks and ETFs, and crypto. It adds up to the *End US$* of Investment Years.
  The account and its *Kind* are said once, where each group starts (v1.1.202); every row has them (click a cell), so you can filter by them.
- A year appears on December 25 as *preliminary* and is worked out again at every update. It turns *final* from January 8 on, once each fund
  and pension has its December statement and the rates are known (after March 31, with what there is). A final year does not change again.
- **You type the US$ rate of January 1, 2026**, once: the yellow *Rate start* of its TOTAL row. The next ones are filled in.
- An empty *Year gain*: you held that stock since before 2026 and the tracker doesn't know what it was worth that January 1. From 2027 on it does.
- While *preliminary* it may differ a little from *By year*: it takes the price of the day's first run (the close before), and Holdings is live. On
  January 1 that price is December 31's close.
- Corrected something of a closed year? Set the Status of its TOTAL row to *preliminary* and run **📈 Refresh Investments**.

If purchases since the start exceed the recorded deposits, Holdings › Performance warns you: a missing deposit counts as gain.
HAPI emails a notice for every completed deposit, without the amount: the tracker keeps them and lists in
**Unrecognized** each one with no deposit recorded near its date — add that deposit's amount and the row goes away.

## Incoming transfers: money paid back to you

Money you receive lands in **Incoming Transfers**, without a category (highlighted). Give it the category it pays back
— a roommate's share of the rent → *Rent & housing* — and it is taken off what you spent there, on the Dashboard and in the
summaries; *Exclude* for money that pays nothing back. When the transfer names its sender (LAFISE does), a Custom Rule
on that name categorizes it by itself. Transfers from your own account are recognized and excluded,
BHD's "entre mis productos" too (v1.1.186). Your whole name counts, not only its first two words (v1.1.189).

Money sent to you from Banreservas arrives with the sender's receipt, which doesn't name your bank (v1.1.195). If your bank notifies it
too, the row moves to your bank by itself. If not, change **Bank** in **Transactions** once: the next ones to that account follow it.
In **By bank**, money received with a category is taken off the bank where it arrived, so a bank that received more than you spent with it is negative.

Banesco doesn't notify most incoming transfers, but its monthly savings statement (a PDF) lists them. Every credit on it
is taken, with its description as written ("Ach Ibanking" has no sender; "Lbtr <name>", deposits, interest…):
categorize each by hand or with a Custom Rule on its description, Exclude what pays nothing back; credits naming the
account holder are recognized as yours. The tracker reads the PDF itself (nothing to turn on). What's read must add up to the statement's own
totals, or nothing is taken and it shows in Unrecognized.

Since v1.1.80 the statement's **debits** are taken too, since Banesco doesn't email many transfers sent either: transfers
(to the holder: *Exclude*), **card payments** (*Card Payment*, last 4 digits only), interest withheld, and the **0.15% tax**
(Ley 288-04) as **one row per month**, at the cut date (*Bank fees & taxes*). A debit already saved — from its email, or
typed in **Bank Transfers** — is recognized (same amount and currency, ±5 days) and not saved again. So a month can be
closed before its statement arrives: type what's missing in Bank Transfers (the month's tax as one row, dated the last day
of the month); when the statement comes, only what you didn't type is added.

QIK (v1.1.72): the **credit card statement** (a PDF) fills in what the alerts missed. A purchase already saved from its
alert is recognized (same amount, ±3 days; a purchase abroad in dollars, by the merchant's name) and not saved again —
only the missing ones are added. It also saves the **card payment** (*Card Payment*, never spending), the **cashback
credited** (*Cashback*) and any merchant **refund** (taken off that merchant's category). As with Banesco, it must add
up to the statement's totals, or nothing is taken and it shows in Unrecognized. The execution log names every purchase
found only in the statement ("Only in the statement").

LAFISE (v1.1.79): the **credit card statement** works like QIK's, with its two sections (dollars and pesos). Purchases
already saved from their alerts and the card payment notified by email are not saved again. "ABONO A SU CUENTA" is the
card payment; "Reembolso en efectivo - DESCUENTO CASHBACK …" and "Fondos Administrativos de Crédito" (a cashback the
bank grants by hand) are *Cashback*; "Purchase Returns" is a refund. Each currency must add up to its total and to the
summary at the top of the statement.

BANESCO credit card (v1.1.85; the layout before October 2026 too, v1.1.110): the "Estado de Cuenta Tarjeta Banesco" statement (the *Tus Finanzas* PDF) works like
QIK's. "Abono A Su Cuenta" is the card payment, not saved again when it is already saved from its notice or as a debit
("Pago Tdc") of the savings statement; the "Cashback …" rows are *Cashback*. The rows must add up to the "Total
transacciones" line, to the summary (Consumos/Débitos and Pagos/Créditos) and to the previous and closing balances.
Interest ("Interes Mes Corriente", "Interes Mes Anterior") and charges ("Cargo Por Emision…", "Cargo De Seguro…") are
rows like the rest and are saved in *Bank fees & taxes* (v1.1.120); they must match the summary's "Intereses del corte"
and cover its "Comisiones". A statement with rows in dollars shows in Unrecognized and nothing is taken.

**Promotions** (v1.1.101): in **📊 Tracker › 🏷️ Promotions**, one promotion per row: bank, card (empty = any of that
bank's), category or merchant, % back, days ("Tue", "Fri-Sun"), validity and cap. The daily summary lists today's and
says when yesterday's purchase would have earned more with another of your cards. Only your banks and cards count;
expired ones are ignored. Since v1.1.102, **BANESCO, BDI and LAFISE** promotions arrive by themselves: the tracker
downloads a shared, reviewed list from the repository and uses only those your card qualifies for (BANESCO's exclude
the Super Cashback, for example). Popular's and BHD's are typed by hand. They go **by month** (v1.1.106): the monthly
email of the 1st lists the month that starts, the daily email says once when a bank publishes next month, and the
**Cards** tab shows them to the end of the month, or of the next one once published. A courier counts for BDI's Wednesdays by
its category, *Couriers & shipping*, whatever its name (v1.1.190). If from the 6th on the list still has nothing in force for one of your banks, the daily
email says so (v1.1.200).

**Your cards in the summaries** (v1.1.104): the daily email lists **card payments** due within 3 days (the amount from
BDI's, BANESCO's and BHD's statements; for others, the day in the Setup Wizard), how far each category is from its
**minimum** of the calendar month (v1.1.128) (LAFISE pays nothing below it) or which **cap** is reached, the **card tips** — a purchase another of your cards pays more for, by its program (v1.1.129) — and on Mondays the week's promotions. When a statement brings cashback, the next daily email says so in **Cashback credited** (v1.1.149); the "Cashback (est.)" tile is an estimate from your purchases, not what the bank paid: each card's minimum counts only what was paid with it (v1.1.186). The monthly
email works out the **cashback left on the table** purchase by purchase and lists **recurring charges**, new ones and
price rises marked. A subscription is recognized however the bank writes its name that month (v1.1.200).

Locked statements — BDI (card and accounts) and POPULAR (account), v1.1.97, and BHD (card), v1.1.150: these PDFs open with your cédula. Type it once in **📊
Tracker › Setup Wizard › 🔐 PDF Statements**. It is kept in private properties only your Google account can read, never in
the sheet or an email; tick *Delete the saved password* and save to remove it. When it is missing or doesn't open the PDF,
the email shows in Unrecognized and the next update tries again. BDI's card adds the purchases without an alert; BHD's, also the payment and the cashback ("Ahorro Mi País"); the accounts', the
transfers, card payments, withdrawals and the 0.15% tax (one row per month). What is already saved is not saved again.

A category typed in Incoming Transfers or Bank Transfers applies at once (the Dashboard doesn't wait for the next
update); each transfer counts in the month of its date. A transfer the tracker didn't see can be typed in an empty row
of Incoming Transfers (received) or Bank Transfers (sent) — date (yyyy-mm-dd), bank (optional), from, category, amount (positive; DOP if no currency) — and
is saved at the next update or 🔁 Recategorize; missing a date or an amount, it's listed in Unrecognized instead. A row copied from another
and edited is a new transfer (v1.1.192; it used to be lost). Don't type over a saved row: only its Category can be changed there.
