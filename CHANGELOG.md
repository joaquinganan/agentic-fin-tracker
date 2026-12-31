# Changelog

Every release, newest first. Each entry says what was wrong, how it was found and what changed.

### v1.1.202 (Dec 31, 2026) — transfers are not day-to-day spending; a yearly summary email; Year-end Positions easier to read
- **Reported: transfers counted in the "day-to-day" spending of the daily email.** Money sent to someone with a category that isn't a fixed cost
  (*Pets*, *Shopping & home*…) was compared with a typical day as if it were a purchase, and made the day "one of your highest". Those of the
  60 days before raised the typical day too. Only transfers without a category were left out.
- **Now day-to-day spending is what you buy** (`isDayToDay`): transfers, sent or received, still count in the day's and the month's totals and in their
  category, but not in the typical day, the days called high, the big purchases named apart, the monthly email's calendar and its highest days.
  The daily email says how much was not compared: *bills and fixed costs (…) and transfers (…) not compared*.
- **The month's pace counts a transfer once**, instead of multiplying it by the days left, in both the emails and the Dashboard. Checked on nine months
  of a real sheet, at six days of each: on average, the pace came closer to how the month ended at each of the six.
- **New (asked): a yearly summary email**, on January 17, about the year that ended (`18_yearlySummary.gs`). Tick *Yearly* in the Setup Wizard, under the daily
  and the monthly ones: it is off until you do. On the 17th because the last statements of December arrive until the middle of January; one still missing
  doesn't hold it back, and it says which. **📊 Tracker › 🎆 Send Yearly Summary Now** sends it at once: the last complete year or, from December 25, the one ending, so far.
  - *Where your net income went*: fixed costs, variable spending, invested, moved to savings, and the rest, in one bar. The income is today's setup for every month.
  - Month by month, fixed and variable; the categories by group; each category in the twelve months; what changed against the year before or, without
    one, the second half of the year against the first.
  - Top stores and, apart, whom you sent the most money to, by the account it went to (Banesco writes one account in more than one way); the biggest purchases; the year's subscriptions, one line per company; your weekdays, your
    typical day and your highest; cashback credited, what another of your cards would have added, and what the banks charged you.
  - Investments and savings: value, gain, return, deposits, dividends, each account, the positions that won and lost the most, each savings account
    and its interest. Read from Investment Years and Year-end Positions, not worked out again: the email never says another number.
    *Investments and savings together* closes that part in a panel of its own (asked, on seeing the first one), with the share of each.
  - Its charts are tables, as in the other emails: no pictures to load. A test keeps it under the size at which Gmail cuts a message.
- **The daily email says how much of the portfolio's change is only the exchange rate.** A pension or a fund kept in pesos moves in dollars with the rate, and an
  update later in the day values it again: the same day of the market read as a much larger loss in the second email. The change is the same as before; a line
  under it says the part of the rate, the accounts it comes from and what everything else moved. Each update keeps the rate of its snapshot (`SNAPSHOT_RATES`),
  so a statement that arrives that day is not taken for the rate. It needs the rate of two days: the first line comes the day after this version's first update.
- **The daily email counts purchases and transfers apart**: *2 purchases · 3 transfers*, not *5 purchases*.
- **The Investments tiles of the daily and monthly emails have no cents** from US$10 up: with them they were wider than a phone. The text version keeps them.
- Codes of real charges and one amount that were in comments, a test and this file are invented now.
- **Asked: Year-end Positions says the account and the Kind once**, where each group starts, and the year with the account. The other rows still have them, out of
  sight (click a cell to see it), so filters, sorting and formulas work as before, and the account's color runs down its rows.

### v1.1.201 (Dec 30, 2026) — the usual month can start over each January
- **Asked: could the averages of fixed and variable spending start over with the year?** A usual month is the average of the year's other months that
  have ended; from January to March, the last ones of the year before complete it (v1.1.174). That stays the default: without it, January has nothing
  to compare with and February compares with a single month.
- **Setup Wizard › Usual Month › *Start it over each January*** (*usualPerYear* in Configuration, off unless you tick it): only the year's own months
  count, in the Dashboard, the Year tab and both emails at once. Nothing is stored: tick it or take it off at any time, and saving rebuilds the
  Dashboard. It changes January to March only.
- With no month to compare with, the Dashboard and the monthly email say *no other month this year yet* instead of RD$0. No bar turns red for it.
- **The bills still to come don't start over:** the pace of January keeps counting the rent not paid yet, by the three months before. Without them it
  would be too low.
- *View Config* says which one is in use.

### v1.1.200 (Dec 30, 2026) — a transfer's category changed in Transactions stays; the savings accounts in Investment Years; a regression
- **Reported: the category of some transfers, cleared in Transactions so their Custom Rule would apply, came back at the next Recategorize.**
  Purchases did change. Bank Transfers and Incoming Transfers show a copy of each transfer's category, and since v1.1.39 any difference
  with Transactions was taken for an edit made there and copied back. So one cleared *or changed* in Transactions was undone, at each run.
- **Now each row remembers the category it was written with** (*Category written*, a hidden column after the Id): only one that differs from it
  was typed in that sheet. Edits made in either sheet count, and the last one wins.
- A run cut before rebuilding those sheets no longer brings the old categories back at the next one.
- The column is added by itself at the first update, which already keeps what Transactions says. Something of yours in that column moves right.
- **Investment Years has the savings accounts too (asked)**, under the TOTAL and in none of its figures: money that comes and goes would make up a
  return. Each has its Start, Net deposits, End and, as its result (*Dividends* and *Gain*), its interest less what was withheld, from the rows its
  statements left in Transactions. No return. *INVESTED + SAVINGS*, last, is what everything adds up to, as in Holdings.
  - The first year starts at the first balance known, the day in its *From*. A balance typed by hand doesn't say its interest: the row
    says so and leaves it empty, like its deposits.
  - They don't hold the year back: it turns *final* once the investments have their December values. A savings balance still to come, or its
    interest, completes those rows and the sum when its statement arrives, until March 31, at the rates the year closed with. Nothing else of that year moves.
  - Each has its color, taken from the end of the list: the investment accounts keep theirs.
  - Not in Year-end Positions: they would only say the End again. *By year*, the returns and the TOTAL are the same to the cent.
- **A regression of the whole tracker before publishing (asked)** found eight things, all fixed here:
  - *A transfer typed by hand*, a run cut right after saving it, and its category then changed in Transactions: the change was undone, as above. The
    category it was saved with is now written with its Id.
  - *Real data in the tests.* Two transfers of v1.1.57's test, an amount in a comment and some more in old tests came from a real sheet. All invented now.
    How it was found: every name, account and amount of the sheet looked for in every file, not only those seen while working on a version.
  - *Subscriptions of the monthly email*: one paid every month was "new this month" each time, because they were compared by the exact text of the name, and
    banks write it another way each month (capitals, the country, a code of that charge). Now by store. Two charges of one are a line that says so.
  - *Recurring charges* left out the ones with a code in the name, and two subscriptions of one company. Each is now compared with its own of the other months.
  - *A savings account taken out of Investment Accounts* counted as an investment, without a word. It is still savings, and Holdings says it is not in the list.
  - *What your categories teach* (v1.1.199): the payment company's name alone ("PAYPAL", "CARDNET") or a word like "PAGO" is no longer a store, and one with
    another code in its name at each purchase is the same store.
  - *Promotions*: when the shared list had nothing in force, they just stopped appearing. The daily email says it from the 6th of the month, that day and on
    Mondays; the monthly one says the banks have not published the new month yet. Never when the bank did publish, or the list could not be read.
  - *Many categories pasted at once* in a transfer sheet took two writes per row, and Google cuts an edit's trigger at 30 seconds. Now, one per category.
- **Three more, asked after it:**
  - *Top merchants* of the monthly email, and what made each of its highest days, go by store too: one written two ways was two, each with part of
    the total. People you send money to still go by their exact name.
  - *Start here* lists the stores learned from your categories, with the day of the purchase that taught each one, and those you gave two. Until now
    only the execution log told how many. It is read from Transactions each time: nothing more is stored.
  - The savings accounts no longer hold a year back (above).
- **Reported: the notes of Investment Years ran over the columns next to them.** They are shorter, their column is as wide as the longest one needs, and one
  longer than the widest goes on another line. The same in Year-end Positions.
- **Reported: a long email subject did the same in Bank Transfers and Incoming Transfers.** A column's fit stops at 420 pixels, and the last one in sight has no
  cell at its right to cut its text. That one, there and in the Raw_ sheets, may now reach 560, and a longer subject is cut at its edge. A sheet whose last
  column was at the old limit is fitted once more; the others are not.
- **Asked: BDI's transfers to an account of yours in another bank were in Bank Transfers twice.** BDI sends a notice to who pays and another to who receives,
  and both emails are yours. They carry the same number (*No. Referencia*), now saved with the row, so the second one is not. Both rows were *Exclude*: no
  figure was wrong. Those already saved stay; a repeated one you delete does not come back, though its email is read again.
- The rest held: the Dashboard and Year agreed to the cent with a real sheet, hundreds of random edits and cut runs lost none, and so did the turn of the year.
- Tests: `tests/v300.test.js`, `tests/v300_savings.test.js` and `tests/v300_regression.test.js`. One of v1.1.193 said a savings account had no row: now, that it counts in nothing. The simulator's `insertColumnsAfter` also works in the middle, like Sheets, and it has `getRangeList`.

### v1.1.199 (Dec 30, 2026) — the tracker learns from the categories you set by hand
- **Asked: could a run look each store up on the web to categorize it?** Not by itself: Sheets' `=AI()` needs a paid plan and a click on
  *Generate and insert*, Google's search for programs takes no new customers, Places and Gemini need a key, and the map service Apps
  Script includes is made for complete addresses. And a category set by hand stayed in its row: the store's next purchase was *Unclassified* again.
- **Now one is enough.** A category set by hand in Transactions on a purchase of a store the tracker doesn't know is also that of its other
  *Unclassified* purchases, saved and new, from the next run (or 🔁 Recategorize Saved Transactions).
- **Only where it doesn't know:** Custom Rules and the keywords come first, so an exception in a known store changes nothing else.
- **It doesn't guess:** a store given two categories by hand stays *Unclassified*, and the log names it. *Exclude*, *Split* and *Investments & savings*
  are about one purchase and teach nothing. Neither does a name banks cut down to what any company has ("INVERSIONES", "OPERADORA DE"),
  seen when trying it on real rows, nor "Unknown Merchant", nor a transfer.
- Each bank ends a name its own way ("X SANTO DOMINGO DOM", "X Santo Domingododom", "X DISTRITO NACI"): city and country are left out to
  compare. A single word keeps its city: "HOTEL SANTIAGO" is not "HOTEL".
- **Undone the same way:** nothing is stored apart. Change the category where you set it and the others follow; clear it and they go back.
- The log says how many stores and purchases ("🧠 Learned from the categories you set by hand: …").
- Tests: `tests/v299.test.js`.

### v1.1.198 (Dec 30, 2026) — three more shops categorized
- **Portatil Shop** (computers) and **Vals Paper** (gift wrap) → *Shopping & home*, and dessert shops with **SWEETSHOP** or **SWEET SHOP** in
  their name → *Restaurants & cafés*, like `DESSERT`. They were Unclassified. Never a bare `SWEET`, `PAPER` or `PORTATIL`: too many other names have them.
  Rows already saved change with 🔁 Recategorize Saved Transactions or the next daily update.
- Tests: `tests/v298.test.js`.

### v1.1.197 (Dec 30, 2026) — a run waits longer for the live prices
- **Seen in a real sheet's Executions:** nine of ten turns of the live prices (v1.1.196) took 4 to 8 seconds, and one 26.6. A run that finds a turn
  halfway waited for it at most 30 seconds: with a slower one, the 6 AM run would have been skipped, and with it that day's snapshot in
  Portfolio History, which can only be taken that day. It has not happened. Now it waits up to 2 minutes, and the log says how long it did.
- A turn is known as one for the 6 minutes an execution can last. Before, after its first minute it was taken for another run, and not waited for.
- **The wait now counts in the run's time.** The run's clock started after it, so a run that waited thought it had that much more than Apps
  Script gives it, and could be cut off at 6 minutes instead of stopping in time.
- Ten turns average 7.5 seconds: about 36 of the 90 minutes a day of triggers. And the times in the log (11:42, 11:55, 12:10) say that
  Google renews the price of a stock about every 15 minutes.
- Tests: `tests/v297.test.js`; the wait in `tests/v296` changed on purpose.

### v1.1.196 (Dec 30, 2026) — prices that keep moving between runs, and the time of each one
- **Reported: a stock's price in Holdings was not Google Finance's.** Read three times in ten minutes with the market open, not one of the
  stocks and ETFs had moved, and all of them said "✓ live". They were the prices of five minutes *before* the last refresh.
  - Sheets doesn't ask for a `GOOGLEFINANCE` price again by itself while nothing changes. It is not that Google's come late: formulas
    written in a new sheet gave prices from seconds to three minutes old;
  - in a sheet that already asked for it, Google gives the same price again for a while.
- **Now a trigger updates Holdings' prices every 5 minutes, crypto to the minute and stocks as late as Google gives them:**
  - **crypto** (asked: in real time) from Coinbase, its price and its change of the day, at any hour. A cell can't follow a price by the
    second; `IMPORTDATA` would do it once an hour, and only with the sheet open;
  - **stocks and ETFs**, asked again from the opening in Europe to the close in New York, on weekdays. **They run up to some 20 minutes
    behind**, the delay Google announces. Each time the symbol goes in other capitals ("nVDA", "Price"), so that it is another formula for
    Sheets; that alone does not bring a newer price. A refresh does the same. While a quote loads, or if
    there is none, the last price stays instead of the morning's.
- **"✓ live" is now the time of the price** ("✓ 10:35"), or its day when it isn't today's ("✓ Dec 29"). Google gives it in the time of each
  exchange (seen in a test sheet), so it is taken to the sheet's: as New York's, until a trade "in the future" says it is of London or further east.
- **Never in the way of a run:** with one in progress, the prices wait for the next turn; and a run that finds a turn halfway waits for it
  instead of being skipped. A turn takes a few seconds, of the 90 minutes a day Google gives the triggers of a personal account.
- Scheduled by itself at the first investments update, only with positions: no Setup Wizard needed. 📘 Start here says whether it is.
- **Seen in the real sheet:** after a refresh at 11:19, the crypto was of 11:29 and 11:44 in turn; the stocks were still of 11:19 at 11:29, and of
  11:26 at 11:44. The log of every turn says the time of the price before it ("💹 Prices: … asked again (XYZ was ✓ 10:35)"). Performance, By year and the emails still take the prices of the last run.
- Tests: `tests/v296.test.js`, with quotes that come back the same when asked with the same words, as reported; `tests/v290` compares
  the formulas without their capitals, and `tests/v217` the new source, both on purpose.

### v1.1.195 (Dec 29, 2026) — money received through a Banreservas receipt goes under your own bank
- **Reported: BANRESERVAS, with a negative amount, in "By bank" of someone with no account there.** Another person sent them money from
  Banreservas to their account in another bank. Banreservas' app emails the sender's receipt to who receives the money, too (v1.1.192), and
  the row took the bank of the email: the sender's. (The amount is negative because money received with a category is taken off that
  category, and off its bank since v1.1.186, so that the banks add up to the TOTAL. That stays; *Exclude* is for money that pays nothing back.)
- The receipt names no bank of yours, only the last 4 digits of your account. So your bank now comes from:
  - **its own notice of the same money** (email, statement, or a row typed with its bank), whichever comes first. The row changes of bank and
    nothing else, the parts of a ✂️ split one too. Before, a notice read after the receipt was dropped as a duplicate and the bank stayed wrong;
  - **the Bank you set in Transactions**, when your bank doesn't notify it. It is kept, and the next receipts to that account follow it.
- Until one of the two says it, the row stays under BANRESERVAS, and the log says how to set it.
- A receipt saved before this version doesn't have the account in it: its bank can be corrected in both ways, but the next receipt can't follow it.
- Tests: `tests/v295.test.js`; one in `tests/v292` said that the row stayed under the sender's bank, and changes on purpose.

### v1.1.194 (Dec 29, 2026) — Year-end Positions grouped by account and Kind, and a clearer look for both year sheets
- **Asked:** its rows grouped by account and Kind. Inside an account they went by value alone, so the crypto was in among the stocks. Now
  its cash, then stocks and ETFs, then crypto, each by value (one sold in full, last among its own), with a line where each group starts and a
  darker one where the account changes. The accounts, in Investment Years too: brokers, funds, pensions and the rest, as Accounts in Holdings;
  by value alone, a fund fell between two brokers. By year in Holdings still goes by value. No figure changes. A year already final keeps its order until it is worked out again.
- **Reported: some headers of both sheets were centered and others not.** As in Holdings now: texts at the left, figures at the right, and each
  header as its column.
- **The look, agreed on a mock-up.** In both sheets: a color per account in its own cell, the same in every year, by its place in Investment
  Accounts (none is green, red or yellow, which already mean a gain, a loss and *preliminary*); a dash for a zero; no gridlines, as in Holdings.
  In Investment Years: Status and the rates in the TOTAL row alone, the one they are read from (every row repeated them), and the US$ columns of
  an account already in US$ in grey, since they repeat the ones at their left. In Year-end Positions: "Held before 2026" in place of a sentence
  that did not fit; the header of *Year gain* says why it is empty.
- Tests: `tests/v294.test.js`; the order and the Status of an account in `tests/v293` follow it.

### v1.1.193 (Dec 29, 2026) — a record of each investment year
- **Asked: a record of each year's investment results, and what the money was in.** "By year", in Holdings, works every year out again at
  each update, so a year that had ended could still change. Reproduced: a US$ rate that goes from 60 to 66 moved a finished year's return
  by more than a point, and a new Snapshot took away the realized P/L of what had been sold out before it.
- **Two new sheets, in plain figures, after Holdings:**
  - **Investment Years**: a TOTAL and a row per account. Start, net deposits, dividends, realized P/L, fees, end, gain and return in the
    account's own currency; start, end, gain and return in US$ too; and the rates, the dates and where each value came from.
  - **Year-end Positions**: every stock, ETF, crypto, cash, fund and pension at the end of the year (quantity, cost, price, value, weight,
    unrealized) and what it did in it (bought, sold, dividends, realized P/L, gain), those sold in full included. They add up to the
    year's End US$; if they don't, Holdings says so.
- **A year is *preliminary* from December 25**, worked out again at every update, and *final* from January 8 on, once each balance has its
  December statement and the US$ rates are known — after March 31, with what there is, and its note says what is missing. A final year
  is not touched again. To have one worked out again: Status of its TOTAL row back to *preliminary*, and 📈 Refresh Investments.
- **Pesos are taken at each date's rate**: the start at January 1's, the end at the next January 1's, a deposit in between by its date. The
  next year starts at the rate the last one ended with. 2026 has no year before it: its Rate start, in yellow, is typed once.
- **What nobody knows stays empty.** The gain of a stock held since before 2026 needs its price of January 1, 2026, which the tracker does
  not have, unless the account's first Snapshot is of that day. From 2027 on, Portfolio History has it.
- "By year" shows the years that ended as they were kept, and the next one starts where the last one ended. The record starts with 2026.
- **Performance, "Return since start" and the emails' "Since tracking began" take pesos at each date's rate too.** They took all of them
  at today's, so with the year's rate typed Holdings gave two returns for the same period. Now they are the return in US$, what the peso
  gained or lost included. Without a rate in Investment Years, nothing changes.
- **Seen in the real sheet: Categories stayed in sight after a Refresh Investments.** Putting two new tabs in their place moved, and so opened,
  every tab, hidden ones included. Only the ones out of place are moved now, one that was hidden is hidden again once another is open, and
  Refresh Investments hides the settings tabs at its end, as the other updates.
- **Each action formats its own sheets.** Refresh Investments and ➕ Add Balance or Deposit fitted the columns of every data sheet (8 s in a log);
  now only the investment ones. 🔁 Recategorize from the menu no longer styles the investment sheets: the next update does, so a look changed
  by hand still has its way back. The two new sheets are styled when their rows or currencies change, not at each new figure.
- Found on the way: a past year keeps the cost its sales had, whatever Snapshot comes later; and a broker account with cash and nothing
  bought yet has a value at the turn of the year, its cash.
- Tests: `tests/v293.test.js`.

### v1.1.192 (Dec 28, 2026) — a row copied by hand was lost, and Banreservas' receipt of money you received
- **Reported: a transfer added by hand in Incoming Transfers was gone after 🔁 Recategorize**, and it was in no other sheet. Reproduced with a
  row copied from another one and edited: the copy brings the hidden Id of the first, so the tracker took it for a saved row, did not save
  it, and erased it when it rebuilt the sheet. The same in Bank Transfers. A copy that says something else than the row saved with that Id is now
  a new transfer, with an Id of its own; one left exactly as it was is still not a second one.
- Changing the category of a copied row also changed it in the **original**. A row pasted whole now loses the Id it was copied with at once.
- What is typed over a saved row (its date, name or amount) is undone by the next update, and nothing said so: a notice does now, and says to
  use an empty row. Its Category can still be changed there.
- A date that does not exist read day first ("12/22/2026", typed as text) was saved as October 12, 2027. It goes to Unrecognized with what was typed.
- **Banreservas' app emails the same receipt to who sends the money and to who receives it**, word for word ("realizada desde tu App
  Banreservas"), and it was always read as money sent: a transfer you received would count as spending. Seen in a real email, while the run's
  summary was asking to tick Banreservas. Only your name tells which one you are, so the Setup Wizard has a new optional field, *Your full
  name, as your banks write it*. With it, that receipt is money received, from who sent it, and the sender's tax is not yours. A receipt
  that names two people and neither is you goes to Unrecognized. Without the name nothing changes, and 📘 Start here asks for it to who tracks Banreservas.
- **The same money is not saved twice** when your own bank notifies it too, lists it in its statement, or you had typed it by hand: same
  currency and amount, up to five days apart, and the sender's name or none. The one saved first stays, with its category.
- Found on the way: a Banreservas transfer between your own accounts is Exclude, as in the other banks; and the tax of a receipt that writes it
  without a currency ("Impuestos: 1.80") was not saved.
- Tests: `tests/v292.test.js`.

### v1.1.191 (Dec 24, 2026) — one usual month, in the Dashboard and in the emails
- **There were two.** The Dashboard's is the average of the year's other months; the emails' was the average of the three months before. So
  a category could be over its usual month in one and not in the other, and in only three months a big purchase or a month without
  rent weighed a third. Asked which to keep, with both on real figures: neither guesses the next month clearly better, and the
  Dashboard's is steadier. The daily and the monthly email now use it (`usualMonth`), its rule for fixed costs included: the same amount
  (within 2%) three months in a row is the usual month.
- What changes in the emails: "above your usual month", the usual amounts, and in the monthly one *Usual month* ("avg. of 11 months"), what
  it is compared with and the usual day-to-day pace. From January to March both rules already gave the same months.
- **The end-of-month pace does not change:** a bill still to come is what it cost in the three months before, in both.
- **Found on the way: with a past month on show, the Dashboard counted the month running as one more**, a few days old. On December 2,
  November's usual month was a twelfth lower than on November 30. Only months that have ended count now (v1.1.147 had left the
  running one in on purpose), nor does one ahead with a part of a split payment.
- Tests: `tests/v291.test.js` compares the Year tab with both emails, category by category, over invented years. `tests/v247.test.js` and
  `tests/v211.test.js` changed on purpose.

### v1.1.190 (Dec 24, 2026) — a courier on BDI's Wednesday, and Holdings drawn only when its look changes
- **Reported: a courier paid with BDI on a Wednesday, its 15% day, and the daily email recommended LAFISE's 10%.** BDI's promotion went by
  a list of courier names, and this one's was not in it; LAFISE's rule goes by the category (*Couriers & shipping*, put in by hand). The
  shared list now names the category too, in a field of its own (`alsoCategories`): a version before this one would drop the
  whole promotion on finding in `categories` one it doesn't know. From this version on, such a category is only left out, and logged.
- Found on the way: a card whose monthly **cap** was already reached was still recommended (and "about RD$… back" ignored what was left
  of it); and a promotion of the card you used, below its minimum per purchase, hid another card's that did pay.
- **Holdings was cleared and drawn again whole at every update**, over half of a daily run's calls to Sheets, for a look that rarely
  changes. It is now drawn on paper first, a stand-in that notes what it is told to paint: when that is what the sheet was last painted
  with, only its texts, formulas and chart are written. Another account, a warning, a year more, the size, rows put in by hand or a
  new version draw it whole, and so does 📈 Refresh Investments. In a simulated daily run, 1,473 calls became 581; the log says which it
  was (`🎨 Holdings: …`). The sheet is still emptied before its formulas are written, so prices are asked for again every time.
- If a run is cut, or fails, while Holdings is being updated, the next one draws it whole.
- README and the menu of the English guide were many versions behind: they name every option and every file now, and a test keeps
  them that way. The guide no longer asks for a file to be added for investments.
- Tests: `tests/v290.test.js`. The ones about rebuilding Holdings over itself now ask for it (`redraw`).

### v1.1.189 (Dec 23, 2026) — figures and texts that were wrong
More points of the same regression.
- **Someone with your same first two names was taken for you**, and their transfer was Exclude: only two words were compared. Now the
  whole name counts. You are still recognized when a bank cuts your name, writes "Ñ" as a space, leaves out a surname or uses an
  initial. Too little to know ("Ana Perez" for Ana Maria Perez) is not decided for you, as before. Saved rows are not changed.
- **The daily email of the 1st spoke of a month that had ended as if it went on**: "RD$4,000 more by Dec 31", a pace with bills still to
  come, "this month". It now says how the month ended and what was left of your net income. A card's minimum that was not reached is
  no longer a tip, nor a reason to keep quiet about a card that did pay.
- "Nov 1–31" is "Nov 1–30".
- **A split purchase was one purchase per part** in both emails, and "↳ shop" a merchant of its own. It is one, with its parts still
  listed apart in the daily. Its pharmacy part is not a recurring charge; a bill you split every month is.
- **The cashback of a split purchase counted twice** in the daily email and in the Dashboard's cards, when the card pays by the shop's
  name or there is a promotion there: the row and its parts were added. A promotion's minimum per purchase is of the whole purchase.
- Tests: `tests/v289.test.js`. The promotions tests use a copy of the list that does not change
  (`tests/fixtures/promotions_2026-12.json`): with the live one, each weekly update that removed an expired promotion had to edit them.

### v1.1.188 (Dec 23, 2026) — nothing you type is lost
- **The Setup Wizard, Balance or Deposit and Paste closed 1.5 s after the button**, also when another run held the run lock: nothing was
  saved and what you typed was gone. Each window now closes only when it is saved. If it can't be, it stays open, says why and lets
  you try again. Saving is a short call of its own; the Dashboard or Holdings are updated by a second one, with the window closed
  (if another run starts in between, the message says that your data is saved and how to see it).
- **Unticking a bank in the Setup Wizard deleted its cards.** They are hidden everywhere, kept with their days, and come back when you
  tick the bank again.
- **Balance or Deposit ignored *Kind* for an account already listed.** Picking an account shows its Kind; another one chosen there is
  saved in Investment Accounts, and the summary says so. A Kind of your own is offered too.
- **Reset System left the Year, Cards, Categories and Promotions tabs, the IBKR token** and what the script remembered (statements
  received, payments due). It now deletes them, names them before you confirm, and waits for a run in progress.
- Split: when another run is on, only its window says it (an alert over it could close it).
- Tests: `tests/v288.test.js` runs each window's own script against the tracker. The windows were also tried in Chromium, which found
  that a text appearing on leaving the account moved the button being clicked, and the click was lost; its space is now fixed.

### v1.1.187 (Dec 23, 2026) — what could damage data
The points of the same regression that could lose, repeat or alter rows.
- **Who sent an email.** The bank's address was looked for in the whole "From", where anyone can write it as their name. Only the
  address counts now, by its whole domain (banks, HAPI, AFP Popular, BHD Fondos, Uber).
- **A text from an email could become a formula.** Sheets takes a cell that starts with "=" or "+" for one. Those signs are removed
  from shops, subjects, notes and promotion titles. The tracker's own "+3 more" in the promotions no longer starts with one.
- **A bank's reply that quotes an alert was saved again** as a new purchase: replies and forwards are never read.
- **A transfer to the broker shared with ✂️ Split counted twice**, whole and by its parts. It counts whole; the rows already added for
  the parts are removed from the Investment Ledger by the next update.
- **"Hapi" and "HAPI" were two accounts**, with the balance counted twice and the orders apart from their Snapshot. Capitals and
  spaces no longer matter, also in the days Portfolio History already has. The rows are not changed.
- **A run cut in the middle lost what only the sheet had.** Seven places cleared the rows and then wrote them: Portfolio
  History, the transfer sheets, the notes of Raw_, Unrecognized, a pasted portfolio and the configuration. Each is now one write.
  Transfers typed by hand get their id after they are saved, not before, and stay in their sheet if saving fails. The rates, month
  and cards you typed on the Dashboard are kept while it is built again; a build cut half way went back to the default rates.
- Found on the way: ✂️ Split erased the transfers typed by hand since the last run; and in Unrecognized, a row not seen in
  a run lost its Gmail link.
- Tests: `tests/v287.test.js` stops the run before each of its writes and checks what is left. The simulator refuses a text that Sheets
  would take for a formula.

### v1.1.186 (Dec 23, 2026) — what a full regression found
Eight problems the 899 tests didn't cover, found by running the tracker on real emails, cut files, other days and a separate formula engine.
- **BHD "Transacciones entre mis productos" counted as spending.** Gmail writes the email's bold values as "*…*", so the
  beneficiary was taken for garbled text, the bank's reference was never read and the row had no category (the test's
  example had no bold marks). It is your own money: *Exclude*, named by the account it went to. Rows already saved are fixed by the
  next run; a category set by hand or by a Custom Rule stays.
- **"By bank" didn't add up to the TOTAL.** It took off every transfer received; only those with a category lower what was spent.
- **Cashback earned was too high.** A card's monthly minimum was taken as reached with purchases made on other cards: RD$3,000 in
  restaurants on LAFISE and 3,000 on BHD said RD$450, and it was BHD's 150. The minimum, the progress and the tips now
  share one sum, with refunds taken off. The monthly email says when a card missed its cashback for not reaching its own minimum;
  the daily doesn't call missed what the month can still earn.
- **"Kept 45%" in a year that spent 45% more than it earned.** The sign was lost there and in "Left over": now −45%.
- **A PDF cut short never ended being read** (BANESCO, BDI): every run would have died at the 6 minutes, saving nothing. It now
  goes to Unrecognized with the reason and the run goes on.
- **A purchase at "SUPER OFERTAS" was filtered as an advertisement.** A bank's alert is read whatever the shop is called.
- **BANESCO and POPULAR purchases reversed, voided or pending were saved as normal ones**, and BANESCO's denied ones too. Denied is
  now a decline; the others go to Unrecognized until a real email shows what they do to the original purchase.
- **Five tests were about to fail by themselves**, one from Dec 26. They now have a set day (`load({ now })`), and `GS_NOW=2027-01-02
  npm test` runs the whole suite as if on another day.
- Tests: `tests/v286.test.js`; `integration` and `parsing` follow the BHD change on purpose.

### v1.1.185 (Dec 23, 2026) — crypto's Day as in TradingView
- **Reported:** Holdings said ETHUSD was up 0.24% where TradingView had it down 2.84%. The price was right; the starting point was
  not the same. Since v1.1.134 a crypto's Day counted from 12:00 AM in Santo Domingo, and the crypto market's day turns at 00:00 UTC,
  8:00 PM the evening before: most of that day's fall came in the four hours left out. It now counts from the last daily close
  (00:00 UTC). TODAY and the movers follow, since they are worked out from that column. Stocks were compared with a broker's quotes
  and were right.
- That close comes from the daily candles already read for "30 days", so each refresh makes one request less per crypto. Without
  yesterday's candle the cell is empty: an older close would give the change of several days.
- The daily summary still values crypto at 12:00 AM: it reports your day, not the market's.
- Not changed: a crypto's price, and so its Day, is the one of the last refresh (stocks move by themselves). The guides say so.
- Tests: `tests/v285.test.js`; `tests/v234` follows on purpose.

### v1.1.184 (Dec 23, 2026) — BDI's refunds
- **Reported from Unrecognized:** a BDI "Notificacion de Consumos" with the status DEVOLUCION, a store giving back its verification
  charge minutes later. The reader knew five statuses and not that one. A refund is now a negative purchase at its own merchant, so it
  gets the category that merchant gets and the two net to zero. It isn't paired with its purchase: its time is another one, and it can
  come days later or for part of the amount.
- DEVOLUCION in the body also made the whole email a Cashback, so an approved purchase in the same email would have stopped counting as
  spending. BDI's table is always purchases now.
- A row with a status not known was joined to the next approved row (that row's status, the first one's amount), or left out in silence
  after it. Now the whole email goes to Unrecognized, which says so. A RECHAZADA row alone is counted as declined, not unrecognized.
- A refund is left out of the Uber receipts' matching, which reads amounts without their sign: a trip's receipt would have turned it
  into a charge.
- Not changed, no sample: REVERSADA and ANULADA rows are still left out; an email with only one of them goes to Unrecognized.
- Tests: `tests/v284.test.js`, with an invented fixture.

### v1.1.183 (Dec 22, 2026) — couriers have a category of their own
- **Requested:** LAFISE Clásica pays 10% at couriers, but the rule had no category and no merchants: it was in "Which card for what" and
  no purchase ever counted for the month's progress or the missed cashback. No keyword knew couriers either, so they stayed in
  Unclassified. New category **Couriers & shipping** (Lifestyle, variable), used by that rule: a courier the keywords don't know counts
  once its category is set by hand or with a Custom Rule.
- Keywords: COURIER and the public names (EPS, BM Cargo, Aeropaq, Domex, Vimenpaq, Jetpack, Mail Boxes, CPS, DHL, FedEx, UPS…). Never
  a bare CARGO: "CARGO POR MORA" is a bank charge. They are tried before Groceries and Delivery ("AEROPAQ PLAZA LAMA").
- BDI's Wednesday promotion lists those local names too, as merchants and not as the category: a version without the category would drop
  the whole promotion. A courier it doesn't name, set by hand, doesn't count for that promotion.
- Recategorize moves the saved purchases that match, unless their category was set by hand, so past months change between categories;
  their totals don't. Couriers are left out of the recurring charges, like the other day-to-day categories.
- Tests: `tests/v283.test.js`; `tests/v128` and `tests/v170` follow (26 categories).

### v1.1.182 (Dec 21, 2026) — a bank statement that isn't read is named in the log
- **Reported with the 6 AM log:** "left 1 unread because something in them failed to parse", and no line said which email. A bank
  statement that wasn't read (no PDF, a PDF that couldn't be opened, or one that doesn't add up) went to Unrecognized without a word
  in the log, so it could only be found there. Now each one writes `⚠️ <BANK> statement not read (<reason>): "<subject>" · <PDF>`, as
  the broker emails and the fund statements already did. In an email with several PDFs (sent by hand), each one not read has its line.
- A statement not read is tried again by every daily run (only the ones read are remembered), so the line repeats until it is solved.
- Tests: `tests/v282.test.js`.

### v1.1.181 (Dec 18, 2026) — the usual month of a fixed cost follows its current amount
- **Requested:** a rent of RD$20,000 until August and RD$22,000 since September had a usual month of RD$20,545 in December: an amount
  never paid, and a red bar every month. A **fixed** category whose three months before the one on show were about the same now has
  that amount as its usual month. From January to March those months come from the year before, where needed.
- "About the same" is each of the three within 2% of their average: a subscription in dollars moves with the rate. The usual month is
  that average.
- Three months at zero don't count: an insurance paid once a year keeps the average of the other months, as do variable categories.
- Groups, subtotals and TOTAL in **Usual month** now add up their categories, so they still match. It changes that column of the Year tab
  and what the Dashboard compares with it; the pace and both emails don't change: they already used the three months before.
- Tests: `tests/v281.test.js`; `tests/v211` follows.

### v1.1.180 (Dec 18, 2026) — BDI account statements sent by hand
- **Reported with the email:** BDI had not sent the November statements and a person of the bank sent them, on request: one email
  with both accounts' PDFs, another subject, any range of days. None of it was read. Now an email of BDI about the statements of the
  *Cuentas Digitales* that brings PDFs is read like the monthly ones, every PDF of it; the replies around it, without PDFs, are not.
- Those PDFs come from another program (ASCII85 compression), which the PDF reader now opens.
- In them "Fecha de Corte" is the first day and "Fecha Hasta" the last: the balance for Holdings takes the last one.
- The next monthly statement repeats some of their rows: they are recognized and not saved twice.
- Tests: `tests/v280.test.js`.

### v1.1.179 (Dec 18, 2026) — 📊 Dashboard goes back to the current year
- **Requested:** the menu's 📊 Dashboard puts the Year cell on **Current year**, so a year left there doesn't stay after January 1. To
  see another year, choose it in the cell: the numbers follow by themselves. If the cell was on another year, the month goes back to
  **Current month** too (December 2026 would have become an empty December 2027); otherwise the month chosen is kept.
- Display size and the Setup Wizard rebuild the Dashboard without touching either.
- Tests: `tests/v279.test.js`.

### v1.1.178 (Dec 18, 2026) — Holdings, by year
- **Asked: what happens to Holdings in 2027.** It turns by itself, but its cards count the running year only: on January 1 the dividends,
  fees and realized P/L of 2026 would no longer be anywhere on the sheet. A new table, **By year**, has one row for each and, under it,
  one per account: start, net deposits, dividends, realized P/L, fees, end, gain and the year's own return. It takes the positions'
  width: right under them at 2K / 4K, under the two columns below them at FHD.
- The return is measured as Performance's, between two turns of the year. An account kept by its balance uses its last statement up to
  then, so a December statement that arrives in January corrects the closed year; one with positions uses Portfolio History's day
  closest to January 1 (December 25 to January 3), or a balance typed for those days. Without that value the return is "—" and the
  cell's note says which account lacks it; the other accounts keep theirs.
- A past year with no return, dividends, deposits nor realized P/L (only some fees, say) is not listed.
- Tests: `tests/v278.test.js`.

### v1.1.177 (Dec 18, 2026) — a refund lowers the usual month
- **Seen in the Year tab's new column:** a category with a month below zero (a refund larger than that month's purchases) had a usual
  month that left that month out instead of subtracting it, so the categories added up to more than their group, and the bar turned red
  later than it should. Both emails already subtracted it: now the Dashboard and the Year tab do too.
- A category with more refunds than purchases in its other months shows its negative average in the Year tab, and no usual month in
  the Dashboard's bar.
- Tests: `tests/v277.test.js` checks that categories add up to their group and compares the usual months with both emails'.

### v1.1.176 (Dec 18, 2026) — each category's usual month, in the Year tab; "#ERROR!" under FIXED VS. VARIABLE
- **Asked: where to see each category's average.** It was only in a hidden column of the Dashboard. The Year tab now shows it as
  **Usual month**, between Total and Type: the average of the other months with spending, without the month chosen in the Dashboard
  (January to March: completed with the last months of the year before, v1.1.174). The Dashboard's bars, "vs. usual" and cards read
  that same cell, so the two can't differ.
- **Seen in a screenshot:** "Variable in a usual month" showed #ERROR! since v1.1.174, in both sizes: the usual month started taking a
  row, and this line still gave it a whole range, so Sheets could not read the formula. No other figure read that cell.
- Tests: `tests/v276.test.js` computes the line and checks that no formula of the Dashboard, Year or Cards is written like that;
  it also computes the Year tab's usual months. Three tests that fixed the old columns were changed on purpose.

### v1.1.175 (Dec 18, 2026) — one total and one pace, in the Dashboard and in the emails
- **Found comparing them on the same data:** a transfer without a category was in the Dashboard's TOTAL, while the emails only mentioned it.
  It went out, so the daily and the monthly email count it too, under "Transfers without a category", and say it is in the total. Once
  each: not in the typical day, nor multiplied by the days left. Months with such transfers show a higher total in the emails.
- **The pace:** the Dashboard compared the fixed costs as one sum, so one over its usual (a yearly gym fee) hid another still to pay. It
  now goes category by category, over the three months before, as the daily email. Both give the same number.
- The monthly email's "Fixed" share is of fixed + variable, as the Dashboard's.
- Tests: `tests/v275.test.js` compares the three; `tests/v124`, `v126`, `v246` and `v274` follow.

### v1.1.174 (Dec 18, 2026) — the Dashboard in January, and what a full review found
- **Found simulating January 2027:** a category's usual month is the average of the other months of the year on show, and in January
  there is none: every bar would be red, "vs. usual" and "vs. average" empty, and February would compare with January alone. While the
  year has fewer than three other months, the last ones of the year before complete them (hidden in the Year tab). The emails, which use
  the three months before, were right. SPENT's "vs. previous month" for January is now December, not "n/a".
- **Found reviewing v1.1.173:** the Setup Wizard clears Configuration with its look, and the sheet then counted as already styled. It is
  styled again.
- **The pace** in SPENT and the month table starts on day 5, as in the daily email: on day 1, one purchase was multiplied by 31.
- **The first month ever** has nothing to compare with: its bars are blue, not red.
- **Uber receipts:** one ride alert without a receipt had every receipt of the month read again each morning (13 s on Dec 18). The daily
  run looks for a week, and only among the receipts of those days; Monitor by Date Range still covers its whole range.
- Two leftovers nothing used, `addCustomCategoryRule` and `SHEET_NAME`, are gone.
- Tests: `tests/v274.test.js`; `tests/v211` follows the formulas; the tests' evaluator gives an error for a division by zero, as Sheets.

### v1.1.173 (Dec 18, 2026) — the 6 AM run makes fewer calls
- **Reported (execution log):** the run of 6:57 AM took 299 s of the 360 Apps Script allows, with nothing new to save. A run the
  afternoon before did the same steps two to ten times faster (Holdings' table 7 s instead of 48 s, styles 22 s instead of 58 s): Sheets is
  slower in the morning, so what can be cut is the number of calls.
- **Styles:** every data sheet was styled on every run. Now only the ones whose size, rows, category colors or version changed; the log
  names them ("🎨 Styled: …"). 🔁 Recategorize Saved Transactions still styles all of them, for a look changed by hand. The fitted widths are
  put back only where the run's styling had reset them.
- **Holdings' table:** four writes instead of some 16 per position, and it starts in the order of the last known prices, so it is rarely
  written a second time "by weight".
- **Broker and fund emails** already marked as processed were marked again on every run (4–18 s); now only the pending ones, as the banks'.
- No figure changes. Tests: `tests/v273.test.js`; a widths test of `tests/v180` styles through the new function.

### v1.1.172 (Dec 18, 2026) — the log times the Dashboard's parts and the data sheets; Cards no longer searched for groups
- **Seen in the log of a Refresh Investments:** 39 s between "deposit notices" and "sheet order" with no line. What runs there is the
  format of every data sheet; it now logs its two parts, "⏱ data sheets › styles" and "⏱ data sheets › column widths". Only the
  measure: that part is not faster yet. Building the Dashboard logs its parts too ("⏱ Dashboard › …").
- **Found in the Dashboard's log:** "Cards › groups (56 calls): 9 s". A build records where it folds rows, so the next one removes
  those without searching (v1.1.134); Cards folds nothing, recorded nothing, and was searched whole every time. "None" is now
  recorded too: one last search, then none.
- Tests: `tests/v272.test.js`.

### v1.1.171 (Dec 18, 2026) — Holdings: INVESTED + SAVINGS stands out
- **Requested (screenshot):** it looked like one more table's total. It is the total of everything: now white on the teal of the title
  band, a size larger. Same row height, since at 2K / 4K it can share its row with a position.
- Tests: `tests/v271.test.js`.

### v1.1.170 (Dec 18, 2026) — Holdings: Savings closes with its own total
- **Reported (screenshot):** INVESTED + SAVINGS, right under the savings accounts, read as that table's total. The table now ends in
  TOTAL SAVINGS, and INVESTED + SAVINGS goes apart, an empty row below. The figures don't change.
- Tests: `tests/v270.test.js`; `tests/v265` follows the rows.

### v1.1.169 (Dec 18, 2026) — "vs. usual" says what is past the usual month; cash earns no miles
- **Asked:** shouldn't "vs. usual" show only what is spent past the usual? While the month ran, it compared with a usual month by that
  day (v1.1.146), so a category read "▲ 30%" in red beside a bar still under its usual month. Now, in the month running, a
  category, a group and the TOTAL show only what is past their whole usual month, always in red, and nothing under it. A past
  month keeps ▲ and ▼. The early warning stays in SPENT's pace and in the month table's "vs. average".
- **Found reviewing the Dashboard:** "Your cards" counted a cash withdrawal (Código Cash) as a purchase with the card, with its miles. A
  withdrawal now earns no miles or cashback, counts toward no minimum, cap or promotion, and gives no tip or missed cashback.
- **Titles over their figures:** the month table's (wide, the table now fills its panel) and "Since" in Holdings' Performance. A change that
  rounds to 0% has no arrow.
- Tests: `tests/v269.test.js`; `tests/v211`, `v246`, `v247` and `integration` follow the new rule.

### v1.1.168 (Dec 18, 2026) — Holdings: TODAY only when it is today's
- **Reported (screenshot, before the market opened):** TODAY showed the day before's change. GOOGLEFINANCE's `changepct` is the last
  session's until the next one starts: every morning, weekend and holiday the figure was right and its title wrong.
- **Fix:** the titles of TODAY and TODAY'S MOVERS follow the day of the last trade (`tradetime`) of the largest stock: "LAST SESSION ·
  DEC 17" and "MOVERS · DEC 17" until the market trades today. They are formulas, so they turn by themselves. With no date from
  Google, "DAY CHANGE". Crypto's change is still since 12:00 AM. The figures, Portfolio History and the emails don't change.
- Tests: `tests/v268.test.js`; `tests/v134`, `v210` and `v224` follow the titles, now formulas.

### v1.1.167 (Dec 17, 2026) — the daily email says when a statement arrives, and when one doesn't
- **Requested:** a statement was read silently: it only showed through its cashback, or three days before a payment.
- **Statements received**, in the next daily email: each card, account, fund or pension whose statement was read since the last summary
  sent, with its cut, what is due and when or its balance (and whether a savings account is above its minimum), the purchases the alerts
  missed and the movements that need a category. Not for old emails read by date range, nor for one read again. LAFISE's and QIK's
  say no amount: their PDFs don't give it for certain.
- **A statement that didn't come:** a month and ten days after the last one arrived, said once. Nothing from an account quiet for
  over four months.
- The last statement of each is kept in a script property (`STATEMENT_LOG`), from this version on.
- Tests: `tests/v267.test.js`; `tests/integration` follows `saveTransactions`, which now returns the rows it saved.

### v1.1.166 (Dec 17, 2026) — the total with savings beside Portfolio value
- **Asked:** whether Portfolio value should include the savings accounts. Its figure stays the investments', the same as TOTAL
  INVESTED, Performance and the value over time; with savings accounts, its note now gives the total with them ("US$… w/ savings").
- Tests: `tests/v266.test.js`.

### v1.1.165 (Dec 17, 2026) — savings accounts in Holdings, with the minimum to keep
- **Requested:** to see the balance of savings accounts in pesos and in dollars, when it is from, and whether it is under a minimum.
- **Savings**, a block under TOTAL INVESTED: each account's balance in its currency and in US$, its date, "✓ min. US$…" or "⚠ US$… short",
  and a total with the investments. Money that comes and goes is not a return: these accounts are left out of TOTAL INVESTED,
  Performance, the year's deposits, cash and Portfolio History (`computeHoldings`, `opts.savings`).
- **BDI** "Cuenta Digital" (DOP and USD): the closing balance and the cut date of the statement already read since v1.1.97, only when
  it adds up. Any other account: ➕ Add Balance or Deposit, Kind = Savings. Each balance is a Valuation row, so its history stays.
- **The minimum** goes in a new column of Investment Accounts, in US$ for both currencies. 📘 Start here asks for it and warns when a
  balance is under it.
- Tests: `tests/v265.test.js`.

### v1.1.164 (Dec 17, 2026) — Holdings: every account in RD$ and US$, and Performance's currency
- **Reported (screenshot):** Performance showed amounts with no currency, and a broker's amount in RD$ was nowhere. "Other accounts"
  listed only the accounts kept by their balance, while its total counted the brokers too, so it wasn't the sum of its rows.
- **Accounts** (it was "Other accounts"): the brokers first, each with its positions and cash in RD$ and US$, then the funds and
  pensions by their last statement. The total doesn't change.
- **Performance:** "US$" in its title and in each amount. Two color rules of its "Now · gain" column that never matched are gone.
- Tests: `tests/v264.test.js`; `tests/v134`, `v217` and `v224` follow the new title.

### v1.1.163 (Dec 17, 2026) — a category's usual month counts the months without it
- **Seen checking a Dashboard screenshot:** each category's usual month averaged only the months it had spending in. A trip once a year
  was "usual" every month, the categories' usual months added up to more than the average month, and groups with
  occasional categories looked better than they were. The daily and monthly emails already divided by every month with data.
- **Fix:** `usualOf` divides by the year's other months with any spending. The categories' usual months now add up to the TOTAL's; a
  category of every month doesn't change, and an occasional one shows ▲ in the month it happens.
- Tests: `tests/v263.test.js`.

### v1.1.162 (Dec 17, 2026) — Start here follows the IBKR connection's test
- **Reported:** with IBKR's token renewed and tested well in Connect IBKR, 📘 Start here still said "the last read failed … the token
  has expired", also after Check again. It shows the last read, and the test didn't touch it. A test that works now clears a failed
  read (Start here offers to read the report), one that fails is recorded, and disconnecting forgets it.
- Tests: `tests/v262.test.js`.

### v1.1.161 (Dec 17, 2026) — 📘 Start here, the menu and the guides brought up to date
- **Found reviewing Start here:** two of its buttons did nothing, with no error. "Send Daily Summary Now" (v1.1.90) was missing from
  the sidebar's script, and "Open Promotions" (v1.1.101) from the list of tabs it may open.
- **Start here, new steps:** the password of locked PDF statements, before one fails (with BDI, BHD or POPULAR); the 2K / 4K layout,
  until a size is chosen; Interactive Brokers, while not connected; a possible stock split; this year's sales with no known cost.
  The optional ones don't count as pending. A pension or fund read from its emailed statements no longer asks to type them.
- **Requested:** the menu in groups, with separators: emails and movements, sheets, investments, summaries, settings, and Reset
  System apart. No submenus, so the "📊 Tracker › …" paths in messages and guides still hold.
- **Reported (screenshot):** the bar of "% of income spent" stayed at the left of its card: it ended at how much of the month has
  gone. It is now the whole income, the spent part in green, or orange when the line under it warns.
- **Guides and README:** what the script connects to outside Google was out of date (it said Coinbase only, or nothing): also
  GitHub, for the promotions list, and Interactive Brokers if connected. The Spanish guide explains the Dashboard, Year and Cards;
  the English one drops its old tests and open items sections.
- Tests: `tests/v261.test.js`; `tests/v211` follows on purpose.

### v1.1.160 (Dec 17, 2026) — the Dashboard's cards centered
- **Requested:** the title, the figure and the notes of each card at the top of the Dashboard are centered, as the cards of
  Holdings (v1.1.157), at FHD and at 2K / 4K. The panels below keep their alignment.
- Tests: `tests/v260.test.js`.

### v1.1.159 (Dec 17, 2026) — Holdings' cards without side borders
- **Reported:** the grey lines inside "Return since start" and "Where it is" go away on reloading the tab and come back after a
  while, without a refresh. The sheet is right: the browser misplaces the cards' side borders as the live values change. Neither
  writing those cards earlier (v1.1.156) nor drawing the borders last (v1.1.158, never committed) could avoid it.
- **Fix:** the cards have no side borders. Their background alternates, white and a light teal, to tell them apart; the teal line
  on top stays.
- Tests: `tests/v259.test.js`; `tests/v255` follows on purpose.

### v1.1.157 (Dec 17, 2026) — Holdings' cards centered
- **Requested:** the title, the figure and the note of each card at the top of Holdings are centered, the three together, at
  FHD and at 2K / 4K. The tables below keep their alignment.
- Tests: `tests/v257.test.js`.

### v1.1.156 (Dec 17, 2026) — nothing is written in Holdings' cards once they are drawn
- **Reported (two screenshots):** the grey line inside "Return since start" (L|M) came back after v1.1.155, and there was one
  inside "Where it is" (AB|AC), only in rows 5-6. Those four were the only card cells written again after the wait for
  the prices: a single cell of a merged card with a thick border, already drawn. Likely Sheets redraws it wrongly (the mock
  can't show it); v1.1.155's explanation, the right border, was wrong or not all of it.
- **Fix:** both cards have their formulas from the start and read hidden cells (W3:W6); the return and "where it is" are written
  there at the end.
- Row 3, between the band and the cards, was white when there were no warnings; it is the page's grey.
- Tests: `tests/v256.test.js`; `tests/v134` and `tests/v224` follow on purpose.

### v1.1.155 (Dec 17, 2026) — realized P/L counts the sales before the Snapshot; no line inside the return card
- **Requested:** the Realized P/L card left out the year's sales made before the account's Snapshot. Their cost can be worked
  out: with average cost a sale leaves the average as it was, and a purchase adds its amount. `costBeforeSnapshot` starts
  from the Snapshot's shares and cost and undoes the ledger row by row, newest first (splits too), so each sale gets the
  average it had. Positions, cash and returns don't change.
- It relies on the Snapshot's cost being an average cost and on the ledger having every purchase between the sale and the
  Snapshot. A sale with nothing to go by (sold out before the Snapshot, bought again only after selling out, or purchases
  that don't fit in the Snapshot) is still left out, and the card says so: "1 with no known cost".
- **Reported (screenshot):** a grey line inside "Return since start", between L and M. Its color and width are the cards' own
  border; the likely cause is Sheets drawing the right border of a card merged over three columns where its first column ends
  (the mock can't show it). Holdings' cards now draw only their left side, and their rows are cleared of borders just before.
- Tests: `tests/v255.test.js`; `tests/v254` follows on purpose.

### v1.1.154 (Dec 17, 2026) — Holdings shows what the year's sales gained
- **Requested:** a sale's gain leaves Unrealized P/L, and the money put in another stock starts there at zero, so after
  selling winners that figure can be negative while the account is up. The gain was computed and shown nowhere.
  - **2K / 4K:** a new card, **REALIZED P/L**, beside Unrealized. Return since start moves to L:N, dividends to X:Y, the
    day's movers to Z:AA and "Where it is" to AB:AC.
  - **FHD:** its six cards fill the visible columns, so it goes in the note of Unrealized P/L.
- It is the sale against the average cost, before fees, for this year. A sale before the account's latest Snapshot has no known
  cost in the ledger: it isn't counted, and the card says how many there are. Performance already included all of them.
- Tests: `tests/v254.test.js`; `tests/v224` and `tests/v232` adjusted to the cards' new columns.

### v1.1.153 (Dec 17, 2026) — a stock up over 50% since its purchase keeps its live price
- **Reported:** a position showed "⚠ last known — check symbol", cut by the panel at its right, and stayed at its purchase
  price. The symbol was right. The check that catches a ticker Google maps to another security sets aside a live price
  more than 50% away from the last known one, and that was always the last *trade's*: a recent listing that rose past
  +50% in weeks was frozen there, with its value, P/L and the totals too low.
- **Fix:** the last known price is now the newest of the last trade and the one Portfolio History recorded (in today's
  shares after a split), so the check looks at the jump since the last recorded day. It also covers positions with no
  trade in 90 days, which had no check: a split of one of those is now noticed. From the history the check lasts 30 days;
  after that the live price is trusted, since that symbol had already given a right one.
- The Price column says "⚠ check symbol" or "⚠ possible 3-for-1 split", without "last known — ", so it fits.
- **Also:** a HAPI limit order with a fee of cents counted the fee twice. Its Cost includes the fee (v1.1.38), but a cents fee
  is within the tolerance of that comparison, so the Cost was taken as quantity × price and the fee subtracted again. The
  closest reading wins now. Rows already saved keep their Amount: in the Investment Ledger, a "Limit order" row whose
  Amount is not Quantity × Price needs it corrected by hand (cents).
- Tests: `tests/v253.test.js`; `tests/v217` adjusted to the shorter text.

### v1.1.152 (Dec 17, 2026) — three BHD card statements that "didn't add up"; Subject's width in Unrecognized
- **Reported:** three of BHD's card statements went to Unrecognized, with nothing taken from them. Read with the real PDFs:
  - **Cancelled purchases.** "ANULACION COMPRA" carries the card's last 4 digits like a purchase, so it was added as a debit.
    It is a refund now, saved negative with the merchant of the purchase just above it (same two dates), so it nets in that
    category. Any other "ANULACION …" is not guessed: the statement goes to Unrecognized.
  - **A card that was at 0.** BHD then prints as the previous balance the one after the first day with movements, so the
    balances didn't follow. That is accepted only when the figure is exactly that day's net and the rows alone give the
    closing balance; otherwise nothing is taken, as before.
- **Reported:** Recategorize set **Subject** in Unrecognized back to 260 px, cutting longer subjects and undoing a width set
  by hand. It fits its text up to 420 px and never gets narrower.
- The three statements are read by the next run that covers their dates (📅 Monitor by Date Range), and their rows leave
  Unrecognized.
- Tests: `tests/v252.test.js`, with invented data.

### v1.1.151 (Dec 16, 2026) — cashback read just before the update is announced too
- **Reported:** a LAFISE statement with cashback was read by the morning run, that morning's summary came from a version
  without **Cashback credited**, and after the update the section left it out: it started from the last summary sent,
  whichever version sent it. Now only a summary that could say it counts (its record is marked); otherwise the section
  looks back a week. On the first summary after this update, cashback already announced by v1.1.149–150 can appear once more.
- Tests: `tests/v251.test.js`; `tests/v249` adjusted to the marked record.

### v1.1.150 (Dec 16, 2026) — BHD's credit card statement, with the cashback of Mi País
- **Requested, with a real sample:** BHD emails the card's statement from another address (`servicios@bhd.com.do`), as a
  PDF locked with the cédula, and the tracker didn't look for it. It is read now with the password saved in the Setup
  Wizard (`parseBHDCardStatement`): purchases without an alert, the card payment, and "AHORRO MI PAIS", the program's
  cashback, which the daily email then announces in **Cashback credited** (v1.1.149).
- The PDF's text has no labels for its first page and one amount per row. A purchase is known by the card's last 4 digits
  and the rest by their concept; a concept not known sends the statement to Unrecognized. Rows, the total line, the
  first page and the balances must all agree, in both currencies, or nothing is taken.
- **Card payments due** gets BHD's balance and date (not the minimum: the text doesn't say which amount it is).
- Not seen yet: rows in dollars, interest or charges, a refund.
- Tests: `tests/v250.test.js`, with a fixture of invented data.

### v1.1.149 (Dec 16, 2026) — the daily email says when a bank credited cashback
- **Requested:** know from the daily email that a bank paid cashback. Banks send no alert for it: the tracker learns of it
  from the card's statement, days after the credit, so "credited yesterday" would almost never show anything. The new
  section **Cashback credited** lists, per bank, the cashback rows *saved* since the last summary that was sent, with the
  day the bank credited them. It only appears when there is something new.
  - A summary that fails or is cut off doesn't lose it: the record of the run keeps when the last one was sent
    (`lastSent`, `lastSummarySentAt`), and the next summary starts there.
  - Cashback dated more than about two months back (a *Monitor by Date Range* over past months) is not announced.
  - It is information only: cashback is still neither income nor less spending.
- The month's tile is now **Cashback (est.)**: it is worked out from your purchases and each card's program, not what a bank paid.
- Tests: `tests/v249.test.js`; `tests/v245` changed on purpose (the tile's name).

### v1.1.148 (Dec 15, 2026) — ignored emails stop counting as unread, LAFISE transfers between your own accounts, no alerts over small amounts
- **Reported (a daily email):**
  - **"1 email couldn't be read (left unread in Gmail)"** with nothing open in Unrecognized. An email that can't be read
    is tried again on every run of its month, and the count didn't look at its Status: one set to **Ignore** (an empty
    statement PDF the bank had already resent) would be announced every morning until the month ended. Ignored emails are
    now left out of that count, in the daily email and in the run's summary (`unreadEmailCounts`). They are still
    tried, so a later version that can read one still does.
  - **"Public transport & parking: RD$250 so far this month, already above your usual month (RD$83)"** — one parking.
    The only condition was 5% over the usual month; now also at least RD$500 over it (`SUMMARY_ABOVE_USUAL_MIN`), in the
    recommendations and in the bars of "Where this month is going" (one function, `isAboveUsual`).
- **Found while checking it: LAFISE's "Aviso de transferencia entre cuentas propias"** (a new template) writes the
  currency before the amount ("Monto: USD 25.00"; "Aviso de transferencia en banco local" writes it after). The notice's
  reader didn't find the amount, and an older one saved it as "LAFISE Transfer (ref: …)" with no category. Both orders
  are read now: between your own accounts, it is *Exclude*; a failed one is filtered.
- Tests: `tests/v248.test.js`, with a fixture of invented data.

### v1.1.147 (Dec 14, 2026) — a usual month leaves the month on show out
- **Reported (screenshot of the Dashboard after v1.1.146):** a usual month (hidden M, the grey part of each bar, "vs.
  usual", "Variable in a usual month") was the average of every month of the year with spending — the month on show
  too, half of it while it runs. That lowered it and exaggerated the rises: a category at about +40% by this day (as
  the daily email counts it) showed ▲80%. Now the average of the year's OTHER months with spending (`usualOf`). A past
  month on show is compared with the others, the running one included.
- The month chart's axis said "RD$0K" at zero: its format has a zero section, "RD$0".
- Tests: `tests/v247.test.js`; `tests/v211` and `v246` changed on purpose (the usual month's formula and values).

### v1.1.146 (Dec 14, 2026) — the Dashboard: the daily email's pace, the month running compared fairly, shorter chart labels
- **Requested (screenshots of the Dashboard and the Cards tab):**
  - **Pace:** "pace RD$…" was linear (so far ÷ days × days in the month), so a rent paid on day 2 counted as if paid
    every day — the Dashboard said about a third more than the daily email. Now the email's method (v1.1.65): fixed
    costs once, plus a usual month's not paid yet, and only the rest extrapolated (hidden L3; N3 the usual fixed costs,
    without the month running).
  - **The month running against whole months:** "Groceries ▼63%" with 45% of the month gone. While the month runs, a
    variable category is compared with its usual month × the month gone, a fixed one with its whole usual month, a group
    with the sum of its categories', the TOTAL by its pace. The month table says **"In progress"** for it and compares
    it by its pace with the average of the other months (M3), which no longer counts the partial month. The legend says so.
  - **Chart labels** in thousands ("RD$112K"): the full amounts overlapped. The table under it has them.
  - **"gross 3,400"** → "gross US$3,400" (the income's currency), and "net RD$…".
  - **"Your cards"** said "—" for cards with no minimum to track: now what each earned this month ("RD$… back this
    month", by the same rules as the summaries) or, for a miles card, "≈ … miles this month" at the Dashboard's rate
    (`milesPerUsd` in `CARD_PROGRAMS`). Not for two cards of one bank (which one was used isn't saved).
  - **Cards › "Which card for what":** a card that pays the same on every row (BDI's "15–20% on set days and
    merchants", POPULAR's miles) says it once, in one cell down its column.
- Found by the new tests: the first draft wrote `D/M*H3` (no parentheses) for the prorated comparison.
- Tests: `tests/v246.test.js` (the test evaluator learned SUMIF, COUNTIF, SUMPRODUCT, AVERAGEIF, OR, MAX and
  `TEXT(…,"yyyymm")`); `tests/v211`, `v225` and `integration` changed on purpose (the formulas, one more format rule).

### v1.1.145 (Dec 14, 2026) — the daily email: one chip for the typical day, the month's cashback so far
- **Requested (screenshot of the daily email):**
  - **The typical day once:** it was in a chip ("Above a typical day, not unusual"), a line ("+35% vs. a typical day
    (RD$…)") and a tile. Now one chip: "+35% vs. a typical day (RD$…) · not unusual" (or "· one of your highest in 60
    days"). With a big one-off purchase or fixed costs that day, the line that explains them stays.
  - **Cashback tile** in place of "Typical day": the month's cashback so far by the cards used, and what the best card
    each time would have added (`missedCashback(...).earned`, as the monthly email) — to act on while the month runs.
    Without cards configured, the typical-day tile as before.
  - **"This month"** compares with the month before at the same day ("Nov 1–13: RD$…") instead of repeating the share
    of net income, which the bar below shows.
  - **Plurals:** "3 purchases" (was "purchase(s)").
- Tests: `tests/v245.test.js`.

### v1.1.144 (Dec 14, 2026) — a category typed with other capitals is that category
- **Reported (screenshot of the monthly email):** "Loan Payments" and "Payments to People" — typed with other capitals
  — were categories of their own in the summaries: the loan counted as variable spending and could show next to
  "Loan payments" as a second row. The Dashboard was right (SUMIFS ignores case). Now a name that is one of the
  categories but for case and spaces is that category (`canonicalCategory`): in the daily and monthly summaries, the
  card rewards, `isFixedCategory` / `categoryGroup`, and Custom Rules — read as the category, and the sheet gets the
  category's name on the next update (with the old one-to-one names). A category of your own stays as you typed it.
- Tests: `tests/v244.test.js`.

### v1.1.143 (Dec 14, 2026) — the monthly email's recommendations and recurring charges
- **Requested (screenshot of the monthly email's end):**
  - **Recurring charges:** a fast-food meal and a tank of fuel, once a month at a similar amount, came out as a "new"
    charge and as a price change. Day-to-day categories (groceries, restaurants, delivery, rides, transport, fuel,
    shopping, going out, cash) are left out (`RECURRING_SKIP_CATEGORIES`): one purchase a month there is a habit, not
    a charge. Bills, subscriptions, insurance and the like still count.
  - **Above the usual month:** a category at 2× its usual month or more says "…, usually RD$… a month." instead of
    "9000% above" (a usual month of a few pesos made the percentage meaningless).
  - **Plurals** in the data line and the daily tips: "1 new transaction · 1 email couldn't be read", "1 transfer this
    month has no category" (was "transaction(s)", "email(s)", "transfer(s) … have").
  - **Investments:** "Since tracking began (Jun 30, 2025)" (was "2025-06-30"), `summaryKeyDate`.
- Tests: `tests/v243.test.js`; `tests/v124`, `v126`, `v132`, `v135` and `v176` changed on purpose (they fixed the
  "(s)" texts and the ISO date).

### v1.1.142 (Dec 14, 2026) — the cashback earned in green
- **Requested (screenshot of the monthly email):** the Cashback tile showed the amount earned in orange whenever some
  cashback was missed, which read as bad news. The amount is green when something was earned; what was missed stays
  in the line under it ("≈ RD$… missed"), and the purchases behind it in "By bank".
- Tests: `tests/v241.test.js` (a case with some cashback missed).

### v1.1.141 (Dec 14, 2026) — the monthly email: a readable calendar, the day-to-day pace, the month's cashback
- **Requested (screenshot of a monthly email):**
  - **Calendar:** the shades were relative to the single highest day, so one big purchase left every other day in the
    lightest shade. The darkest shade now starts at the 90th percentile of the days with spending (`calendarHeatTop`).
    Under it, the day-to-day pace (no fixed categories) against the usual months' — each over its own days — and the 3
    highest days, each with what weighed most that day: an email has no hover to tell.
  - **Categories:** a change of 2× or more (or down to half) reads "was RD$… in <month>" instead of "+900%".
  - **Plurals:** "94 purchases", "1 transfer has", "3 months" (was "purchase(s)", "transfer(s) have"…).
  - **Said once:** the share of net income was in a chip, a tile and the bar, and "vs. <month>" in a chip and a tile. The
    net-income chip goes; the "vs. <month>" tile becomes **Cashback**: what the cards used earned by their programs and
    the day's promotions (each rule's and promotion's cap applied; `missedCashback(...).earned`), with what the best card
    each time would have added.
  - The plain-text part: the categories get their heading (they followed the highest days without one).
- Tests: `tests/v241.test.js`; `tests/v126.test.js` changed on purpose (it fixed "2 subscription(s)", "1 transfer(s) have").

### v1.1.140 (Dec 14, 2026) — the monthly email groups its promotions like the daily one
- **Requested (screenshot of a monthly email sent by hand):** "Promotions in <month>" still had a box per promotion
  (BDI's eight in a column, each repeating "15% back"), while the daily summary groups them by card and rate since
  v1.1.135. Now it uses the same `groupPromotions` and `ekPromotionGroups`: per card, one box per rate, a line per
  merchant in bold with its days or dates and terms in grey; the plain-text part too. A line whose text already says its
  dates ("Dec 11–13") doesn't add "until Dec 13" (`dated` entries). The daily summary is unchanged.
- Tests: `tests/v240.test.js`; `tests/v206.test.js` changed on purpose (it fixed the old one-line-per-promotion text).

### v1.1.139 (Dec 14, 2026) — the programs' terms beside the cards (2K / 4K)
- **Requested (screenshot of the Cards tab):** the programs' terms sat under "Which card for what", far from the cards.
  At 2K / 4K they go beside "Credit cards", in Q:U ("📜 Terms of each program"): each program's on its card's row
  (two lines of 8 pt in the row's 36 px), a program on two rows once; the general notes (paid by MCC, and the like) on
  the rows under the cards, up to two. Matched by product, not by order (a BANESCO note beside LAFISE's row would mislead):
  `cardTermsLayout` (pure). A table that isn't the configured cards (an older Dashboard's), no program note, or more
  general notes than fit: they stay under the matrix, as before. FHD unchanged.
- Tests: `tests/v239.test.js`.

### v1.1.138 (Dec 14, 2026) — the Cards tab at 2K / 4K
- **Requested:** with 🖥️ Display size on 2K / 4K, the Cards tab used B:O only and everything piled up below. The
  promotions now go to the right, in Q:U (card · promotion · % · when · terms), beside "Which card for what" — its rows
  are all 32 px, so the list stays even (the credit cards' rows are 36, their notes wrap); one line per cell, clipped,
  so nothing stretches the matrix's rows. Where they come from ("BANESCO, BDI, LAFISE by themselves · others in 🏷️
  Promotions") sits at the right of their title. The visible columns add up to 2,190 px (at most 2,360).
- The list shares its rows with the matrix, so its empty rows are left white instead of hidden (v1.1.137 hides them in
  FHD). The daily refresh finds the layout from the named block (five columns wide at 2K / 4K). FHD is as before.
- Tests: `tests/v238.test.js`.

### v1.1.137 (Dec 14, 2026) — the Cards tab's promotions without empty rows
- **Reported (screenshot of the Cards tab):** "Promotions of your cards this month" showed five empty striped rows under
  15 promotions (the block holds 20). The rows without a promotion are hidden on every refresh (the build and the daily
  run) and shown again when there are more.
- More promotions than the block holds were dropped silently: the last row now says "+N more — every one in 🏷️
  Promotions". Within a rate, the first date a promotion runs comes first (Dec 14 before Dec 18), then the weekday.
- Tests: `tests/v237.test.js`.

### v1.1.136 (Dec 14, 2026) — fix: a card tip that contradicted the month's progress
- **Reported (screenshot of the daily email):** "Card rewards this month" said how much LAFISE restaurants still needed
  for 10%, and a tip right under it said a coffee paid with LAFISE "earns 5% with your BHD Mi País". v1.1.129's tips
  took a purchase toward a minimum not reached yet as earning nothing — but if the month gets there it earns 10%, more
  than BHD's 5%. Now there is no tip while the card used may still pay more than the other card.
- The minimum also counted every bank's purchases of the kind; it counts that card's, as the progress block does.
- Tests: `tests/v236.test.js`; v229 follows on purpose (its tip counted a POPULAR purchase toward LAFISE's minimum).

### v1.1.135 (Dec 14, 2026) — promotions grouped by rate
- **Requested (screenshot of the daily email):** "Promotions this week" had one box per promotion — BDI's eight in a
  column. Now, per card, one box per rate ("20% back", highest first) with a line per merchant or category: its name in
  bold, its days and terms (minimum, cap) in grey, ordered by its first day of the week (Monday first). Promotions with
  the same days, dates and terms share a line ("Liquor stores, Toy stores"); when all of a card's end on the same day,
  the date is said once, beside the card ("all until Dec 31"). BDI's week went from 8 boxes to 2.
- The same grouping for today's promotions (each card's group carries its promotions now) and for the Cards sheet's
  list: by card, rate and weekday, the card and the rate only on their group's first row, the merchant and rate in bold.
  `groupPromotions` (pure) builds the groups; `ekPromotionGroups` and `promotionGroupsText` draw them.
- Tests: `tests/v235.test.js`; v201 and v204 follow on purpose.

### v1.1.134 (Dec 14, 2026) — Holdings: a fast rebuild, even rows, a readable value chart, crypto's day and 30 days
- **Reported (execution log):** "investments › holdings table: 195 s", and "⏱ Holdings › old borders and notes: 1 s" —
  so v1.1.133's guess (the whole-sheet `setBorder`) was wrong: 159 s went before the clean-up, in removing the last
  build's folded groups, which asked every row's depth up to row 600 and every column's up to 30 (~630 calls to
  Sheets, about a quarter of a second each there). Each build now records where it puts its groups (script property
  `SHEET_GROUPS`, per sheet) and the next removes those (a few calls); with no record, or a group not where it was
  recorded, it scans only up to the last used row and column. Holdings and the Dashboard share it; the log says
  "⏱ <sheet> › groups (N calls)" and "⏱ Holdings › reset". To confirm in the next runs.
- **Reported (screenshot):** Positions' rows of uneven height. At 2K / 4K the Performance and "Value over time" titles
  set 28 px on rows they share with positions (as the Dashboard's right column did, v1.1.112): only FHD, where the block
  is under the positions, sets it now. And Holdings' rebuild never reset row heights, so another layout's survived:
  every row starts at 21 px.
- **"Value over time"** was a flat line on an axis from 0 to 30000: the axis now runs from a little under the lowest
  day to a little over the highest, in round steps (`chartAxisWindow`), formatted US$ (the axis and its data column).
- **Crypto's "Day" and "30 days"** (empty: GOOGLEFINANCE has no crypto history) come from Coinbase: the day against
  12:00 AM (the hourly candle the daily summary already uses), the 30 days from its daily candles (one request per pair,
  all at once), drawn from the closes written in the SPARKLINE. The day counts in TODAY and the movers; Portfolio History
  still keeps no session change for crypto (the daily summary values crypto at midnight by itself).
- Tests: `tests/v234.test.js`; v129 follows on purpose (Coinbase's candles are requested too).

### v1.1.133 (Dec 14, 2026) — fix: clearNote(), and a clean-up that can't stop a build
- **Reported (execution log):** "❌ Error during investments: TypeError: all.clearNotes is not a function". v1.1.131
  called `Range.clearNotes()`, which Apps Script doesn't have — it is `clearNote()` — and the test mock had been given
  the same wrong name, so every test passed. The investments step stopped with Holdings half reset (its merges broken,
  not rebuilt); opening the Dashboard would have failed the same way. That run also spent 3 minutes before the error,
  where the only new call was v1.1.132's `setBorder` over the whole sheet (the likely cause; to confirm with the new
  "⏱ <sheet> › old borders and notes" line).
- `clearSheetLeftovers` calls `clearNote()`, covers the rows a build uses (the last build's last row, at least 200)
  instead of every row, logs its time, and only logs a failure: tidying never stops a build. The mock has only
  `clearNote()`, and a test fails if the code calls `clearNotes`. Tests: `tests/v233.test.js`; v231 follows.

### v1.1.132 (Dec 14, 2026) — no old borders through the cards; Holdings with today's rate
- **Reported (screenshot of Holdings at 2K / 4K):** grey vertical lines through the cards in rows 4-6 — at H|I, L|M
  ("2026 · DIVIDENDS") and AA|AB ("Where it is"). They were the cards' left and right borders of another layout (FHD's
  K:L and M:N, or an older build's), left under the cards merged over them now: borders outlived the rebuild, as
  number formats (v1.1.122) and notes (v1.1.131) did. Reproduced in the mock by switching FHD → 2K / 4K (and back); the
  Dashboard had one too (FHD's month box, D2|E2, inside the wide subtitle). `clearSheetLeftovers` removes every border
  and note before each rebuild — Dashboard and Cards, Year, Holdings (which now also calls `clearFormats()`).
- **Seen in the same screenshot:** Holdings said "RD$ at 59.50" while the Dashboard had Google's 61.93 — the daily
  run updated the rates after the investments step. The "rates" step now runs before it.
- Tests: `tests/v232.test.js`; v229 and v231 follow on purpose.

### v1.1.131 (Dec 14, 2026) — no notes left on empty cells
- **Reported (screenshot):** the Dashboard showed note marks on empty cells (I5, J5, J32, L12, L15). Sheets' `clear()`
  and `clearFormats()` leave notes, so every rebuild kept the notes of each earlier layout — the rates' note, the cards'
  lines and "Not spending" where they used to be; switching the display size added the other size's. The Dashboard
  and Cards (`resetDashboardSheet`), Year and Holdings now clear their notes before rebuilding; the notes of the
  current layout are written again.
- The test mock keeps notes through `clear()` like Sheets (and `clearNotes()` removes them), so a rebuild that forgets
  them fails. Tests: `tests/v231.test.js`.

### v1.1.130 (Dec 14, 2026) — the band: month and year in the middle, the rates at the far right
- **Requested:** after v1.1.129 put the rates under the month and year, the month and year filters go in the middle
  of the band and the exchange rates at its far right. FHD (band B:K, its middle D:F only ~220 px): the month (row 2)
  and the year (row 4) stacked, each input merged over E:F, the subtitle over B:C; the rates in H:K. 2K / 4K (band
  B:X): the month and year side by side in H:K, the middle, and the rates in U:X, past the hidden helpers M:R. The
  rates' inputs are on row 2 and Google's under them on row 4 ("rates follow Google" / "rates edited …" under the label).
- Every position is in one map, `dashBand(wide)`; the month and year helpers (C3, E3) and the currency conversions
  read the cells from it, and the named ranges move with the size, so switching the size keeps what you chose.
- Tests: `tests/v230.test.js`; v195, v200, v211 and v229 follow on purpose.

### v1.1.129 (Dec 14, 2026) — the band's controls together, rates that follow Google, daily tips from the programs
- **Requested (screenshot):** the Dashboard's band had the month and year in H:K and the three rates spread over C:K,
  COP under the month. The rates now sit under the month and year, in the same four columns as "Your cards" below:
  H "💱 DOP per 1", I:K USD · EUR · COP (the currency inside the cell's format), Google's rate under each, and
  "rates edited Dec 14" / "rates follow Google" under the label. Both sizes; the named ranges move (RATE_USD/EUR/COP,
  RATE_UPDATED), so Holdings, the Year tab and the summaries are unchanged, and a Dashboard of v1.1.128 keeps its rates.
- **Reported:** the rates still had the September default (59.50 per US$ against Google's ~61.9). While no rate is
  edited (no date), the daily run's new "rates" step copies GOOGLEFINANCE's (kept in the hidden row 3, `RATE_GOOGLE`)
  into the yellow cells. Edit one and the date is stamped and the three stay yours; delete the date to give them back
  to Google. A rate still loading, or less than half / more than double the one in the cell, is skipped.
- **Requested:** the daily summary's card tips used a fixed list (pharmacies → BHD, supermarkets and utilities →
  BANESCO). They now follow each card's program — the monthly's rules (`CARD_PROGRAMS`): a purchase on another bank's
  card that one of yours pays more for, the promotion of that day counted for the card used, at least RD$10 back. A
  card whose minimum the month hasn't reached is named only when the card used earned nothing ("once the month
  reaches RD$5,000 there (RD$1,500 so far)").
- Tests: `tests/v229.test.js`; integration, v127 and v211 follow on purpose.

### v1.1.128 (Dec 14, 2026) — card rewards count the calendar month
- **Reported (screenshot):** "Card rewards this cycle" said "RD$… more by Dec 14" for a LAFISE card that closes on the
  14th. The banks compute the base cashback — its minimums and caps — on the whole previous calendar month, not on the
  billing cycle that ends on the statement day. The progress toward a minimum or a cap now counts from the 1st of the
  month and runs to its last day ("RD$… more by Dec 31"); a purchase of Nov 20 no longer adds to December's minimum,
  and one of Dec 16 still does. It no longer needs the card's statement day.
- The daily summary's section is "Card rewards this month"; "Your cards" on the Dashboard follows. The program notes
  say "calendar month" (BANESCO SuperCashBack's "closes the day before the cut" is gone), and the card notes of the
  Dashboard still at their v1.1.127 default are upgraded. `billingCycle` is replaced by `rewardsMonth`.
- Tests: `tests/v228.test.js`; v178, v204, v205, v209 and v227 follow the month on purpose.

### v1.1.127 (Dec 12, 2026) — "Your cards": a line that fits beside the bar
- **Reported (screenshot):** a card's progress showed the daily summary's whole sentence ("Gyms: RD$… of RD$… this
  cycle. RD$… more by Dec 1…"), cut by the cycle's bar beside it. The card shows a short line now — "Gyms: RD$… of
  RD$… · RD$… more by Jan 14", or "cap reached (RD$… back) · until …" — and the whole sentence is the cell's note.
  The summaries keep the sentence.
- `dashboardCardSummary` gives a fifth value, the whole sentence. Tests: `tests/v227.test.js`; v209 follows it on purpose.

### v1.1.126 (Dec 12, 2026) — the wide sheets fit 2560
- **Reported (screenshots at 2560, 100 %):** the Dashboard's column X ran past the window (December's bar of the month
  chart cut) and so did Holdings' AC (its US$ and "Return · annual." cut, "statements Nov 30" too); SHIBUSD's avg cost
  (a crypto price with eight decimals) was cut in F. In the screenshots Sheets leaves the columns about 2,390 px, not the ~2,490 assumed.
- Narrower columns: the Dashboard's C, D, K and the third panel (S:X 165 → 145); Holdings' weight, market value, 30 days
  and the right panel; Holdings' F wider. The visible columns add up to at most 2,360 px (the Dashboard with B at its
  widest), checked by a test.
- Tests: `tests/v226.test.js`; v224 and v225 follow the new widths on purpose.

### v1.1.125 (Dec 12, 2026) — the Dashboard for 2K / 4K
- **Requested** (the mock approved): with 🖥️ Display size on 2K / 4K, the Dashboard has three panels. The categories
  (B:F), and your cards, by bank and not spending (H:K) keep their columns and the hidden helpers stay in M:R, so the
  daily card refresh, the named ranges and every formula are unchanged; the third panel goes in S:X, past the helpers:
  the month chart and its table, open — the table shares its rows with the categories, so it can't be a folded group.
- Two more cards over it: FIXED VS. VARIABLE (the two-part bar, both amounts and shares, the usual variable month) and
  INCOME & DEDUCTIONS (gross → net, every line in the note); the income lines stay folded, under the three panels.
- The month table's columns are one map (`MT`): its formulas, the chart's series and ranges and its highlight follow it.
  Changing the size rebuilds the Dashboard and Holdings. FHD is as it was.
- Tests: `tests/v225.test.js`.

### v1.1.124 (Dec 12, 2026) — 🖥️ Display size, and Holdings for 2K / 4K
- **Requested** (a layout for 1440p screens; the mock approved): 📊 Tracker › 🖥️ Display size — FHD (1920 wide, the
  default, unchanged) or 2K / 4K (2560 wide; 4K at 150 % Windows scaling is the same width). Kept in the script
  properties: the Setup Wizard rewrites Configuration. The layout is in the sheet, so it is the spreadsheet's.
- **Holdings, wide** (`holdingsLayout()`): the positions keep their columns (B:P, every reader of Holdings unchanged)
  with avg cost, cost basis and dividends open; the right panel goes in X:AC, past the hidden helpers R:W, so on screen it
  sits beside them: Other accounts at its top, Performance, the value over time (10 rows). Three more cards: CASH, TODAY'S
  MOVERS (the best and worst changepct of the day) and WHERE IT IS (the two largest accounts, the rest under them).
- Found by rendering the wide sheet from the mock before shipping: the band, the warnings and the notes merged across
  R:W, over the value-over-time data that runs down U:V from row 1; and Other accounts, on the positions' rows, wrote
  its hidden date into R, the price source the live-price wait reads. No merge crosses R:W now (the band's accounts go
  over the panel, the warnings are painted on), and the wide layout keeps that date in W.
- `columnLetter()` (past Z) and `ensureColumnCapacity()`; the mock appends columns. The Dashboard's wide layout is next.
- Tests: `tests/v224.test.js`.

### v1.1.123 (Dec 12, 2026) — the month chart lost its RD$
- **Reported (screenshot, right after v1.1.122):** column H showed its text again, but the month chart's labels and axis
  read "12345.678" and "100000". v1.1.122 wrote '0.###############' on every cell of a rebuilt sheet: that is what
  Sheets reports for the automatic format, but written it is a fixed one, and the chart's series no longer took the RD$
  of the cells they read.
- Only the cells still hidden by `;;;` get a visible format now, and the chart's series carry `RD$` themselves. The
  sheets v1.1.122 already touched keep the fixed format: every other visible number sets its own format (checked by
  listing, in the mock, the cells with a number or a formula and no format: only hidden helpers and text).
- Tests: `tests/v223.test.js`; the mock reads number formats back (`getNumberFormats`).

### v1.1.122 (Dec 12, 2026) — the Dashboard's column H showed no text
- **Reported (screenshots), diagnosed in the real sheet** with a temporary script that logged each cell of H: the
  values and formulas were there, the displayed text was empty, and the number format was `;;;`. Up to v1.1.115, H was a
  hidden helper formatted `;;;` ("read by formulas, not shown"); from v1.1.116 it is the right panel's first column (card
  names, "By bank", bank names, "Not spending", "Fixed RD$…"). The rebuild's `clear()` and `clearFormats()` left that
  format in place: only the two titles outside the old range showed.
- Every rebuilt sheet (Dashboard, Cards, Year, Holdings) sets all its cells back to the automatic number format before
  writing (`resetNumberFormats`).
- The test mock already kept number formats through `clear()`; the tests never started from an old sheet. Tests:
  `tests/v222.test.js`.

### v1.1.121 (Dec 12, 2026) — Holdings texts that ran past their cells
- **Reported (second screenshot of Holdings):**
  - the Positions title's note ("avg cost · cost basis · dividends: + above the columns") was cut on the left: it spans
    the last four columns now, not two;
  - the dividends card's note ran past the card's edge: the deposits in whole numbers ("deposits RD$… + US$2,346");
  - Performance's "▼ 9.9%  ·  after 180 d" ran over "Now · gain" beside it: a return not yet annualized shows alone, and
    the cell's note says it is annualized after 180 days.
- Tests: `tests/v221.test.js`; v210's dividends note follows the new wording on purpose.

### v1.1.120 (Dec 12, 2026) — BANESCO card statements with interest or charges
- **Reported (screenshot of Unrecognized):** two older BANESCO card statements, read again by date range, went to
  Unrecognized: "fees or interest in the summary (not seen yet: how they are listed is not known)".
- The two real statements, read in memory, show how: interest ("Interes Mes Corriente", "Interes Mes Anterior") and
  charges ("Cargo Por Emision Tc Principal", "Cargo De Seguro De Robo Y Fraude") are ordinary debit rows, already in
  "Consumos/Débitos" and the total line. "Intereses del corte" is the sum of the interest rows; "Comisiones" counted only
  the insurance, not the card's issue charge.
- They are read now and saved in **Bank fees & taxes** (a Custom Rule still wins). The statement is still all or
  nothing: the interest rows must equal "Intereses del corte" and the charge rows must reach "Comisiones".
- Tests: `tests/v220.test.js`; v185's two fee cases follow the new check on purpose.

### v1.1.119 (Dec 11, 2026) — Holdings, from the first screenshot of the new layout
- **Reported (screenshot):**
  - the cards cut ("US$12,345.6…"): whole dollars, 18 pt;
  - shares, a crypto's price and an account's name cut: wider shares, price and market value (K is also Performance's
    account);
  - "Where it is" showed 2 of 4 accounts: the last build's notes were folded where it is now, and rows a folded group
    hid stay hidden once the group is removed — every rebuild shows all rows first;
  - Other accounts' "Units × unit price · as of" cut (E is narrow while F:H are folded): it spans E:I now; the currency
    column is gone (the value says RD$ or US$; the currency is kept hidden in S for the US$ formula);
  - "✓ Coinbase · 2026-12-11 19:39" overflowed the table: "✓ Coinbase" (the time stays in the hidden text).
- Tests: `tests/v219.test.js`; v215 and v217 follow the hidden currency and "✓ Coinbase" on purpose.

### v1.1.118 (Dec 11, 2026) — the Dashboard build stopped on the Year tab
- **Reported:** "Exception: Sorry, you can't freeze columns which contain only part of a merged cell" in
  `buildYearSheet`. The Year tab froze columns A:B under its title, merged B:P; Sheets refuses a freeze that cuts a
  merged cell, and the Dashboard build stopped there. The Year tab freezes its header rows only (the grid fits the width).
- The test mock now refuses such a freeze too, on every sheet, rows and columns: the tests missed it because the mock
  accepted it.
- Tests: `tests/v218.test.js`.

### v1.1.117 (Dec 11, 2026) — Holdings of the approved mock
- **Requested** (the mock redrawn "as Sheets allows", approved):
  - a **teal band** naming the accounts and the latest statement; the page grey, every block white;
  - six cards on columns never folded (B:C · D:E · I:J · K:L · M:N · O:P);
  - **positions in the mock's order**: ticker, account, the **weight as a bar** and its %, the folded avg cost / cost
    basis / dividends (F:H, one group), shares, price, market value, day, P/L, P/L %, 30 days, and the price with its
    sign — **✓ live** / **⚠ last known…**. The source's own text stays in a hidden column: the live-price wait and the
    split hint read it, unchanged;
  - the TOTAL row says how many positions, and the day's change of all of them;
  - **below, side by side**: Other accounts (value, units × unit price · as of, currency, US$) with TOTAL INVESTED and
    **"Where it is"** at the left; **Performance** (account, since, start, net deposits, now · gain, return · annualized)
    and **Value over time** at the right;
  - the notes last, folded, with **every warning** — Performance's funding gaps included (they only reached the band).
- Every column is in one map, `HC`: the live-price wait reads the source from `HC.sourceRaw`, the refresh reads the
  market values from `HC.value` (Portfolio History records them as before). Tests read the columns by name
  (`tests/holdings_rows.js`).
- Tests: `tests/v217.test.js`. Tests that counted Holdings' columns (v129, v133, v134, v135, v148, v156, v181, v182,
  v210, v215) read them by name now, on purpose.

### v1.1.116 (Dec 11, 2026) — the Dashboard of the approved mock, and a Year tab
- **Requested** ("there are still many differences"; then the mock redrawn "as Sheets allows", approved): v1.1.109–114
  moved blocks and added columns but kept the year grid on the Dashboard, which held every column to a month's width.
  - **Year tab**: every category by month (the heat map), its type, the TOTAL, the share of net income and the
    fixed / variable subtotals. The Dashboard reads its numbers from there (`Year!$C$n:$N$n`); the Year tab reads the
    year, the month and the rates by their names. Built right after the Dashboard's controls, before the rest.
  - **The Dashboard's own widths**: left B:F (category · bar · spent · % · vs. usual), right H:K, helpers in hidden M:R.
  - **The band**: the month and year on row 2, the three rates with Google's under each and the day you edited them.
    The subtitle says the day of the month ("day 11 of 31").
  - **Cards**: SPENT against **the same days of the month before** ("vs. Nov at day 11: ▼ 8%", never past that month's
    end) and its pace; % of income against how much of the month has gone; TO REVIEW with the transfers without a
    category and the **emails not read** (Unrecognized, New).
  - **Categories**: the bar first, against the usual month; the usual month itself hidden (the bar and "vs. usual" read
    it); the type on the Year tab.
  - **Income & deductions**: its title has every figure (gross · ARS · AFP · ISR · other → net), folded below.
  - **Your cards**: two rows a card — its name and days; what it needs now and **a bar of the cycle's progress**.
  - **By bank** largest first (sorted from hidden Q:R); **Not spending** and **Fixed vs. variable** as bars.
  - **Month by month**: the chart across the page (amounts on the bars, if Sheets takes the option), its table folded;
    a link to the Year tab.
- Found by a test: "the same days of the month before" ran into the month on show when the day was past the previous
  month's end (October 31 against September).
- Tests: `tests/v216.test.js`; the test evaluator reads other tabs and named ranges. Tests that fixed the old layout
  (integration, v127, v159, v162, v170, v195, v200, v209, v211) follow the new one on purpose.

### v1.1.115 (Dec 11, 2026) — Holdings' figures: pension "cash", other accounts without US$, cut cards, a fund counted twice
- **Reported (screenshot of Holdings):**
  - **"AFP Popular · Cash (≈)" among the positions.** Since v1.1.108 the AFP and fund statements add their contributions
    as Deposits, and a Deposit made cash — on top of the balance that already holds it. An account kept by its balance
    (Valuation, no positions) has no cash now; its deposits still count as deposited this year and in Performance.
  - **"Value (US$)" of Other accounts empty**, so TOTAL INVESTED left them out, and the portfolio's RD$ note was empty.
    Most likely cause: rebuilding the Dashboard removed and re-created the named range RATE_USD, and formulas that
    named it (Holdings', built before) were left in error, which their IFERROR showed as blank. A named range is now
    moved (`setRange`), never removed; and Holdings' formulas fall back to the rate the build read.
  - **Cards cut ("US$21")**: three of the six cards sat on the columns v1.1.110 folds (E:F, L). They are on B · C:D ·
    G:H · I:J · K:M · N:O now.
  - **"BHD Liquidez" next to "BHD Liquidity Fund"**, the same fund twice in Other accounts and Performance: the
    statement looked for a Fund account with the fund's word ("Liquidez"); an account named in English hasn't it. Now
    the only Fund account with the issuer's name (BHD) is taken. Rows already filed under "BHD Liquidez" are not moved
    by themselves (they are the user's to rename).
- Tests: `tests/v215.test.js`; v134 and v210 follow the cards' new columns on purpose.

### v1.1.114 (Dec 11, 2026) — the month chart was empty
- **Reported (screenshot):** "Spending by month" said "Add a series to start visualizing your data". Its months are in the
  month table, folded since v1.1.113, and its two series in the hidden columns Q:R; Sheets leaves hidden rows and columns
  out of a chart unless the chart is told otherwise. Now `setHiddenDimensionStrategy(SHOW_BOTH)`.
- The Fixed vs. variable bar spanned only J:M: its two amounts sat in N:O. They are in the hidden Q:R now, and the bar
  spans the panel.

### v1.1.113 (Dec 11, 2026) — the Dashboard looks like the approved mock
- **Reported:** "I don't see the Dashboard looking like the mock." v1.1.109–112 moved blocks and added columns, but kept
  the old look. Now, as close to the mock as a sheet allows:
  - **panels on a grey page**: every block is white on a light grey background, so the blocks read as cards;
  - the **Month, Year and rates** sit inside the navy band;
  - the KPIs in the mock's order — net income, spent, **% of income spent against how much of the month has gone**
    ("month 35% gone · ✓ on track", the bar green, orange when ahead of pace), remaining, and **to review** with how
    many transfers have no category;
  - each category's **bar measures this month against its usual month**: blue up to the smaller of the two, then grey
    up to the usual month (under it) or red past it (over it) — a sheet's bar can't draw the mock's marker line;
    "Usual month" replaces "Monthly avg"; Type is still written (the fixed/variable sums read it) but unseen;
  - **Spending by month** comes first, across the page, in its own panel; the month table is folded under it (+);
  - **Not spending** as bars (what each line is moved to its note); **Fixed vs. variable** as one split bar with the
    amounts and shares under it; a card's ⚠ in orange.
- Not possible in a sheet: rounded corners, chips, the marker line in a bar.
- Tests: `tests/v211.test.js` (+4); v209 and the integration test follow the folded month table and the new rule.

### v1.1.112 (Dec 11, 2026) — "#VALUE!" under SPENT and in the income title; the right column's titles
- **Reported (screenshot):** SPENT's note and the "Income & deductions" title showed `#VALUE!`. Both used
  `TEXT(x,"RD$#,##0")`, and in a TEXT format the D is the day of a date. Now `"RD$"&TEXT(x,"#,##0")` (the title since
  v1.1.109, the pace since v1.1.111). A test checks no formula in the workbook puts RD$ inside a TEXT format.
- The rows of Fixed vs. variable, By bank and Not spending's titles were still taller: a section title set its row to
  28 px, and on the right that row is a category's too. Only the left column's titles set it now.

### v1.1.111 (Dec 11, 2026) — the Dashboard in the mock's style; "Your cards" on one line each
- **Reported:** after v1.1.109 the Dashboard looked the same, only with the cards moved to the Cards tab — and the
  category rows beside "Your cards" were taller. v1.1.109 changed the layout, not the style; and "Your cards" wrapped
  its text (the card's name and days on two lines, long notes on two or three), so Sheets grew those rows, which the
  categories share. Now each card is one line, clipped at the cell: the card's name, then its days and what it needs
  now; a long text is whole in the cell's note.
- **The mock's style:**
  - SPENT adds the month's **pace** while the month runs (spent so far ÷ days gone × days in the month);
  - categories get **vs. avg** (this month against its usual month, ▲ red above +10 %, ▼ green below −10 %), and those
    with nothing this month are grey; the bar keeps column E alone;
  - **Spending by month** shows the month on show in the accent and the rest grey (two stacked series in the hidden
    columns Q:R);
  - **Fixed vs. variable** gets bars, like By bank.
- Tests: `tests/v211.test.js`; v209 and the integration test follow the one-line cards and the three new rules on purpose.

### v1.1.110 (Dec 11, 2026) — a more compact Holdings; BANESCO's older card statements
- **Reported:** BANESCO card statements from January to September 2026, read again by date range, went to Unrecognized
  ("the statement's cut date was not found"). Until October Banesco used another layout: each description on the line
  BEFORE its row, amounts without "RD$" ("29/08/2026 31/08/2026 109401 2,085.00", a credit in parentheses), and the cut
  date and the closing balance a line after their labels. Both layouts are read now (January, April, August, September
  and October checked against their totals); a missing cut date never takes the payment date that follows it.
- **Holdings (requested, the second half of the redesign):**
  - a **warnings band** at the top (row 3): the first warning — including Performance's funding gaps — and how many more;
  - six cards: value, **TODAY** (each position's change of the day, from the hidden changepct column), invested, unrealized
    P/L, return since start, and the year's dividends with fees and deposits;
  - positions gain **Day** and **30 days** (a SPARKLINE of GOOGLEFINANCE's closes; none for crypto) after the fixed
    columns B–M, which Portfolio History and the live-price wait read as before;
  - **folded** (+ above the columns): avg cost and cost basis, dividends; and the notes under the tables;
  - **"Where it is"**: ranked bars of the accounts with US$ and share, instead of the allocation pie.
  - A rebuild removes the previous build's groups first.
- Tests: `tests/v210.test.js`; the mock spreadsheet has column groups. v132 and v134 follow the cards and the pie's
  replacement on purpose.

### v1.1.109 (Dec 11, 2026) — a more compact Dashboard, and a Cards sheet
- **Requested:** a more compact Dashboard without losing anything it shows. Agreed on a mock-up first; this is its
  first half (Holdings comes next).
- **Income & deductions** moved under the categories, as a **folded group of rows** (the + at the left opens it); its
  title shows the net income. The **year at a glance** is folded too — it stays on the Dashboard, because every figure
  above reads from it.
- **"Your cards"** at the top right: one row per card, with its statement and payment days and what it needs now — a
  payment due (the statement's amount, or the day), how far this cycle is from a minimum or a cap, or its best
  promotion today. Written by the Dashboard build and by every daily run (named range `DASH_CARDSUM`).
- Under it: fixed vs. variable, by bank and what isn't spending, as before.
- **New sheet "Cards"** (right after the Dashboard): the card table (`DASH_CARDS`), the promotions of your cards
  (`DASH_PROMOS`) and "Which card for what" with its notes — reference, not what changes every day. A card table typed
  on an older Dashboard is still read from there.
- A rebuild removes the previous build's row groups before making its own.
- Not verified in a real sheet yet: how Sheets draws the folded groups next to the chart of "Month by month".
- Tests: `tests/v209.test.js`; the mock spreadsheet now has row groups (a depth below 0 throws, as in Sheets). Six tests
  follow the move on purpose (the card table, "Which card for what" and the promotions are on Cards; the income block
  is in B and C).

### v1.1.108 (Dec 11, 2026) — AFP Popular and BHD Fondos statements read by themselves; BDI's column
- **Requested:** with the PDF password saved (v1.1.97), read the pension and fund statements instead of typing their
  balances (➕ Add Balance or Deposit). New file `15_fundStatements.gs`, read with the broker emails:
  - **AFP Popular** "Notificación de Balance" (monthly): the balance → a Valuation of the pension account; what the
    contributions to date grew since the previous statement → a Deposit, so Holdings doesn't count your own
    contributions as return (the first statement read has none: it is where the account starts). The six-monthly
    "Estado de Cuenta periodo …" repeats it and is skipped.
  - **BHD Fondos** "ESTADO DE CUENTA - FONDO DE INVERSIÓN" (monthly): units × the unit's value at the cut → a Valuation;
    the month's contributions and redemptions → a Deposit and a Withdrawal. Units × value must give the final balance,
    or it goes to Unrecognized. The fund's fact sheet (the other PDF) is not read.
  - The account is the one already in Investment Accounts (a Pension account with "AFP" in its name; a Fund account
    with the fund's name), or a new one ("AFP Popular", "BHD Liquidez"). A balance typed by hand for that account and
    day stays: the statement's is not added.
- **"Which card for what":** BDI's Visa Clásica has its own column, "15–20% on set days and merchants" (its yearly program
  and monthly promotions), never the pick; up to 5 cards.
- Tests: `tests/v208.test.js` (invented statements in the real layout); v205 and v207 follow BDI's column and the 5
  columns; v124 accepts the sender afppopular.com.do.

### v1.1.107 (Dec 11, 2026) — POPULAR Mastercard MileagePlus in the card catalog
- **Requested:** the card could only be set up as "Other card". It is now in the catalog with its public terms (Popular's
  product page and benefits guide): 1 United MileagePlus mile per US$1, or its RD$ equivalent, on every purchase; 2,000
  miles with the first use. Miles, not cashback: in "Which card for what" it has its own column ("Miles (1 per US$1)")
  and a note, and a cashback card stays the pick where one pays; the summaries compute no cashback for it.
- **To do by hand:** in the Setup Wizard, pick "Mastercard MileagePlus" for POPULAR (instead of "Other card…") and save.
- Tests: `tests/v207.test.js`.

### v1.1.106 (Dec 11, 2026) — promotions by month
- **Requested:** banks publish a month's promotions at a time (not always on the same day), and a month ahead is what
  helps to plan. The shared list now records, per bank, the last month it published (`banks`, `data/promotions.json`);
  the scheduled task runs every Monday and on days 1–5 of each month, and compares with the file.
- **Daily summary:** "New promotions published" — once, when a bank publishes a new month ("BANESCO published its
  January promotions: 5 for your cards"). The first time, what is already there is only noted. The shared list is
  fetched once per run.
- **Monthly summary (on the 1st):** "Promotions in <month>" — the month that starts, by card, with when each runs
  ("Thu–Sun", "Dec 11–13").
- **Dashboard:** the block lists the promotions of your cards from today to the end of the month — or of the next one,
  once a bank has published it — with when (up to 20 rows).
- BDI also publishes monthly promotions; where is not confirmed yet, and the task looks for them.
- Tests: `tests/v206.test.js`; the v1.1.104 Dashboard test follows the new columns.

### v1.1.105 (Dec 11, 2026) — "Which card for what" built from the programs' terms, for your cards
- **Requested:** the Dashboard's table was written by hand for LAFISE, BANESCO and BHD (and the LAFISE Visa Gold's apart),
  whatever cards you had. It is now built from `CARD_PROGRAMS` (`14_rewards.gs`), the same terms the summaries compute
  with: a column per card you set up in the Wizard (up to 4, two of one bank named by the card; with no card set up,
  the three programs as before), a row per kind of spending some program pays (`SPENDING_KINDS`, with its MCC and the
  tracker's category), "Everything else" last. The pick: the highest rate; a minimum per cycle is named, with the best
  card without one as the fallback. An "Other card" with a cashback typed in the Wizard gets a column (that rate on
  everything); a card with no program in the tracker (BDI's Visa: no base cashback) is named in a note, its promotions
  being in the block below. The tint of the picked card follows the columns.
- The table's content didn't change for the three programs (checked row by row); `CASHBACK_MATRIX`, its Gold version
  and `cashbackMatrixFor` are gone. The summaries' messages now name the kind of spending ("Gas stations", not
  "Fuel & vehicle").
- Tests: `tests/v205.test.js`; v178 and the integration test rewritten for the new table (on purpose). A v1.1.90 test
  that failed now and then is fixed: it read the clock twice, so "6 minutes ago" was sometimes 5.99.

### v1.1.104 (Dec 11, 2026) — card rewards in the summaries; promotions on the Dashboard
- **Requested:** make the summaries more useful. New file `14_rewards.gs`: each card program's terms as rules the
  summaries compute with (`CARD_PROGRAM_RULES`: LAFISE 10/10 Clásica and Gold, BANESCO SuperCashBack, BHD Mi País, QIK).
- **Daily — card payments due** (first, after the total): from the card statement when one was read (BDI and BANESCO
  give the balance, the minimum and the date; kept in the script properties), until card payments since its cut cover
  it; otherwise from the payment day in the Setup Wizard. Three days ahead.
- **Daily — card rewards this cycle:** how far each rule is from its minimum (LAFISE pays nothing below it) and which
  caps are reached, for the billing cycle that ends on the card's statement day. A bank with two of your cards is left
  out (alerts don't say which card).
- **Daily — Mondays:** the week's promotions of your cards, with their days, in place of today's.
- **Daily — shorter:** "Last 7 days" with no spending, "Transfers to review" with nothing open and "Card & cashback
  tips" with none are left out.
- **Monthly — cashback left on the table:** each purchase against the best of your cards that day (a program's rule,
  its minimum reached in the month, or a promotion), instead of three fixed rules; the biggest named.
- **Monthly — recurring charges:** one charge a month from the same merchant at a similar amount, in any category; new
  ones and price changes go to the recommendations.
- **Dashboard — "Promotions of your cards this week"** under "Which card for what", rewritten by every daily run.
  "Which card for what" itself is still written by hand for LAFISE, BANESCO and BHD.
- Approximations, said in the code: banks pay by MCC, which alerts don't carry (rules match the tracker's category or
  the merchant's name), and one category can hold two of a program's (LAFISE restaurants and fast food).
- Tests: `tests/v204.test.js`; v126 (the new wording of the missed cashback), v127, v178 and the integration test (a
  new named range) updated on purpose.

### v1.1.103 (Dec 11, 2026) — today's promotions grouped by card
- **Requested:** in the daily summary, "Promotions today" lists the promotions under each of your cards, the card with
  the best one first. A line no longer names the days of the week (the list is today's) and the shared list's titles
  no longer repeat them ("Zara", not "Zara, Mondays"); dates read "until Dec 31". Up to 8 promotions.
- Tests: in `tests/v201.test.js` and `tests/v202.test.js`.

### v1.1.102 (Dec 11, 2026) — a shared list of promotions: BANESCO, BDI and LAFISE
- **Requested:** promotions of BANESCO, BDI and LAFISE without typing them. They are read from each bank's site outside
  the tracker — BANESCO's pages, LAFISE's own promotions file (the JSON its page reads), BDI's yearly picture — into
  `data/promotions.json` in the repository, and the tracker downloads it with the daily summary (one request; if it
  fails, the summary goes on with the sheet's rows). A scheduled task proposes updates as a pull request, reviewed
  before they count (`tools/promotions-update.md`). Popular and BHD refuse automated requests and are not included.
- **Eligible cards:** each promotion lists the cards it applies to. BANESCO's name Clásica, Gold, Platinum and Black
  and exclude Super Cashback, so a Super Cashback gets none of them. BDI's apply to every Visa BDI.
- **Minimums:** a minimum per purchase (BDI) is checked before a tip; one accumulated over the promotion (BANESCO) is
  shown. The Card column of the sheet takes a list too ("Clásica, Gold").
- First list (Dec 11): 11 BANESCO promotions for December, BDI's 2026 program (8) and 10 LAFISE promotions for
  December (their eligible cards and caps are in PDFs not read yet).
- Tests: `tests/v202.test.js` (also checks the shared file itself).

### v1.1.101 (Dec 11, 2026) — Promotions: the banks' offers in the daily summary
- **Requested:** use the cards' active promotions in the recommendations. Each bank's promotions page was checked (from
  the list at eficredit.do): only BANESCO's has its promotions as text; LAFISE's is filled by JavaScript, BDI's are
  pictures, Popular's came empty and BHD's refused the request. So the tracker doesn't read the pages: the promotions
  live in a sheet, typed by hand for now (a shared list kept outside Apps Script is the next step).
- **New sheet `Promotions`** (📊 Tracker › 🏷️ Promotions; file `13_promotions.gs`): bank, card (empty = any of the
  bank's), category or merchant keyword, % back, days ("martes", "Fri-Sun", "lunes y jueves"), from, until, cap, notes.
  Only your banks and cards from the Setup Wizard count; a promotion out of its dates is left out by itself.
- **Daily summary** (in "Card & cashback tips"): the promotions running today, and for yesterday's purchases, a
  promotion of another card that would have paid more back (up to its cap).
- **📘 Start here** names a row that can't be read (a bank, %, category, days or date that isn't valid).
- Tests: `tests/v201.test.js`.

### v1.1.100 (Dec 11, 2026) — "Current year" fits in its cell
- **Reported:** the Dashboard's Year cell (one 86-px column, v1.1.95) showed "Current yea", cut on both sides. It now
  takes two columns (F4:G4), like Month. Its value stays in F4, so nothing that reads it changes.
- **To do by hand:** open 📊 Tracker › 📊 Dashboard once after pasting this version.
- Tests: `tests/v200.test.js`.

### v1.1.99 (Dec 11, 2026) — two more merchants categorized
- **Pizzarelli** → *Restaurants & cafés*, and **HYM** (how BDI writes H&M) → *Shopping & home*. Both were Unclassified.
  Rows already saved change with 🔁 Recategorize Saved Transactions or the next daily update.
- Tests: `tests/v199.test.js`.

### v1.1.98 (Dec 11, 2026) — BANESCO card statement with a balance in your favor
- **Reported:** the October BANESCO card statement, read again by date range, went to Unrecognized: "the summary (balances,
  debits, credits) was not found". The card had been overpaid, so its previous balance is printed negative, and the
  reader (v1.1.85) accepted no minus sign. Now it does, for the previous and the closing balance; the rows still have to
  add up. The real statement reads its 12 rows.
- **Not changed:** the layout before October 2026 (August and September seen: the merchant on the line above its
  amount) is still not read.
- Tests: `tests/v198.test.js`.

### v1.1.97 (Dec 11, 2026) — password-protected statements: BDI's card and accounts, POPULAR's account
- **Requested:** BDI's card statement is a PDF locked with the cédula, and so is POPULAR's account statement. Both went
  unread (a locked PDF only said "not supported yet").
- **The password is typed once, in the Setup Wizard** (🔐 PDF Statements). It is kept in the *user* properties: only the
  Google account that saved it can read it, while the script properties (the IBKR token) can be read by anyone who can
  edit the sheet. It is never written to a sheet, the log or an email, and the window only says whether there is one. It
  can be deleted there; Reset System deletes it too. Without it, or with the wrong one, the statement goes to
  Unrecognized saying so, 📘 Start here points to the Wizard, and the next run tries again.
- **New file `12_pdfDecrypt.gs`:** PDF's standard protection in plain JavaScript (RC4 40 and 128 bits, AES 128 and 256),
  with no service: the PDF is opened inside Apps Script. Pictures are skipped.
- **BDI credit card statement:** purchases without an alert are added, the ones already saved are recognized. The text
  doesn't say which column an amount is in, so credits are told by their concept and the rows must add up to the total
  line, or nothing is taken. The only sample has purchases alone.
- **POPULAR checking account statement:** every credit (Incoming) and debit (Transfer; card payments as Card Payment; the
  weekly 0.15% tax as one row at the cut date). A Código Cash withdrawal is matched with its email. Checked row by row
  against the balance and against the totals: three real statements add up.
- **BDI account statements** (pesos and dollars, AES-256): deposits, withdrawals and the interest withheld. Their PDFs take
  the cédula as the *owner's* password, not the user's, so both are tried, as any PDF reader does. Four real ones add up.
- **Not read:** POPULAR's credit card statement (no totals to check it against); it is filtered.
- Tests: `tests/v197.test.js`, with PDFs encrypted by the test itself and invented data.

### v1.1.96 (Dec 8, 2026) — an empty statement PDF says so
- **Reported:** a BANESCO savings statement (Dec 4) went to Unrecognized as "Statement not read: Error: PDF: no
  document catalog", which reads like a bug in the PDF reader. The attachment was **15 bytes**: the `%PDF-1.4` header
  and nothing else. Banesco resent the statement two days later, complete, and that one is read and adds up.
- **Fix:** a PDF without a single object now fails with "the bank sent an empty PDF (N bytes) — it usually resends the
  statement; once it arrives, set this row's Status to Ignore" (Unrecognized's Status list is New and Ignore; there is
  no "resolved"). A PDF that has objects but no catalog keeps the old message: that one is not empty, something else
  is wrong with it.
- Tests: the v1.1.52 test that expected "no document catalog" from a PDF without objects now expects the empty-PDF
  message (that input is exactly the new case), and checks the old message with a PDF that has objects.
- Tests: a v1.1.29 run test began failing by itself on Dec 8. It ran with the real today and expected the price sanity
  check in GOOGL's formula, but that check is only written while the last price is at most 90 days old
  (`SANITY_MAX_AGE_DAYS`, v1.1.31), and the fixture's Sep 8 buy turned 91 days old. The code was right; the test now
  accepts either form (both price GOOGL live with 320 as the fallback). The age rule keeps its own fixed-date test.
- Nothing to do by hand. The Dec 4 row shows the new reason on the next run; set its Status to Ignore.

### v1.1.95 (Dec 3, 2026) — the Dashboard's year follows the calendar ("Current year")
- **Found while checking what the change to 2027 needs:** the Dashboard's Year cell (F4) held the number its first build
  wrote, and every rebuild kept it. The period is `DATE(F4, MONTH(TODAY()), 1)`, so on January 1, with Month on "Current
  month", the Dashboard would have shown **January 2026**, and "Month by month" and the year grid would have stayed on
  2026, until someone typed 2027.
- **Fix:** the Year cell is now a dropdown with **Current year** (the default), the last five years and the next. Every
  formula reads the year from a new hidden helper, E3 (named `DASH_YEAR_NUM`): the chosen year, or today's on "Current
  year". A year typed or picked as text ("2025") works too; anything that isn't a year from 2000 to 2100 falls back to
  the current one instead of breaking `DATE()`.
- **Existing Dashboards:** the number in F4 was written by the first build, not chosen, so the first rebuild with this
  version (📊 Dashboard) sets it to "Current year", as v1.1.21 started the month on "Current month". A year picked after
  that is kept by every rebuild.
- Tests: the evaluator that computes the Dashboard's formulas moved to `tests/dashboard_eval.js` (now with IF, AND,
  YEAR, MONTH, MATCH, TODAY and errors that IFERROR catches) and takes the day to use as today. The v1.1.62 arithmetic
  test now passes a fixed day: with real today it would have failed by itself on January 1 (its rows are 2026's).
- **To do by hand:** open 📊 Tracker › 📊 Dashboard once after pasting this version.

### v1.1.94 (Dec 3, 2026) — shorter note on HAPI "deposit arrived" rows
- **Reported:** confirmed in the real sheet that the v1.1.93 row works (a deposit funded through Airtm became a
  Deposit), but its note, "Deposit arrived (HAPI email) — a Deposit unless a bank transfer near its date already counts
  it", spilled over the next columns of the Investment Ledger.
- **Fix:** the note is now "Deposit arrived (HAPI email)"; the rule it described is in the code and in the v1.1.93 entry.
  The note is also the marker `settleDepositNotices` uses to find these rows, so the v1.1.93 text is still recognized,
  and every row that carries it is rewritten with the short note on the next refresh. A note typed by hand that only
  starts the same way is not the marker.
- Nothing to do by hand.

### v1.1.93 (Dec 2, 2026) — HAPI's "Your deposit arrived" email is read, with its amount
- **Reported:** Holdings warned that HAPI purchases since the start exceeded the recorded deposits. A recent deposit was
  missing. It had been funded through Airtm (HAPI's payment partner), so there was no bank transfer to HAPI's collection
  account for the deposit keyword to find, and HAPI's email about it was skipped as "not an order or a dividend".
- **Cause:** HAPI replaced "Deposit Completed" (no amount, kept as a Notice since v1.1.42) with a new template, "Your
  deposit arrived 🟢" (HTML only), which says "USD <amount> is now in your buying power". The reader only knew the old
  subject.
- **Fix:** the new email is read as a Notice **with its amount**. On every refresh, `settleDepositNotices` makes it the
  Deposit unless another Deposit of the account (a bank transfer to HAPI, or one typed by hand) lies in the window used
  for notices (7 days before to 2 after). So a deposit funded from a tracked bank is not counted twice, and one funded
  through Airtm is counted. The decision is made again on every refresh: a row promoted before its bank transfer was read
  goes back to a Notice. Only rows carrying the email's note are switched, never rows typed by hand. An email without an
  amount is not guessed (it goes to Unrecognized).
- Nothing to do by hand: the next run reads the email again (it is in the month it searches) and the warning goes.

### v1.1.92 (Nov 27, 2026) — a new card's activation notice and its optional services are not transactions
- **Reported:** after a new BDI credit card was ticked in the Setup Wizard, the 6 AM run sent two of its emails to
  Unrecognized as "Amount not found": "your credit card is activated" and the bank's answer to a request to cancel the
  card's optional services. Neither moves money; both quote the monthly cost of those services (RD$120.00), and BDI is a
  strict bank, so nothing was guessed and they were left unread in Gmail.
- **Fix:** "se encuentra activada", "ha sido activada", "tarjeta activada" and "servicios opcionales" join the
  non-transactional words (for every bank: other banks send the same notices). As with the rest of that list, an email
  whose bank extractor finds a real movement is still read.
- Nothing to do by hand: the next run reads both again (they were left unread and are in the month it searches), files
  them as filtered, and their rows leave Unrecognized.

### v1.1.91 (Nov 22, 2026) — the daily summary no longer makes two Apps Script calls per row
- **Reported:** the 7:47 AM daily summary of Nov 22 was sent, but took 270 s. The v1.1.90 timings said where:
  `investments` 64 s, `investments: crypto prices` 0 s, `investments: brief` 151 s, `build` 51 s. So it was not
  Coinbase. Sent by hand on Nov 20, the same summary had taken 24 s.
- **Cause:** `normalizeDateForCompare` (the day of a date, `yyyy-MM-dd`) made two calls to Apps Script for every
  Date: `Session.getScriptTimeZone()` and `Utilities.formatDate()`. Every pass over Transactions, Portfolio History
  and the Investment Ledger calls it once per row. Counted in the test harness with 80 days of history (25
  positions) and 2,500 transactions, the summary made **~23,200 calls**. Each call costs between about 1 ms and
  10 ms depending on the morning. That is how the same work took 24 s one day and 4½ minutes (or more than 6, the
  cut-off of Nov 20) another. The history grows every day, so it was only going to get slower.
- **Fix:** the time zone is read once per execution, and each instant is formatted once and remembered. The rows of
  a day in Portfolio History share one instant, and Transactions saves its dates at noon of the day. The same summary
  now makes **~310 calls**. Dates come out the same. The 6 AM run, recategorize and everything else that compares
  days use the same function, so they get faster too.

### v1.1.90 (Nov 20, 2026) — the daily summary records and times its steps, and says when one wasn't sent
- **Reported:** the 7:47 AM daily summary of Nov 20 ended "Timed Out" at 360 s (Apps Script's 6-minute limit) and
  no email arrived. No other run was going on, it hadn't happened before, and sent by hand the same morning it took
  24 s. Its log held only "Exceeded maximum execution time": the summary logged nothing before sending, so there was
  no telling which step took the time. The cause is not known. The likely suspect is the only call outside Google,
  Coinbase's 12:00 AM crypto prices (v1.1.74; `UrlFetchApp` takes no timeout), but a stall in Sheets or Gmail fits too.
  Nothing in the code was changed on a guess: this version makes the next occurrence say where it happened.
- **Each step is timed in the log** (`⏱ summary › settings`, `transactions`, `investments`, `investments: crypto
  prices`, `investments: brief`, `build`, `send`), like the 6 AM run's.
- **Each step is recorded before it starts** (script property `FT_SUMMARY_RUN`), because a cut-off at 6 minutes runs
  no catch or finally. A summary that fails records its step and error. A sent one is recorded as sent.
- **The next summary says when the previous one wasn't sent**, with the step and the reason (cut off at the limit,
  or the error). It does so once and whatever sections are on. 📘 Start here shows the same thing on the daily email
  step, with a **Send Daily Summary Now** button (added to the functions the sidebar may call). One that started less
  than 6 minutes ago counts as still being sent.

### v1.1.89 (Nov 17, 2026) — a reminder before IBKR's token expires
- **Asked:** warn before the Flex Web Service token expires. Until now the first sign was a failed read (IBKR error
  1012) after it had expired, and the investments stopped updating from that day.
- IBKR's API does not say when a token expires, so **🔗 Connect IBKR has an optional date field**, "Token expires on":
  the date IBKR shows next to the token. It is kept in the script properties (`IBKR_FLEX_TOKEN_EXPIRES`), shown again
  when the window opens, cleared when the field is emptied, checked (a date that doesn't exist is refused), and deleted
  with Disconnect IBKR. The confirmation says which date is saved, or that none is.
- **From 14 days before** (`IBKR_TOKEN_WARN_DAYS`): the daily email shows a notice (whatever sections are on; red once
  expired), the update summary lists it with the investments warnings (and the log), and 📘 Start here shows it with a
  Connect IBKR button. With IBKR connected and no date saved, Start here suggests adding it (optional).
- The guides (GUIA, USER_GUIDE) say to type the date in Connect IBKR. CLAUDE.md trimmed (~50 KB → ~29 KB): its open
  items now say only what is missing and what would settle it; their history is here.
- `lapTimer` (the `⏱ <step> › <part>` lines) moved from `07_investments.gs` to `01_main.gs`, with the other run helpers:
  investments, its styles and sheet order use it. No change in behavior.

### v1.1.88 (Nov 17, 2026) — tab colors written only when they changed; sheet order timed
- **From the log of the 6 AM run of Nov 17 (v1.1.87, ~1 min 55 s in all):** "sheet order" took 6 s with the tabs
  already in order. It wrote the tab color of every sheet again on every run (one Sheets call per tab, ~20 with the
  Raw_ sheets). Now each tab's color is read and written only when it differs (compared without case; a color that
  can't be read is written, as before). A color you change by hand on a tracker tab is still set back, as before.
- **Sheet order logs its parts** (`⏱ sheet order › order check` or `move tabs`, and `tab colors (<n> written)`): part
  of the 6 s may be the sheet finishing the recalculation of what recategorize and Unrecognized wrote just before; the
  next real log will say. Protect (8 s in the same log) is unchanged: its time is the protections themselves (four
  sheets, and they are what keeps an edit during a run from being lost).

### v1.1.87 (Nov 16, 2026) — a faster 6 AM run: statements read once, investments timed, recategorize not started late
- **Reported:** the 6 AM run of Nov 16 hit Apps Script's 6-minute limit ("Exceeded maximum execution time") inside
  recategorize. Its log: reading ~40 s, save 54 s with **0 new rows**, investments 182 s (70 s on Nov 4), and
  recategorize started at ~5 minutes.
- **Statements were read again on every daily run.** The daily window starts on the 1st of the month, and since v1.1.55
  statements are never skipped (a newer version may take more rows from them). By mid-month the run re-read three PDFs
  (LAFISE card, BANESCO card, BANESCO savings) and checked their 114 rows against Transactions, every day, for nothing.
  Now a statement read by this version goes to the read log (only when it was read and none of its rows failed to save),
  and the daily run skips it. A new statement is another email: it is read when it arrives. After an update it is read
  once more, and *Monitor by Date Range* always reads it again (to bring back a row deleted by hand).
- **Investments logs the time of each part** (`⏱ investments › broker emails / bank deposits / IBKR report / ledger save /
  IBKR check / holdings and crypto prices / holdings table / flush / live prices / order by weight / portfolio history /
  performance / deposit notices / styles`), like recategorize since v1.1.80. The log of Nov 16 could not say where its
  ~165 s after the broker emails went; the next real log will, before anything is changed there.
- **Recategorize is not started with less than 2 minutes left** (`STEP_NEEDS_MS`, `RUN_LIMIT_MS`): it is left for the
  next run (`⏭` in the summary and the log), instead of being cut off at 6 minutes with nothing after it run and no
  summary. It took 53–167 s in real runs.

### v1.1.86 (Nov 14, 2026) — LAFISE "¡Nuevo depósito!" read as money received
- **Asked:** is LAFISE's app deposit email ("<Nombre>, ¡Nuevo depósito! 💰", from digital@notificaciones.lafise.com,
  already searched) read? Read through the whole parser with the real email: **wrongly**. No LAFISE extractor knew the
  template and LAFISE is not a strict bank, so the generic guess saved it as a **purchase** (spending) with the merchant
  "tu cuenta 😃 Hola <name>, Acabas de recibir DOP". The amount was right.
- **Read now:** the subject ("¡NUEVO DEPÓSITO!") makes it Incoming, and the LAFISE incoming reader tries the Pagos al
  Instante template first and then this one (`extractLAFISEDepositTransactions`): the amount after "Acabas de recibir",
  the sender and the motive ("<Sender> (<motive>)" as the merchant) and the reference (`LAFISE:IN:<n>`). Like
  "¡Transferencia exitosa!", the plain-text part is empty and the HTML has no `<b>`, so Gmail adds no `*…*` marks.
- **The sender is a first name only**, so a deposit is never taken as your own money by itself: a Custom Rule does that.
- **Rows already saved as a purchase:** Recategorize reads the type from the subject, so the next run turns them into
  Incoming (negative, no category). The merchant stays as it was saved; to get the sender, delete the row and run
  *Monitor by Date Range* on its date.

### v1.1.85 (Nov 13, 2026) — read the BANESCO credit card statement (PDF)
- **Asked:** is the BANESCO card statement ("Estado de Cuenta Tarjeta Banesco", from estadodecuenta@, already searched)
  read and compared with the alerts? Read through the whole parser with the real email: **no**. BANESCO only had the
  savings statement's reader (subject "ESTADO DE CUENTA DE AHORROS"), so this email went on as an ordinary one, and its
  "ESTADO DE CUENTA" made it a non-transactional email: filtered, silently.
- **Read now:** a bank can have a second statement (`cardStatement`, next to `statement`; `bankStatementFor`). The PDF
  is not encrypted. Each row is "transaction date, posting date, reference, description, RD$amount", a credit in
  parentheses; a description can go on to the next line ("Cashback Supermercado Y" / "Licor"). The same entries as QIK's
  and LAFISE's (v1.1.72): purchases, the card payment ("Abono A Su Cuenta", Exclude), the cashback rows and any refund.
  A purchase already saved from its alert is not saved again (±3 days). The merchant is kept as written: BANESCO does
  not glue a region and country to it, and the QIK/LAFISE cleaning would cut a name ending in "…dom".
- **Checked three ways or nothing is taken:** the "Total transacciones" line, the summary (Consumos/Débitos,
  Pagos/Créditos) and the balance chain (previous + debits − credits = closing). The real statement matched all three.
  Only one sample (pesos, no fees or interest): a dollar row, or fees or interest in the summary, send it to Unrecognized.
- **The card payment once:** a savings statement's debit "Pago Tdc" (`:STMT:OUT:`, v1.1.80) now counts as the notice of
  a card payment when pairing a card statement's rows. Before, both were statement rows and never paired, so a payment
  from the BANESCO savings account to the BANESCO card would have been saved twice.
- **Tests:** the harness's `Utilities.parseDate` returned a Node `Date`, so `since instanceof Date` failed in
  `reconcileRideReceipts` and a date-range run fell back to "35 days before today". A v1.1.67 test with October dates
  began failing on Nov 13. It now returns a Date of the script's realm, as Apps Script does. The code was right.

### v1.1.84 (Nov 12, 2026) — LAFISE voucher with a whole amount ("DOP 875")
- **Reported:** three "Voucher Digital por Consumo" emails, grouped by Gmail in one thread, not read correctly. Read
  through the whole parser with the real emails: the two in dollars ("USD 12.49", for example) read fine with v1.1.83
  (the thread plays no part: every message of a thread is read); the third came as "Monto: DOP 875", without decimals.
  The v1.1.83 extractor required two decimals, so it missed it and the generic guess saved "cia: <reference> Tipo de
  Transacción: Compra Mont" as the merchant again.
- **Fixed:** the voucher amount takes whole numbers, with or without thousands separators, and one or two decimals.
  Rows already saved with the wrong merchant are not re-read on their own (the email counts as saved): delete them in
  Transactions and run *Monitor by Date Range* on their dates.

### v1.1.83 (Nov 11, 2026) — LAFISE's new purchase email, "Voucher Digital por Consumo"
- **Reported:** LAFISE now sends card purchases in a third template, "Voucher Digital por Consumo" (from
  notificaciones@bancolafise.com, already searched). Read through the whole parser with the real email: the amount was
  right, but no LAFISE extractor knew its fields ("Comercio:" and "Ciudad y Pais:" on separate lines, the date before the
  amount), so the generic guess took the merchant from the text after an "en" — "cia: <reference> Tipo de Transacción:
  Compra Mont" — and the row was Unclassified.
- **Read now:** its own extractor takes the Comercio line (merchant and city, as the first template), the amount with
  its currency (DOP, USD, with or without thousands separators) and the Referencia as the row's reference. Its plain-text
  part is empty, so it is read from the HTML (v1.1.66). The subject pins it as a purchase.
- **Only "Compra" has been seen.** Another "Tipo de Transacción" (a refund, a reversal) is not guessed: the email goes to
  Unrecognized with the type in the reason. For that, an extractor can now return an item marked `unknown`; the whole email
  is then reported, never guessed, also when its footer reads like a security notice.

### v1.1.82 (Nov 6, 2026) — Holdings: positions ordered by Weight
- **Asked for:** the positions table ordered by Weight; it was ordered by cost basis, so a position that had grown or fallen
  a lot stayed out of place. The order needs the market values, which only exist once GOOGLEFINANCE has loaded: the table is
  built as before and, if the order differs, its rows are written again, largest first, with the values already read
  (no second wait for prices). Formats are per column, so they stay put. Cash stays below the positions, with its own
  Weight. Portfolio History's rows follow the same order. The order is set at each refresh; between refreshes the table does
  not move with the live prices.

### v1.1.81 (Nov 5, 2026) — Stock splits: a Split row in the Investment Ledger, and a possible split is no longer a −67% move
- **Reported:** after SOXX's 3-for-1 split, the daily email listed SOXX at **−67.71%** among the biggest moves. The broker
  (HAPI) had not updated the shares yet, and it does not email splits. What happened, from the real Portfolio History:
  GOOGLEFINANCE's `changepct` on the first split session compares the new price with the close **before** the split
  (−67.71% for a −3.1% day); the live price (about 1/3 of the last known one) failed the 50% sanity check, so the position
  stayed at its last known price (no price recorded, value unchanged) — the day's change and the total were right
  except for SOXX's real −3%, but the list of moves took the session change of a position without a price.
- **Split, a new ledger type** (typed by hand): Quantity = new shares per old share (3 for 3-for-1, 0.1 for a 1-for-10
  reverse split), dated the ex-date. The shares are multiplied, the cost kept; the last known price is divided (or the
  live price would keep failing the sanity check); a Split on the same day as a buy applies first; a Snapshot after it
  already has the new shares. A position without a live price is valued at the history's price divided by the splits
  since (the old price × the new shares would have tripled it).
- **A possible split is said, not counted:** Holdings' price source says "last known — possible 3-for-1 split" (or
  "1-for-n reverse split") instead of "check symbol" when the live price is within 10% of 1/n of the last known one, and
  the run summary asks for the Split row. In the daily email, a day change like 1/n without a Split row within 7 days
  counts nowhere (not in the change, not in the moves) and is named with what to type; with the row, the split day's
  change is put back in the new shares ((1 + change) × ratio − 1) and the day before's quantity and price are compared in
  the new shares.
- **A position without a price this time is no longer a "biggest move"** (it already counted nowhere in the change).
- **IBKR: the collection server, and URLs in the log.** Reported the same day: "⚠️ Could not reach IBKR: DNS error:
  https://gdcdyn.interactivebrokers.com/…/GetStatement?t=…&q=…&v=3". IBKR's answer to a request names the server to collect
  the report from (here gdcdyn), and Google's servers could not resolve it. Now, when that server can't be reached, the
  report is collected from the address the request went to (ndcdyn), and the stored request remembers it. Apps Script
  quotes the whole URL in a network error: the token was masked, but the rest of the address reached the log — now only
  the host does.
- **A run after the close no longer erases a session from the email.** Reported Nov 6: the email said −US$85.32 (−0.32%)
  and listed only ETHUSD, SHIBUSD and VWRA, on a session when the US stocks in the portfolio fell about US$540 (−2.28% in all,
  from the Day change column). A run after the close of the 5th had replaced that day's 6 AM snapshot, so the 6 AM snapshot
  of the 6th had the same prices, and an unchanged price reads as "no session" (the rule for weekends, v1.1.75). VWRA only
  counted because London had opened. Now a later run of the same day keeps each stock's price and day change from the first
  run; quantities, cash, balances and crypto follow the last run, and TOTAL adds up what is written. The new row stands when
  the first had no price, or a split came between the runs. A first run of the day after the close still has the old
  problem, and the Nov 5 snapshot already saved is not corrected.

### v1.1.80 (Nov 4, 2026) — Interactive Brokers (Flex Web Service) into the Investment Ledger; BANESCO's new transfer emails and statement debits; ✂️ Split Transaction
- **Asked for:** tracking a new Interactive Brokers account (first deposit on Nov 2). IBKR's emails can't be the source:
  its "Deposit Activity Update" hides the amount ("A USD ****** Direct ACH Transfer deposit … was made available"). IBKR
  does publish an **Activity Flex Query** — a report the user defines once in its portal — through its Flex Web Service,
  which Apps Script can call with `UrlFetchApp` using a token that can only read reports (it can't trade or move money).
- **Checked in Apps Script first** (Nov 2): Google's servers reach IBKR and the token works. The reader of the report was
  then built from the **first real report** (Nov 3, the Nov 2 deposit), checked in memory end to end: the deposit read with
  its amount and day, cash equal to IBKR's Cash Report, nothing saved twice on a second read.
- **📊 Tracker › 🔗 Connect IBKR** (new file `10_ibkr.gs`): the Query ID and the token, saved in the script properties —
  not in the Setup Wizard, which writes everything to the Configuration sheet. The window never shows the token again
  ("A token is saved — leave empty to keep it"), so a new token after expiry is one paste. *Save and test* asks IBKR for
  the report and says what it holds (cash transactions, trades, open positions, cash balance) and the account's last 4
  digits only. *Disconnect* deletes both.
- **The request:** SendRequest gives a reference; GetStatement returns the report, or "generation in progress" (1019 and
  the other not-ready codes): it waits and asks again, with growing pauses (5, 5, 10, 10, 15, 15, 20, 20 s — 100 s in
  all). Seen on the first test in Apps Script: the token and the query worked, and IBKR answered 1019 for the whole 30 s
  a first draft waited, with no message on screen. Now a toast says it is waiting, and a report IBKR hasn't finished
  stays requested (its reference, without the token, in the script properties for up to 6 hours): the next attempt
  collects that same report instead of asking again and starting the wait over; if IBKR no longer has it (1003, 1017),
  a new one is requested. The errors a user can fix are said in words
  (token expired 1012, token invalid 1015, query invalid 1014, IP restriction 1013, too many requests 1018…).
- **The token travels in the URL:** URLs are never logged, a thrown error has `t=…` masked, HTTP errors are read as
  responses (`muteHttpExceptions`), and the token is only sent to an `interactivebrokers.com` address even if the answer
  names another one.
- **The report** is read in plain JavaScript (`flexElements`: one object per element, attributes unescaped, a `>` inside
  a quoted value doesn't end it) — Flex keeps each row in the attributes of one element, and plain JS runs in the tests,
  unlike `XmlService`. The real report showed what the first, invented fixture got wrong: rows carry no `accountId`, a
  date can come without a time ("20261102"), and an empty section is `<Trades>⏎</Trades>`. The fixtures now have that
  structure, with invented data.
- **Report → Investment Ledger** (`readIbkrReport`, pure): each row keeps IBKR's own id (`ibkr:<transactionID>`,
  `ibkr:trade:<tradeID>`), so the 30 days the report repeats every day are saved once.
  - *Deposits/Withdrawals* → Deposit or Withdrawal. *Dividends* and *Payment In Lieu* → Dividend; *Withholding Tax* → a
    Dividend row with a **negative** amount, so dividends count net, as HAPI's emails give them. Interest received → a
    Dividend without a ticker; fees, interest paid and commission adjustments → Fee (a refund is a negative Fee).
  - *Trades* (executions only: Order and Closed Lot rows would repeat them) → Buy / Sell, with the amount from the
    proceeds and the commission as the fee. Only when its own numbers agree (quantity × price = proceeds, the sign of the
    quantity matches the side), like HAPI's orders. A space in a ticker ("BRK B") becomes a dot, as GOOGLEFINANCE writes it.
  - **Never a guess:** an unknown type, another currency, an option or future, a cancelled trade ("BUY (Ca.)"), a field
    the Flex Query leaves out (said by name: "add it in IBKR"), or numbers that don't agree → **Unrecognized** with the
    reason (no Gmail link: it isn't an email). Read cleanly later, it drops off. A report with several accounts is refused.
  - Dates are the day at noon, so no time zone moves them to the day before.
- **Checked against IBKR on every read** (`checkIbkrLedger`): the Ledger's IBKR cash and shares up to the report's last
  day must equal the Cash Report (*Base Currency Summary*, ending cash) and Open Positions. A difference — a row missing,
  typed twice, or sitting in Unrecognized — is a warning in the run summary with both figures.
- **Where positions start:** an account opened within the report's 30 days needs nothing — its movements are its whole
  history (this user's case). If the report starts with cash, or holds shares its trades don't explain, the **first**
  read writes a **Snapshot** from IBKR's figures on the report's last day (cash, and each position with its cost and
  price); the movements of those days stay as history (dividends and fees of the year count them).
- **In the daily run:** the report is asked for as the run starts, before Gmail is searched, and collected in the
  investments step minutes later — IBKR builds it meanwhile. There it waits **30 s at most** (5 + 10 + 15), not the 100 s
  of Connect: the 6-minute limit. Not ready → it stays pending, the summary says "⏳ … the next update collects it", and
  it is not an error. Not reachable, or an IBKR error (an expired token) → a warning; the rest of the run goes on.
  **📈 Refresh Investments** also reads it (waiting up to 100 s, with a message) and now records Unrecognized rows too.
- IBKR is added to **Investment Accounts** (Broker) **without a deposit keyword**: deposits come in the report, and a
  keyword would add each bank transfer as a second deposit. Connect's test says where the movements go (the next update,
  or Refresh Investments) and writes nothing itself.
- **📘 Start here:** a step for IBKR when connected — not read yet, read (up to which day, how many new rows, how many in
  Unrecognized), report on its way, the last read failed (with the reason and a button to 🔗 Connect IBKR), or not read
  for more than 3 days. An account read from IBKR is no longer asked for pasted positions.
- **BANESCO's new transfer emails (reported: transfers sent stopped showing up).** For at least one account, Banesco now
  notifies transfers from `canalesdigitales@banesco.com.do` with the subject "Hola <name> - Transferencia enviada" (the
  name can be empty: "Hola  - …"). That address was never searched, so those emails never reached the tracker. The body
  keeps the labels of the old template, which the extractor already read (checked with the real `.eml` in memory), with
  two differences that are now handled: the currency comes **after** the amount ("Monto: 12,345.67DOP" — a transfer in
  dollars would have been saved as pesos, the default), and a label can be empty ("Banco Beneficiario:" ⏎), so a value
  no longer continues on the next line (an empty beneficiary takes the name from "Concepto: LBTR <name>").
  - **Searched:** `(from:canalesdigitales@banesco.com.do subject:transferencia)` — only its transfer emails, since that
    address runs on a mailing platform and may also advertise. The old senders and template are still read; a transfer
    notified by both has the same bank reference and is saved once.
  - **Subjects:** "- Transferencia enviada" is a Transfer and "- Transferencia recibida" money received. There is no sample
    of the new received email yet; the subject keyword is there because its body word "Transferencia recibida" is a
    Transfer keyword, which would have saved money received as spending (the v1.1.62 bug). The received extractor also
    reads the currency after the amount.
- **The BANESCO savings statement takes the debits too (reported: closing October by hand).** Checking October against
  the user's Gmail, Banesco had emailed only 3 of about 15 transfers sent (and none of the 0.15% tax rows), and the
  statement reader took only credits (v1.1.55) — it assumed debits were notified. So most money sent from the account was
  invisible, even after the statement arrived. Now every debit is taken: a transfer (to the holder: Exclude, as with the
  credits), "Pago Tdc <card>" as a *Card Payment* (Exclude; only the last 4 digits are kept, the full number is in some
  layouts), interest withheld as *Bank fees & taxes*, and the 0.15% tax (Ley 288-04 — one row of cents after every
  transfer) as **one row per statement**, at its cut date ("Fecha de Corte: 30/SEP/2026" in the real statement, "Fecha al corte:" in an older layout; the last row's day without one).
  - **Not saved twice:** a statement debit (reference `BANESCO:STMT:OUT:…`) and a notified one — its email, or a row typed
    in Bank Transfers — of the same bank, currency and amount, at most `STATEMENT_MATCH_DAYS` (5) apart, are the same
    money, as v1.1.66 does for credits (the shared `findStatementPair`). A card payment typed by hand (a Transfer) pairs
    with the statement's *Card Payment*. Each notice pairs once, a debit saved next to its notice pairs when the index is
    built (a later notice of the same amount is a new transfer), and a negative transfer (a reversal) is never a notice.
    This is what lets a month be closed before its statement: type the missing transfers and the month's tax as one row
    dated the last day; when the statement comes, only what wasn't typed is added.
  - **Categories that last:** `TRANSFER_FEE_RE` (read by Recategorize too) now also knows "Ley 288-04" and "Retención de
    intereses" — the first version set *Bank fees & taxes* only when reading, and the run's Recategorize cleared it on
    the interest row (caught by the end-to-end test). Commissions are not matched: none seen yet, and a transfer whose
    concept the user wrote as "Comisión…" would be caught.
  - **Older statements read again** (a *Monitor by Date Range* over the day one arrived) now add their debits as well;
    the ones already emailed or typed in Bank Transfers pair as above.
  - Checked with a real statement in memory: 20 debits (8 to the holder, 2 card payments, the interest withheld and the
    month's tax in one row) and 1 credit, adding up to its totals. Two tests of v1.1.55/v1.1.68 that counted every
    BANESCO row from a statement now count the credits, as they meant to; the debits are tested in `v180.test.js`.
- **📊 Tracker › ✂️ Split Transaction (requested):** one movement shared among categories — a roommate's transfer that
  paid back rent, utilities and groceries; a supermarket purchase that was half food, half things for the house. Typed
  as several rows, it would no longer match its statement row (the amount differs) and come back whole when the statement
  arrives. So the row itself **stays**, with the new reserved category **Split** (`isReservedCategory`: never spending,
  never income), and keeps pairing with its statement row or email. Its **parts** are new rows (same date, bank, type,
  currency and subject; "↳ <merchant>"; id `split:<row id>:<n>`), one per category, adding up to the row to the cent.
  - **The window** (new file `11_split.gs`) opens on the row selected in Transactions, Bank Transfers or Incoming Transfers
    (or on one of its parts), lists every category, shows what is left to assign, and saves only when the parts add up.
    **Each part has its own date** (requested: part of a roommate's October payment was for November's rent): the row's by
    default, a real day at most a year from it (by the calendar; a typo such as 2062 is refused), kept when the split is
    saved again and shown when the window opens. The row keeps its own date — the one its statement row pairs on.
    Saving again replaces the parts; *Undo the split* deletes them and gives the row the category the tracker would.
    Purchases, transfers sent and money received can be split; a card payment cannot. Checked in Chromium (Playwright,
    with `google.script.run` simulated): adding and removing parts, the running balance, prefilled parts, undo.
    Reported on the first real use: with seven parts the error message was below the fold, and an HTTP 500 from Google
    showed up although the split was saved. The message now sits above the button and scrolls into view, "Saving…" shows
    while the server works (the buttons wait), and a failed connection says the split may have been saved and that saving
    again is safe — it replaces the parts, never adds them twice. Where the 500 came from (a long save, or two tabs of the
    sheet open) could not be told from here.
  - **Date order (reported):** after a split and a 🔁 Recategorize from the menu, Incoming Transfers was not in date order —
    the parts, and the rows typed by hand, sat at the end. Only the daily run (and Monitor Gmail Now) sorted
    (`sortAllDataSheets`); the menu's Recategorize imported the typed rows after that and the transfer sheets follow
    Transactions' order. Saving a split and Recategorize now sort Transactions (newest first) before the transfer sheets
    are rebuilt, so each part sits at its own date.
  - **A chip of its own (requested):** the Split rows had no colour. In Transactions, Bank Transfers and Incoming Transfers
    Split is now a dark slate chip with white text (`SPLIT_COLOR`, AA contrast) — unlike every category chip, all light,
    since the row is the container of its parts, not a category. It is not in `categoryPalette`, which also feeds the
    Custom Rules dropdown: a rule can't split. It shows from the next run or Recategorize (which restyle the sheets).
  - **Counted once:** the parts are never a notice for pairing (`buildExistingIndex`), never a reversal's original and
    never looked up as ride alerts (`reconcileRideReceipts`; they have no email). The Dashboard's "Money received" and
    "by bank" leave the Split row out, and Split is never a category row. Recategorize keeps the row's Split and each
    part's category (set by hand), and a part of a transfer between your own accounts is not forced to Exclude.
  - **📘 Start here** warns about a split that no longer holds: parts that don't add up to their row, parts without their
    row, a row whose Split was replaced by hand (its parts would count twice) and "Split" typed by hand (counted nowhere).
- **Daily summary: the amount compared is named (reported).** A day with the rent read "RD$38,000 spent (−50% vs.
  typical day)": the subject gives the day's total, but only day-to-day spending is compared with a typical day (bills
  and fixed costs are left out on both sides since v1.1.64), so the whole day looked below a typical one. When the day
  has fixed costs, the subject now says "(day-to-day RD$500, −50% vs. typical day)" and the line under the total adds
  "bills and fixed costs (RD$37,500) not compared" (also after a one-off purchase). A day without fixed costs reads as
  before.
- **Daily summary: money received is not a purchase of the day (reported).** Two parts of a roommate's transfer dated by
  hand on the 3rd (Rent & housing, money received) made the email of the 4th read "−RD$16,000 spent · No spending
  logged" (amounts invented): the day's purchases were netted against the rent received, and the comparison with a
  typical day was lost. Money received toward a category still reduces it in the month (v1.1.51, and the point of a
  split), but "spent yesterday", the typical day's 60 days and the last 7 days now count only what went out; what came
  in is said apart ("RD$18,000 received toward Rent & housing (counted in the month, not as spending of the day)").
  Credits on past days had also lowered the typical day.
- **The 6 AM run of Nov 4 (its log):** it ended at 5 min 7 s, and its summary said "⏭ Left for the next run: open
  Dashboard — run it again". That step only selects the Dashboard (instant): every sheet was up to date. It is no
  longer held back by the 5-minute brake, so a complete run no longer asks to be run again. Recategorize (167 s, most
  of the run) now logs where its time goes (`⏱ recategorize › typed rows and sort / categories / derived sheets /
  styles and column widths`) — the next step to keep the run under the limit.
- **The sheets where an edit during a run loses data warn first (requested).** A row typed in Bank Transfers or
  Incoming Transfers after the run imported them is wiped when it rebuilds the sheet, a row inserted or deleted in
  Transactions shifts the rows it writes categories to by number, and a row typed at the end of the Investment Ledger
  can be overwritten by the rows the run adds. The daily run, Monitor Gmail Now, Monitor by Date Range, Recategorize
  and Refresh Investments now put a warning-only protection on those four sheets while they run, and remove it when
  they end, even after an error. Warning only because the owner can always edit a protected sheet: Sheets asks before
  the edit. Only those four: a first version protected every sheet the run rewrites, one by one, and it was visibly
  slow (reported); an edit in a Raw_ sheet, the Dashboard or Holdings is lost with or without a run, since they are
  rebuilt. The run removes the protections it made directly, without going through the sheets, and the log times both
  (`⏱ protect`, `⏱ unprotect`). Only the tracker's own protections are touched (marked in their description); a sheet
  you protected yourself is left alone. A run cut off at 6 minutes leaves its protection: the next run removes it (it
  holds the lock), and opening the sheet removes one older than 7 minutes. Short actions (Split, balances) don't
  protect, to add no time. Confirmed in the real sheet: the owner gets the warning (Transactions, Bank Transfers).
- **Column widths only when the content got wider, decided with one read per sheet.** Manual Recategorizes on Nov 4
  timed the parts: styles 14 s and column widths 55 s, the same 55 s in one pass per sheet as column by column — and
  still 44 s once no sheet needed a fit. The cost was asking Sheets for every column's width and whether it is hidden
  (some 300 calls), not the fit. Now one read of each sheet's text decides: a sheet is fitted only when a column's
  longest text grew or the sheet is a new one (another id); what the last fit saw is kept in the script properties.
  Widths are read only when fitting, in one pass (widths read, one fit per run of visible columns, widths set), with
  the same widths as before: a width set by hand is never reduced, and is no longer a reason to fit again (it is simply
  kept). The Investment Ledger, Portfolio History and Investment Accounts are styled on every run and their styling
  sets each column back to a base width: with nothing wider they get the fitted widths back — written, nothing read
  (a test checks that list against what the styling does). Real result, a manual Recategorize: column widths 55 s → 7 s,
  the whole recategorize about 31 s.
- **Data and settings sheets hidden after every recategorize (requested).** The Raw_<BANK> sheets only keep each
  bank's purchases, Portfolio History only keeps the daily snapshots, and Investment Accounts, Configuration and
  Categories (the tabs of 🙈 Show / Hide Settings Tabs) are rarely opened: every recategorize — the daily run's included — hides them at its end. Hidden, they are still read,
  rebuilt and styled as before; one shown by hand, with the menu or from 📘 Start here is hidden again by the next
  recategorize. Custom Rules stays visible (edited often; the summary emails link to it), and so does the Investment
  Ledger (edited by hand at times; Holdings sends you there to fix a row; its problem rows are marked in it). The log also names each sheet
  whose column widths were fitted and why (`↔ Column widths fitted: <sheet> (first fit / longer text / a width
  changed)`).
- **IBKR's report of a few days is said (Nov 4 log: "report 2026-11-03 to 2026-11-03").** The report the daily run
  got covered one day, while the ones run by hand from the portal covered 30. Everything counts on the 30 days coming
  back each day — a day the run misses (report not ready, run cut off) is read the next one; with a report of fewer
  than 7 days it would be lost. The run's summary, the log and 📘 Start here now say so and how to fix it: set the Flex
  Query's Period to "Last 30 Calendar Days" (`ibkrPeriodWarning`).
- **Checked with IBKR's second real report (Nov 4):** fractional buys filled in several executions (one without
  commission), `dateTime` with the time, Open Positions' `position`: read as assumed; the Ledger agrees with the Cash
  Report and Open Positions, and a London-listed ETF in dollars priced live in GOOGLEFINANCE by its bare ticker.
  - Found while testing it in the browser: the window's script lives in a template literal, which turns `\B` and `\d`
    into `B` and `d` — the thousands separator did nothing, without an error. The page script writes `\\B`; a test runs
    the function as the page gets it.

### v1.1.79 (Oct 30, 2026) — The LAFISE credit card statement (PDF)
- **Asked for:** reading the LAFISE card statement, which lists every purchase of the period, like QIK's (v1.1.72).
  It comes from `info@lafise.com.do` ("Estado de Cuenta de Tarjeta BANCO LAFISE - <last 4> - Fecha de corte …"), a PDF
  without a password.
- **Read:** two sections, dollars and pesos (a page goes on with the section of the page before), each row with its
  debit or credit. Each currency's rows must add up to its "Total transacciones" line and to the summary at the top
  ("Pagos/créditos", "Compras/Débito"), or nothing is taken from the statement. The balance chain (previous − credits +
  purchases = balance at the cut) is not checked: in the real sample the pesos one doesn't close (previous balance
  0.00) while every row matches both totals.
- **Each credit as what it is:** "ABONO A SU CUENTA" is the card payment (Exclude); "Reembolso en efectivo - DESCUENTO
  CASHBACK …" is cashback, and so is "Fondos Administrativos de Crédito" — in the real sample, a cashback the bank
  granted by hand (confirmed by the bank's email); "Purchase Returns - …" is a refund (a negative purchase).
- **Not saved twice:** purchases already saved from their alerts, in pesos or dollars, and the card payment notified by
  email pair with the statement's rows as QIK's do (same bank, type, amount and currency, ±3 days). A dollar row's
  reference names its currency (`…:PUSD:…`), so a peso row and a dollar row of the same amount on the same day are two.
- **Search:** `info@lafise.com.do` also sends advertising and LAFISE is not a strict bank (an email no extractor reads
  goes to the generic amount reader), so it is searched only for "Estado de Cuenta de Tarjeta".
- The card network's region and country glued to the city are taken off in capitals too ("SANTO DOMINGODODOM",
  "SEATTLE WAUSA"), and Sweden and Lithuania were added. The QIK and LAFISE readers share how rows become entries.
- **Popular** (`estados@popularenlinea.com`, checking account) sent its statement too, but its PDF is encrypted with the
  holder's cédula (RC4 40-bit, standard security handler revision 2). Left for a later version.

### v1.1.78 (Oct 29, 2026) — LAFISE Visa Gold in the card catalogue; several cards per bank
- **Asked for:** setting up a new card (the LAFISE Visa Gold, replacing the Clásica Mastercard) without redoing the
  Setup Wizard, and the tracker allowing more than one card from the same bank.
- **Catalogue:** `LAFISE_VISA_GOLD` (Visa Gold, 10%), from its 10/10 terms: 10% in supermarkets (from RD$10,000, cap
  RD$4,000), gas, Amazon (by merchant name, from US$100), restaurants & fast food (one minimum and one cap), telecom,
  insurance, tickets, salons, laundries and streaming, each from a minimum spend per billing cycle, RD$10,000/month in
  total. Changing cards needs no new setup: the wizard opens with the saved configuration (since v1.1.59).
- **Several cards per bank:** the wizard had one row per bank. Each bank now has "+ Another <BANK> card" (shown once
  every row of that bank has a card, up to 4). The same card twice in a bank is refused, in the window and on the
  server; "No credit card" removes a row. The configuration already stored a list, so a saved setup reads as before.
  The Dashboard's card table shows one row per card. With two cards from one bank, the cashback tips (daily email)
  and "cashback left on the table" (monthly) use the one with the better rate — they took whichever came last.
- **"Which card for what"** was written for the Clásica's 10/10 terms. It now follows the LAFISE card you set up:
  the Visa Gold alone shows its terms (Amazon, insurance and laundries added; taxi apps, gyms and couriers fall under
  "Everything else", where the Gold pays nothing); both cards show each kind of spending once, naming each card where
  their terms differ; otherwise (Clásica, no LAFISE card) the table is as before.
- Purchases are still not told apart by card within a bank: the bank emails name the product and the last four digits,
  but no column keeps them yet.

### v1.1.77 (Oct 29, 2026) — A result window left open no longer holds the run lock
- **Reported:** a manual 🔁 Recategorize showed as "Timed Out" in Executions ("Exceeded maximum execution time" at 6
  minutes), although its log said "✅ Recategorized — … | Rebuilt: …" one minute in. Its work was done; the "✅ Done"
  window was closed several minutes later. An alert waits until someone closes it, and Executions counts that wait.
- **The real problem:** the window was shown inside `withRunLock()`, so the run lock stayed held while it waited. A
  6 AM run starting in that time would have been skipped ("Another run is in progress"). The same happened with every
  action that ends in a window under the lock: Monitor Gmail Now, Monitor by Date Range (the run summary), Refresh
  Investments, the Setup Wizard, balance and snapshot entries, and their error windows.
- **Change:** `safeAlert()` called inside `withRunLock()` keeps the message, and `withRunLock()` shows it after
  releasing the lock (in order, also after an error). Recategorize now uses `safeAlert()` for its result. Before such a
  window the log says "Run finished; waiting for its window to be closed…", so a later "Timed Out" is explained.
  Nothing changes for the 6 AM trigger (no UI: the message is logged, as before).

### v1.1.76 (Oct 27, 2026) — The day's investment snapshot no longer depends on recategorize finishing; a run cut off at the time limit is reported
- **Reported:** the email of the 27th showed the investment change as "—" ("no update on Mon 26 Oct"). The 6 AM run of
  the 26th hit Apps Script's 6-minute limit ("Exceeded maximum execution time") inside recategorize, 3½ minutes in:
  reading took about a minute, saving 3 rows 105 s, and recategorize was still rebuilding the sheets when it was
  killed. The investments step came after recategorize, so that day's Portfolio History snapshot was never taken, and
  the next day's change had no previous day to compare with (one day only since v1.1.74). A snapshot can't be taken
  afterwards: the prices of that morning are gone.
- **And the email of the 26th didn't say so.** A killed run has no `finally`, so the outcome of the run is never
  recorded: the email showed the previous morning's "Data updated Sun 25 Oct at 6:39 AM" in green. The stale warning
  needed more than 26 hours, and the summary went out 25 hours after the previous update.
- **Order:** investments now runs before recategorize. The snapshot can only be taken on its day; recategorize redoes
  everything on the next run (new rows are already categorized when saved). A broker deposit written by hand in Bank
  Transfers reaches the ledger one run later (Recategorize imports those rows).
- **Run recorded as unfinished:** before each step, the run records itself as unfinished with the step it is on, and
  replaces that with its outcome at the end. The daily email and 📘 Start here now say "did not finish: Apps Script
  stopped it at its 6-minute limit during "recategorize"" (or "still running" if it started less than 6 minutes ago).
  The outcome also keeps the steps left for the next run, shown in the email's line.
- **Missed morning:** from 7:00 (the update's trigger runs at 6, within the hour), an email whose last update isn't
  from today warns "No automatic update this morning — the last one was …". Before 7 the 26-hour rule stays, so a
  summary scheduled before the update isn't flagged.
- `tests/v143.test.js` fixed the order of the deferred steps ("sort, recategorize, investments"); it is now "sort,
  investments, recategorize".

### v1.1.75 (Oct 26, 2026) — Daily summary: on a day without a market session, only crypto moves
- **Reported:** the email of Sunday the 25th ("23 → 24 Oct", a Saturday) listed three stocks among the biggest moves,
  each with Friday's session ("HAPI · last session"), while the day's change counted only crypto. The change
  was right since v1.1.74 (a stock adds 0 when its price has not moved since the previous snapshot); the moves list
  still took every stock's last day change, as v1.1.56 meant it ("a Monday shows Friday's moves"), which no longer
  fits a change labelled with one day.
- **Fix** (`investmentsDailyBrief`): a stock's session is listed only if its price moved since the snapshot before, the
  same rule as the change. With no snapshot of the day before, the sessions are listed as before. `brief.stocksClosed`
  says the stocks held had no session that day; the email's note then reads "stocks unchanged (no market session)"
  instead of "stocks at their last close".
- `tests/v156.test.js` fixed the old behaviour (Sunday's and Monday's snapshots at Friday's close, Friday's session
  listed): its first day now has the prices before that session, so it still tests the session moves on a weekday.

### v1.1.74 (Oct 22, 2026) — Daily summary: the previous day's investment change, from market moves, labelled with both days
- **Why:** asked whether "Since Wed 21 Oct" was the change from the 20th to the 21st or from the 21st to today. It was
  the 21st's (a snapshot holds the end of the day before: the 22nd's has the end of the 21st), but the label read the
  other way. And after a day without an update, the change spanned every day since under the same label.
- **Label:** both ends of the change ("20 → 21 Oct": the end of the 20th against the end of the 21st), in the KPI, the
  crypto moves ("Wallet · 20 → 21 Oct") and the plain text ("+US$40.00, 20 → 21 Oct").
- **One day only** (`investmentsDailyBrief`): the change is against the snapshot of the day before, or none. Without it
  the change is "—" with "no update on …" — not several days counted as one. `tests/v137.test.js` compared the 26th with
  the 28th; its first day is now the 27th (the test is about accounts added, not the gap).
- **Reported: "yesterday was a very positive day and it says I lost"** (a small loss). Checked in memory with the real
  sheet: a run during market hours on the 21st replaced that day's snapshot (the 20th's close) with midday prices, so
  the email compared midday on the 21st with its close. The stocks' real day, from the 22nd's Day change column, was a
  clear gain. The same sheet showed the other half of the problem: a mid-morning run on the 16th took in that day's
  deposit and buy, so a deposit's date can't say which snapshot has it.
- **The change is now what the market moved in what was held** (`investmentsDailyBrief`), position by position with the
  previous snapshot's quantity: a stock, quantity × (price − price ÷ (1 + day change)), 0 when its price has not moved
  since the previous snapshot (a weekend, a holiday); crypto (at its midnight prices) or a stock without a day change,
  quantity × the price move; cash, 0. A balance without a ticker (a fund, a pension) still changes by its balance less
  its deposits. Neither the hour of a run nor deposits and buys change the result. On the real sheet: 20 → 21 Oct
  the gain the stocks made that day, 16 → 17 Oct (a Saturday) only crypto's move. `tests/v137.test.js`: GOOGL's quantity and price now
  match its value (it had 2 × 300 = 8,000, which a quantity × price move can't read).

### v1.1.73 (Oct 22, 2026) — Daily summary: investments as of 12:00 AM (crypto included)
- **Why:** asked that the daily summary be based only on what happened the day before, up to 12:00 AM. Checked first:
  every spending figure (yesterday, month to date, last 7 days, open transfers, card tips) already counts by the
  transaction's own date, so a purchase made today is left out even when the morning run has already saved it (now
  pinned by a test). Investments were the exception for crypto: the 6 AM snapshot has stocks at their last close, but
  crypto trades around the clock and its Coinbase spot price at 6 AM had six hours of today in it.
- **Crypto at 12:00 AM** (`fetchCryptoMidnightPrices`, `valueCryptoAtMidnight`, 07_investments.gs): for the daily
  brief, the crypto of the last two snapshots is valued at 12:00 AM of each snapshot's day — the end of the day before —
  with the open of Coinbase's public hourly candle that starts then (no key). Only a candle that starts exactly at
  midnight is used. The TOTAL rows are adjusted, so the portfolio, the change and the biggest moves all go midnight to
  midnight. Portfolio History itself keeps the spot price of the update.
- **Said in the email:** "Crypto at its 12:00 AM price (end of …), stocks at their last close." Without a midnight price
  (Coinbase down, a coin not on its exchange) the position keeps the update's price and the email says how many.
- Verified against the live Coinbase API: the candle that opens at 04:00 UTC (12:00 AM in Santo Domingo) comes back.

### v1.1.72 (Oct 21, 2026) — QIK credit card statement: what the alerts missed, the card payment, cashback and refunds
- **Why:** QIK only notifies purchases and Código CASH withdrawals by email. The card payment, the cashback QIK credits
  ("Payment Return/prepaid … Recompensas Qik Rebate") and any merchant refund never reached the sheet, and a purchase
  whose alert didn't arrive was simply missing. The monthly statement (a PDF, "Estado de cuenta de tu Tarjeta de
  Crédito QIK", shared as a real `.eml`) lists all of them. Its body is advertising; the PDF has no password and the
  tracker's own reader (09_pdfText.gs) reads it as is.
- **Reader** (`parseQIKCardStatement`): rows "purchase date, posting date, description, [-] RD$ amount" (a "-" before
  the amount is a credit), a description that goes on to the next line, the cut date, the previous and current balance
  and the two totals ("Compras y retiros", "Pagos realizados en el mes"). All or nothing, as with Banesco: the rows must
  take the previous balance to the one at the cut and add up to both totals (a refund may be counted in either), and
  only RD$ rows are known; otherwise the statement goes to Unrecognized with the reason.
- **Each row as what it is:** purchases are Transactions categorized by their merchant (the region and country code the
  card network glues to the city — "Santo Domingododom" — are taken off); the payment is a *Card Payment* (Exclude);
  the cashback credited is *Cashback*; any other credit is a refund, a negative Transaction in its merchant's category.
- **Not counted twice** (`findCardPair`, 04_sheetsWriter.gs): a statement row and a notified one (alert or typed by
  hand) of the same bank, Type and sign, at most 3 days apart (`CARD_STATEMENT_MATCH_DAYS`), are the same money when
  amount and currency match — or, for a purchase abroad (alert in USD, statement in RD$), when the merchant's first word
  does. An alert dated after the cut plus a day can't be in the statement. Each row pairs once (two metro rides on one
  day, one notified, save one). Works in either order (statement first, alert later) and the statement is read again
  every run without saving anything more. An Uber hold (v1.1.67) was never charged, so it pairs with nothing. The
  execution log names every purchase found only in the statement ("Only in the statement (no alert saved)").
- **Uber:** a ride saved from the statement is what was charged; the receipt check (v1.1.67) leaves it alone —
  otherwise every run would search Gmail for receipts of a row that has no alert to compare.
- Fixture `statements/qik_card.txt`: the real statement's text structure, data made up. Checked in memory with the real
  `.eml` (the PDF read by `pdfToText`, the whole email by `parseEmailMessage`): 18 rows, every total adds up.

### v1.1.71 (Oct 14, 2026) — POPULAR purchases keep their merchant; merchants left in Unclassified recognized for every user
- **POPULAR "Notificación de Consumo" saved without its merchant** (reported with a real `.eml`): the
  email's text part is cut at ~76 columns, so the merchant lands on the line after the date ("RD$… [tab] Peso dominicano
  [tab] 15/03/2026 ⏎ PedidosYa*… [tab] Aprobada"). The extractor looked for it on the date's line only (the one sample
  it was written from, synthetic, had the whole row on one line), found nothing, and the email fell to the generic
  reader, which saved the text after "terminada en" — "1234. A continuación le informamos el detalle de" — as the
  merchant, in Unclassified. Now the merchant is everything between the date and a known status word (Aprobada,
  Rechazada, Declinada, Denegada, Reversada, Anulada, Pendiente) across lines; the same email read from its HTML (one
  cell per line, the status in bold) and flattened to one line give the same row. A status outside that list still
  uses the one-line form. "Denegada" is flagged as declined too.
- **Rows already saved** can't be fixed from the sheet (a row doesn't keep the email's text): 📘 Start here counts the
  POPULAR rows with that merchant, gives their dates, and says to delete them and run *Monitor by Date Range* for those
  dates (a deleted row is read again, v1.1.49). It can open Transactions now.
- Fixture `popular_consumo_wrapped.txt`: the real email's lines and tabs, data made up.
- **Why:** after v1.1.70, a review of one sheet's *Unclassified* rows found ~80 rows of public businesses (chains,
  cafés, stores, airlines, a gym, government offices) that any user would put in the same category. They belong in the
  keywords, not in each user's Custom Rules.
- **New keywords** (`02_categorizer.gs`): restaurants and cafés (McDonald's written "MC DONALDS", "WENDY'S", In&Out,
  Häagen-Dazs, Baskin Robbins, Granier, Cacharepa, Colaito, Goyurt…, plus `COFFEE`, `CAFFE`, `AREPA`, `EMPANADA`,
  `PARRILLA`, `DESSERT`, `PIZZER` — banks cut "PIZZERIA" short — and `TST`, Toast's restaurant-only terminal, as a
  whole word); groceries (Surtidora, Almacenes Unidos, Éxito); parking (`PARKIN`, RD Vial, LASA); shopping (Miniso,
  Dollarcity, Bershka, Nappa, Cecomsa, Downtown Center…); leisure (Smart Ticket, Dave & Buster's, the game stores
  ENEBA, Driffle and Eldorado.gg — "PAYPAL *ENEBA" too); subscriptions (LinkedIn, Porkbun, Vocal Star); pharmacies
  (Droguería, Clinicorp, Farmacia Carol through Banco Popular's terminal); Procuraduría; gyms (`FITNES`, cut short);
  Lusergas (cooking gas, Rent & housing); a pet store; a taxi stand.
- **Travel gets keywords:** airlines (Arajet, JetBlue, Avianca, Copa, American, Delta, United, Spirit), airports
  (`AIRPOR`, cut short) and lodging sites (Airbnb, Booking.com, Expedia). It is tried after Restaurants, Shopping and
  Public transport, so a meal or the parking at an airport keeps its own category (v1.1.70 left Travel by hand only).
- **Left out on purpose:** names too generic to be safe for everyone ("OPERADORA DE", "D VICTOR", "DOS POR PREMIUM",
  "BOLD*<name>" — Bold is a payment processor, not a kind of business) stay a Custom Rule. A bare `EXITO` would catch
  "TRANSFERENCIA EXITOSA", so only `EXITO JUNIN` and `ALMACENES` are keywords. `UBR*` is not made Delivery: the bank
  prints it for an Uber ride's estimate (v1.1.67, real alert), so it stays a ride.
- **Tests changed on purpose (keywords):** "CACHAREPA CHURCHILL" was the suite's example of an unknown merchant; it is now a
  restaurant (an unknown name takes its place), and "BANCO POPULAR CAROL AV. I" is a pharmacy (bare "CAROL" still is
  not). `tests/v171.test.js`: every reviewed descriptor, the Travel order, false positives, a Custom Rule still wins.

### v1.1.70 (Oct 14, 2026) — new spending categories: 25 in 8 groups, Unclassified as the fallback, money that isn't spent named apart
- **Why:** a year of one user's rows showed most of what was logged as spending in two buckets that explained nothing. "Dining/Delivery + Entertainment + Other" was the fallback (since v1.1.5), so every
  merchant the tracker didn't know landed there, next to restaurants — half of all spending, including shopping, a whole
  trip, delivery and bars. "Transfers (uncategorized)" held a quarter: deposits to the broker (counted as spending), loan
  installments, bank taxes. Both users reviewed a proposal and agreed on the list and the decisions below.
- **The categories** (`02_categorizer.gs`): Housing (Rent & housing · Utilities · Phone & internet), Food (Groceries ·
  Restaurants & cafés · Delivery), Mobility (Ride apps & taxis · Public transport & parking · Fuel & vehicle), Health &
  care (Health & pharmacy · Personal care · Pets · Gym), Lifestyle (Subscriptions · Shopping & home · Leisure & going out
  · Education & books), Travel, Bank & debt (Bank fees & taxes · Loan payments · Insurance), Other (Cash · Government &
  procedures · Payments to people · Unclassified). Each old category's keywords moved to the one they belong to; a few
  public merchants and generic words were added (water utilities, hardware and home stores, colmados, bakeries…).
- **Unclassified is the fallback:** what no keyword knows stays visible instead of looking like a restaurant.
- **Agreed decisions:** Travel and Payments to people have no keywords — chosen by hand or with a Custom Rule (a trip's
  purchases keep the category of what they are). PayPal: "PAYPAL *<merchant>" takes that merchant's category, bare
  PayPal is Unclassified (it says nothing of what was bought). Cash withdrawals are their own category. Personal care and
  Pets are kept (the other user's file has both). Home repairs, laundry and sports gear are in Shopping & home, not in a
  fixed category: a one-off in a fixed category inflated the daily summary's month-end pace for three months.
  Insurance premiums are fixed. Names stay in English.
- **Keyword order is its own list** (`CATEGORY_MATCH_ORDER`), not the display order: several past fixes depend on one
  category being tried before another, and those pairs are now in different groups (Delivery before Ride apps for
  "UBER EATS", Restaurants before Fuel for "BONJOUR TOTAL", Shopping before Public transport for "METRO PLAZA", Pets
  before Health for "CLINICA VETERINARIA", Subscriptions before Shopping for "AMAZON PRIME").
- **Fixed or variable comes from one place:** each category says it. The Dashboard (`FIXED_CATEGORY_NAMES`) and the
  summaries (`SUMMARY_BILL_CATEGORIES`) had lists of their own that had drifted apart — Electricity was a bill in the
  emails but variable on the Dashboard. Both lists are gone.
- **Transfers the tracker names by itself:** a bank's tax-and-commission row → Bank fees & taxes; "Pago de préstamo …"
  → Loan payments (a Custom Rule still wins); a transfer whose beneficiary has an Investment Accounts deposit keyword →
  **Investments & savings**, a new reserved category that, like Exclude, is never spending (it wins over a rule and over
  an Exclude you set by hand on such a row). The broker's deposits still fund the portfolio's return as before.
- **Dashboard:** each group's row (its subtotal) with its categories below, in "Where the money went" and in "Year at a
  glance"; TOTAL adds the groups and the uncategorized transfers, so no category counts twice. The heat map colours the
  categories only. A new block, **Not spending**, shows the month's card payments, transfers between your accounts,
  investments & savings, money received and purchases left out (Uber holds, Exclude by hand). By bank leaves investments
  out. "Which card for what" names the tracker's category for each kind of spending. The Categories sheet shows each
  category's group.
- **Saved rows move by themselves:** Recategorize recomputes every automatic category. A category set by hand with an
  old one-to-one name (Rent, Electricity, Telecommunications, Streaming & Subscriptions, Gym + Calisthenics, Vehicle Gas,
  Education) takes its new name. One with a name that merged several kinds of spending takes the new category the
  keywords find when it is one of its own family, otherwise the family's main one ("Groceries + Barbershop" on a
  barbershop → Personal care; "Dining/…" on a transfer → Unclassified). Custom Rules on a one-to-one name are renamed in
  the sheet; one on a merged name keeps working as a category of its own and 📘 Start here asks you to choose.
- **BDI Digital "Comprobante de Transacción"** (a transfer to another BDI account, often a currency exchange) had no
  reader — the only one of the samples shared on Oct 14 that went to Unrecognized. Now a Transfer of what left the
  source account (the first "Monto"), with what arrived and the rate in the context. The email doesn't say whether the
  account is yours: a Custom Rule on your name makes it Exclude. Tax and commission: a Bank fees & taxes row per
  currency when not zero. The other new samples (Scotiabank, Banreservas, BDI Online) already read correctly with v1.1.69.
- Tests: 295 (11 new in `v170.test.js`), on `src/` and on the single file (mutation-checked: 27 mutations, each caught).
  Tests that pinned the old category names were updated on purpose, each to the category the same merchant gets now.

### v1.1.69 (Oct 9, 2026) — another user's Unrecognized sheet: Scotiabank transfers, BDI Online, Banreservas loans and deposits, BHD declines
- **Reported:** 19 rows in Unrecognized, with real samples of each transactional format. Each sample replayed through
  the whole reader, in memory; every other sample reads as before.
- **Scotiabank transfers sent** ("Transferencias a terceros" / "Transferencias a cuentas propias") had no extractor
  (Scotiabank is strict, so they went to Unrecognized). Now: to your own credit card, a Card Payment (Exclude); to a
  loan, a loan installment (money out, no category); to another account of yours, Exclude; to a third party, a
  Transfer (the email doesn't name who). An amount with no currency is DOP, as in Scotiabank's other alerts. The type
  is read from the body, not the subject, so Recategorize keeps a card payment as one.
- **BDI "BDI Online: Comprobante de Transacción"** is the card payment BDI already read since v1.1.62, laid out in
  columns (every label, then every value), so neither the type nor the amount was found. Now the amount paid comes from
  the second table, and the tax and commission are their own row, as before. The holder and the card number are not kept.
- **Banreservas "Recibo de la transacción" — "Pago de Préstamo Propio"**: a loan installment from the app. Saved as a
  Transfer named after the loan ("Pago de préstamo *1234"), no category, its tax a row of its own.
- **Filtered, not Unrecognized:** a card cancelled (POPULAR), a contact form received (BDI), a service request received
  or completed (Scotiabank).
- **Banreservas "Notificación - Dep de ahorros sin libreta"**: cash or cheques deposited at a branch. Money in
  ("Depósito en oficina: <depositor>"); Exclude when the depositor is the account holder (the same rule as the other
  banks' transfers received), otherwise no category. The depositor's ID and the account are not kept.
- **BHD "Denegada- Confirme Banco"**: three declined attempts in two minutes went to Unrecognized as "Amount not
  found" — the row's status wasn't one BHD's reader knew, so the row wasn't recognized at all (the sheet's
  300-character excerpt stopped right before the table; the `.eml` showed it). "Denegada"/"Denegado" are declined
  statuses now, with the bank's note after a dash: the email is filtered as declined, nothing saved.
- Tests: 284, on `src/` and on the single file (mutation-checked: 27 mutations, each caught). Fixtures: the real
  structure with invented data.

### v1.1.68 (Oct 9, 2026) — Banesco's new statement layout (RD$ before every amount)
- **Reported:** the September 2026 Banesco savings statement went to Unrecognized: "Statement doesn't add up — nothing
  taken from it: no transactions found; credits add up to 0.00, the statement says …". The PDF itself was read
  fine; the bank changed the layout. Every amount now carries its currency ("RD$100.00 RD$253,675.36"), so no row
  matched "<date> <description> <amount> <balance>"; and the holder's name moved (after the account number, and before
  "Moneda:" in the transactions header).
- **Now:** the currency signs before the amounts are dropped before reading the rows; the holder is found in either
  place; the currency comes from "Moneda: DOP|USD" first, since the new layout lists RD$ rate ranges even on a statement
  of another currency. The all-or-nothing check is unchanged: the rows must still add up to the statement's totals.
  Checked in memory with the real statement: 30 rows, totals and closing balance match, the month's only credit (interest)
  taken. The older layout reads as before.
- Not verified: a USD statement in the new layout (no sample; `US# Changelog

Every release, newest first. Each entry says what was wrong, how it was found and what changed.

 before each amount is assumed and handled).
- Tests: 276, on `src/` and on the single file (mutation-checked: the signs dropped, each holder position, the currency
  from "Moneda:"). Fixture: the new layout with invented data.

### v1.1.67 (Oct 7, 2026) — Uber rides checked against Uber's trip receipts
- **Reported:** Uber rides paid with a LAFISE card were counted more than once, while the card statement shows only
  the final fare. Uber authorizes an estimate when a ride is requested; when the fare changes it authorizes the final
  amount (and the estimate is released), or charges a lower fare with no new alert; a request that never becomes a
  trip leaves an authorization too. The bank emails every authorization as a purchase. Checked on three real days
  (alerts and receipts, Sept–Oct 2026, one of each case): the sheet had 1.4–1.7 times what Uber charged; the new
  matching gives exactly what was charged on all three.
- **Now:** after saving, each run reads Uber's trip receipts ("Your <day> <time> trip with Uber", `noreply@uber.com`):
  when the ride was requested and what each card was charged ("Mastercard ••••1234 (LAFISE) DOP …"). The ride alerts
  around each receipt (`UBER*RIDES`, `UBER RIDES-…`, `UBR* PENDING.UBER.COM`; the alert's time from Gmail, since the
  sheet keeps only the day) are matched (`matchRideReceipts`): the alert of the receipt's amount is the charge
  ("(Uber receipt)"); the estimate and requests that never became a trip, from 30 minutes before the request up to the
  charge, are holds — Exclude, "(Uber hold, not charged)", kept by Recategorize; a ride with no alert of its amount has
  its own alert corrected to the amount charged, saying what the alert said. An alert near no receipt is left as a
  charge (a missing receipt never removes a real one) and counted in the run summary. Uber Eats is not touched.
  Without receipts in Gmail nothing changes; a category you set on a hold is yours.
- The run summary has a 🚕 line; the log names each row decided.
- Not covered yet: receipts in Spanish, a tip added after the ride, rides requested in another time zone.
- Tests: 272, on `src/` and on the single file (mutation-checked: the charge by amount and nearest the receipt, the
  correction, holds before the charge only, the 30-minute window, duplicated receipts, bank and currency, settled rows,
  Eats left alone, 12 AM, Recategorize, the run step). Fixture: a receipt with the real structure and invented data.

### v1.1.66 (Oct 7, 2026) — a regression over the real samples: HTML-only emails, statement credits counted twice
Found by a full regression: every real sample email replayed through the whole reader, in memory.
- **LAFISE "¡Transferencia exitosa!" (app transfers) were not read.** The real email has an EMPTY plain-text part;
  everything is in the HTML. The bank reader only used `getPlainBody()`, so the email went to Unrecognized as "Amount
  not found" (the investments reader already fell back to the HTML). Now, when the plain part has no text, the HTML is
  read as text (`emailPlainText`, `htmlToPlainText`: one line per block or cell, bold as `*text*` as Gmail writes it,
  entities decoded). A plain part with text is used exactly as before. With the real email in hand, the extractor
  written in v1.1.10 without a sample reads it (amount, currency, reference); "entre tus cuentas" makes it yours
  (Exclude). HTML fixture with the real structure and invented data. What `getPlainBody()` returns in Apps Script for
  an empty part could not be checked here: an Unrecognized row "Amount not found" for that subject confirms it.
- **A transfer sent to your own account lost its Exclude at the end of every run.** v1.1.63 marks it Exclude when read,
  but Recategorize (run after every update) only kept the "(own account)" mark for money received, and set the
  category back to empty: the transfer was "open" again. Now sent and received alike.
- **BANESCO transfers received were counted twice.** Since v1.1.62 the email "Notificación de Transferencia Recibida"
  is read, and the monthly statement imports every credit (v1.1.55); their references differ, so both were saved and
  the income doubled. A statement credit and a notified one (email or typed by hand) of the same bank, currency and
  amount, at most 5 days apart (`STATEMENT_MATCH_DAYS`: the email is dated when it arrives, the statement when the
  bank posts it), are the same money; the first saved stays. Each credit pairs once, so of two equal transfers with
  one notified, the other is still saved. Pairs already saved by earlier versions are not removed (delete the
  statement row by hand), but they are paired again so a later credit isn't taken as their copy.
- **Amounts typed by hand** like "1.234,56" became 1.23456 (every comma dropped) and were saved without a word. Now
  `typedAmount` accepts numbers and text like "1,234.56", "4800", "RD$ 1,500"; anything else ("1.234,56", "1.500")
  goes to Unrecognized with what was typed, and the reason shows the format.
- `.gitattributes`: LF everywhere, as CI checks it out. On Windows with `core.autocrlf=true` a test of BDI received
  failed only there (its fixture got CRLF).
- The real BANESCO "Transferencia Recibida" sample confirms the email does not name the sender (only the sending bank),
  as v1.1.62 supposed: the row is named "Transferencia recibida desde <bank>".
- Tests: 259, on `src/` and on the single file (mutation-checked: the HTML fallback, the own-account mark on the email
  and in Recategorize, the statement pairing and its window, one pair per credit, the typed-amount format).

### v1.1.65 (Oct 6, 2026) — the month-end pace counts bills once
- **Reported:** on day 5 the daily summary said "At this pace the month ends around … — 166% of your net income".
  The pace was everything spent so far × days in the month / day of the month, so a rent paid on day 1 was counted
  6.2 times (31/5), and the rent was most of what had been spent. The test
  reproduces the alarm first with invented amounts of the same shape (rent on day 1, a gym transfer, a subscription,
  a normal week of Uber Eats and fuel).
- **Now:** bills and fixed costs (the same categories left out of the day-to-day comparison since v1.1.26: Rent, Gym +
  Calisthenics, Telecommunications, Streaming & Subscriptions, Electricity) count once; only day-to-day spending is
  extrapolated. The bills of a usual month (average of the last three months) not paid yet this month are added
  once, so the pace is not low before rent day; a bill paid above its usual adds nothing negative.
- Same warning thresholds (85% and 100% of net income), same day-5 start, same texts; the email's tile and text line
  show the new figure.
- Tests: 249, on `src/` and on the single file (mutation-checked: the old formula, bills counted once, day-to-day
  extrapolated, pending bills added, paid bills not added again, no negative pending).

### v1.1.64 (Oct 5, 2026) — the daily summary compares with a typical day
- **Reported:** a day with a tank of fuel and three Uber Eats came out "+730% vs. average". The comparison divided
  yesterday by the 30-day average, so one tank of fuel or one big purchase made an ordinary day look like a spike, and
  any day 50% over the average was a warning. The test reproduces the number first (a 60-day history whose 30-day
  average gives exactly +730%), then checks the new behaviour.
- **Typical day:** the median of the day-to-day totals (bills and fixed costs left out, as since v1.1.26) of the last
  60 days, or fewer if tracking started later; a day with nothing spent counts as RD$0. A few big days don't move a
  median the way they move an average. It replaces "Daily average" in the email's tile, line and subject.
- **Warning:** only when the day ranks among the highest of those days — above the 90th percentile (nearest rank, so
  the threshold is a day that really happened) — never from a percentage. The message names the threshold and the
  typical day.
- **One-off purchases** of three typical days or more (bills excluded) are named apart: "Includes SHELL, RD$2,500 · the
  rest of the day (RD$1,260) +196% vs. a typical day (RD$425)", and the subject says "(incl. SHELL RD$2,500)". The
  whole day still decides the warning; the percentage is only for the rest. Being below a typical day keeps its
  percentage (it cannot exceed 100%).
- **Little history** (under 7 days) or **a typical day of RD$0** (most days with nothing spent) is said in words, with
  no percentage, no one-off names and no warning (with most days at RD$0, any purchase would rank "high").
- The Setup Wizard's section is now "Comparison with a typical day and your usual month" (same setting: saved
  configurations keep it).
- Two tests that pinned the 30-day average (v1.1.24, v1.1.26) were changed on purpose to the typical day, with the
  reason in them.
- Tests: 245, on `src/` and on the single file (mutation-checked: median vs. mean, 60 vs. 30 days, RD$0 days counted,
  bills out, the percentile and its RD$0 guard, the one-off multiple and its edge, the empty rest, the history minimum,
  the RD$0 typical day).

### v1.1.63 (Oct 5, 2026) — currency codes, LAFISE transfer notices, quieter Unrecognized, CLAUDE.md
- **Reported:** an Uber Eats purchase of DOP 390 was saved as USD. Its `.eml` confirmed the cause: the authorization
  code began with "US" (like "US34K7"), and v1.1.60 took the currency from the whole context. v1.1.62 already read the
  currency next to the amount; now the detector itself only takes "US" as dollars when written "US$" (or USD), so no
  path can read an authorization code as a currency. A test that kept the older behaviour on purpose ("as before") was
  changed deliberately, with the reason in it.
- **Reported:** LAFISE online banking's "Aviso de transferencia en banco local" came as Unrecognized. The samples were
  failed transfers ("Estado: Error") — saving them would have counted money that never moved. A failed one is now
  filtered as failed; one that went through is a transfer to the beneficiary (the success wording has no sample yet:
  any status that isn't a failure is read), and to the holder's own name, Exclude — own money is now recognized on
  transfers sent, not only received.
- Unrecognized noise skipped on purpose: replies and forwards ("RE:", "RV:", "FW:" — conversations with the bank's
  staff), LAFISE account notices (user blocked, temporary password, alias, duplicate session, unblocked) and BDI's
  online registration emails. A real purchase whose footer mentions them is still read.
- `CLAUDE.md`: the shared project context (Claude Code loads it on its own; in a chat it can be attached), kept up to
  date with each version. Personal preferences go in `CLAUDE.local.md`, ignored by git.
- Tests: 235, on `src/` and on the single file (mutation-checked: the currency rule, failed transfers, own money on
  transfers sent, the notice reader, the reply rule).

### v1.1.62 (Oct 2, 2026): real emails as Gmail gives them; transfers received at BANESCO; the Dashboard's sums checked
- **Reported:** LAFISE's second card template ("Detalle de Transaccion Tarjeta de Crédito") was still "Amount not found",
  49 of them in Unrecognized; QIK purchases didn't show up. **Cause:** Gmail's `getPlainBody()` writes bold as `*text*`
  ("*COMERCIO: *UBER*EATS …", "*MONTO: *100.00", "*RD$ 20.00*"), and the fixtures of v1.1.60/61 had no markers, so the
  tests passed while the real emails failed. QIK's was worse: its extractor missed the bold amount, so the security
  footer ("código de seguridad") filtered the purchase without a trace. The newer extractors read the text through
  `flatText()`, which drops a marker (an asterisk touching a space or an edge) and keeps one inside a word (UBER*EATS,
  PedidosYa*Market, a masked card). Fixtures now carry the markers where the real emails have them, and a test checks
  that bolding every line of every newer fixture reads the same rows. LAFISE's first template is untouched, except
  that the currency written next to the amount now wins over the rest of the email (below).
- **Reported:** BANESCO transfers received ("Notificación de Transferencia Recibida") were saved as transfers sent: the
  subject wasn't known, and the body's "Transferencia Recibida" made it a Transfer, so money in counted as spending
  when it had no category. Now Incoming (negative): the sender from a sender field, or from "Concepto: LBTR <name>"
  (as in the transfer sent), else the sending bank; yours (Exclude) when it's the beneficiary. No sample of this email
  yet: written from the one sent and from what the old extractor read off it. **Rows already saved** are repaired by
  Recategorize (it runs after every update): the subject makes them Incoming and a positive amount turns negative.
- **Reported:** a category's month on the Dashboard was far above what its rows seemed to add up to. The Dashboard was
  right for its data: one of the rows is in **USD**, and it's converted at the USD rate. Whether that email really said
  USD is open (no sample). One way it could be wrong was found and closed: LAFISE's first template took the currency from the first
  currency-like token anywhere between the merchant and the amount; now the one written next to the amount wins.
- **Requested, "check every category's calculation":** a test now **computes** the Dashboard's formulas (an evaluator
  for exactly what it writes: SUMIFS by currency × rate, DATE, EDATE, SUM) over transactions in every category, currency
  and type, against totals worked out by hand. It confirmed the arithmetic, and found one gap: a category typed by hand
  with no Custom Rule had no row, so its amounts were in no total. It gets a row now.
- From the Unrecognized sheet (all 59 resolved): BDI's card payment from the account ("Comprobante de Transacción",
  "Pago Tarjetas de Crédito") is a Card Payment, with its tax as its own Transfer row (an item can now carry its own
  type). Not a movement of their own, now filtered: BDI's "Transacción Interbancaria - Completada" (it confirms a
  transfer already read from its Comprobante, same time), QIK's "Código CASH para ti creado" (the money leaves with
  the withdrawal), Banreservas' payroll notice (the salary is set in the Setup Wizard, as with POPULAR's) and loan
  reminder, and BHD's purchase-validation code. Banks declare these in `ignore`, checked before anything else.
- Tests: 230, on `src/` and on the single file (mutation-checked, 16 mutations).

### v1.1.61 (Oct 1, 2026): more formats from real samples; Banreservas; unknown emails never guessed for the newer banks
- **Reported:** BDI emails that aren't purchases were saved as spending, among them a welcome email that lists the first
  deposit and the account's limits. Found on a real sample: a BDI interbank transfer **received** has the same subject as
  one sent ("… transacción Interbancaria"), so it was typed Transfer; its extractor (sent only) returned nothing and the
  generic amount guesser saved RD$ received as a transfer sent, with a garbled name. v1.1.60's note said such an email
  was "left for Unrecognized", but the guesser ran anyway. Now:
  - a bank can read the type from the body (`detectType`). BDI's "Interbancaria Recibida" is Incoming (negative; yours,
    Exclude, when the payer and the beneficiary are the same person), and Recategorize keeps it, since an Incoming row
    keeps its type (v1.1.51);
  - **strict banks** (BDI, Scotiabank, QIK, Banreservas): an email none of their extractors recognizes goes to
    Unrecognized ("Format not known yet: nothing guessed"), never to Transactions;
  - welcome and account-opening emails ("bienvenido/a", "primer depósito", "apertura de cuenta") are non-transactional.
    A real transaction that says so is still read, as with the security footer in v1.1.60.
  Rows already saved from those emails stay until deleted; once deleted, a date-range run reads the emails again.
- **Reported:** Scotiabank purchases never showed up. The real email reads correctly through the full parser (in memory)
  and did in v1.1.60, so the cause is outside the parser; the likeliest is the bank being unticked (a bank added in a
  new version starts unticked in a setup saved before). A run now checks the banks that are NOT ticked (one search each,
  at most one result) and names those with emails in the range in the summary. The summary also counts what each bank
  gave ("🏦 Parsed by bank"), so a bank that gives nothing is easy to spot.
- From real samples (another user; fixtures keep the structure with invented data):
  - **LAFISE** card payments (bancanet@notificaciones.lafise.com) and a second card-purchase template ("Detalle de
    Transaccion Tarjeta de Crédito", notificacioneslafisedo@lafise.com.do). Neither sender was in the search, so neither
    ever arrived. Payments are Card Payment (Exclude), only when "Exitoso", with the card's masked number in the name;
    the purchase's currency comes as a cut-off word ("PESOS DOMI"), and a word that isn't known is not guessed.
  - **QIK** Código CASH withdrawals (they were filtered: their footer mentions a security code and no extractor knew them).
  - **Scotiabank** "Pago al Instante recibido": Incoming, named after the sending bank (the email names no person).
  - **Banreservas**, a new bank: transfers sent from the app (the beneficiary; the tax and commission as their own row
    when not zero), TuEfectivo withdrawals (the phone number is not kept) and transfers received (Incoming; the email
    doesn't name the account holder, so whether it's your own money is left to a Custom Rule).
- Tests: 219, on `src/` and on the single file (mutation-checked, 15 mutations: strict banks, the type read from the
  body, both new LAFISE senders, the card-payment template, only Exitoso, the currency word, QIK cash, the holder check,
  the welcome keywords, the zero fee row, the unticked-bank check and its summary line).

### v1.1.60 (Sept 30, 2026) — BDI read for real; Scotiabank and QIK added
- From real samples (shared by another user; the fixtures keep their structure with invented data): **BDI** card
  purchases (a table of rows — approved ones only) and interbank transfers sent ("[Salida]": the amount to the
  beneficiary, and the tax and commission as their own row when not zero; anything else is left for Unrecognized). BDI
  had no extractor until now, only a generic amount guess. Two new banks: **Scotiabank** (card authorizations, the
  amount in its own currency) and **QIK** (card purchases — the purchase, never the available balance the email shows).
- **Found on the QIK sample:** its security footer ("we'll never ask for your card's … security code") made it look
  like a security-code email, and it was filtered. When the bank's own extractor finds a real transaction, the email is
  read; a real code email (no amount) is still filtered (mutation-checked).
- One list of banks, `BANK_ORDER`: the Setup Wizard's checkboxes, View Config and the tab order come from it (they were
  six hand-written lists). In a setup saved before, a bank added since starts unticked, so saving doesn't turn on banks
  that aren't used.
- Card catalogue: QIK Mastercard (1% on everything), BDI Visa Clásica, Scotiabank American Express Gold and BHD Visa
  LifeMiles — public product facts only. The rate is the base cashback every purchase earns; points, miles and
  day-specific or yearly promotions are in the note, and nothing about a particular holder (credit limit, statement and
  payment days) is in the code.
- Tests: 210, on `src/` and on the single file (mutation-checked: the footer rule, approved rows only, sent transfers
  only, the fees row); the wizard checked in a real browser.

### v1.1.59 (Sept 30, 2026) — several other incomes; other deductions; each in its currency
- **Requested:** the Setup Wizard takes as many other incomes as needed (up to 10), each in DOP, USD or EUR, and a new
  **Other Monthly Deductions** list under Monthly Deductions, the same way — a loan installment, a cooperative, insurance.
  Configuration keeps the lines and their totals per currency; the Dashboard converts every line at its live rates (a new
  "Other deductions" row; the sections below it move down a row) and the summaries' net income adds the incomes and
  takes the deductions off.
- An older setup's single "other income" becomes the first line, and the Dashboard keeps showing it even before the
  wizard is saved again: a missing Configuration key can now be derived from the setup instead of defaulting to 0
  (mutation-checked). Saving still accepts the older single field.
- A password-protected statement PDF is named as such in Unrecognized instead of failing on unreadable content. Reading
  one (a national-ID password, as some banks use) waits for a real protected statement: it needs PDF decryption that can
  only be verified against one, and the ID would be kept in the script's private properties, never in the sheet.
- The wizard's lines were exercised in a real browser (prefilled, added, removed, what's sent on save). Tests: 203, on
  `src/` and on the single file.

### v1.1.58 (Sept 30, 2026) — typed transfers keep their date; typed again, they're repaired
- **Reported:** transfers sent, pasted from Excel into Bank Transfers, were saved with no date — while rows pasted as
  text into Incoming Transfers kept theirs; deleted and pasted again, they were saved twice. The difference: v1.1.57
  passed a pasted real date (a Sheets Date) straight on, and those came out empty in Apps Script, which the test mock
  couldn't reproduce. The day now always goes through its yyyy-mm-dd text into a new date, whatever was pasted.
- After saving, the rows are read back: one without its date is dated again, and the log says so — if anything still
  loses a date, it's corrected and the reason shows in View › Executions.
- A row typed again that matches one saved without a date (same name and amount, "Added by hand") gives it its date
  instead of being saved a second time — pasting the same file again repairs the rows already saved.
- Found by the tests: `normalizeDateForCompare('2026-08-28')` returned the 27th — a yyyy-mm-dd text parsed as midnight
  UTC is the day before in Santo Domingo. A yyyy-mm-dd text is now taken as its day, everywhere.
- Tests: 198, on `src/` and on the single file (mutation-checked: the day shift, repairing, the check after saving).

### v1.1.57 (Sept 30, 2026) — transfers sent can be typed by hand too
- **Requested:** add the outgoing transfers of a bank that doesn't notify them. Bank Transfers takes rows typed by hand
  the way Incoming Transfers does (v1.1.54): saved into Transactions as a Transfer (positive) before the sheet is
  rebuilt, the category kept as yours — or, left empty, set by Custom Rules like any transfer — and imported once.
- Found by an existing test: Bank Transfers sheets from before v1.1.39 have no Ids, so their rows looked typed by hand
  and would all have been saved again. A row without an Id that matches a saved transfer (date, name, amount — the key
  the category sync already uses for those sheets) isn't imported (mutation-checked). Tests: 194.

### v1.1.56 (Sept 29, 2026) — the daily investments figures use prices that actually loaded
- **Reported:** the daily report's investments looked wrong and its "biggest moves" didn't really show. Each refresh
  rewrites Holdings' GOOGLEFINANCE formulas and read their values right after `flush()` — while they were still loading,
  so every stock fell back to its last known price (the ledger's, usually the snapshot's) and that went into the history
  as the day's price. Day after day the same prices: no moves, stale daily changes, and a false jump on a day they did
  load. A refresh now waits for the prices (checking each position's Price source every 1.5 s until all are live;
  stopping after 4 checks without progress — a symbol Google Finance doesn't know never loads — or at 15 s). A position
  still without a live price is valued at the history's latest price and recorded with no price, so it can't make a
  move that didn't happen; the daily email says how many.
- "Biggest moves" now come from the market's own change of the last session (GOOGLEFINANCE "changepct", kept in a
  hidden Holdings column and in the history's new Day change column) — a Monday shows Friday's moves instead of none,
  since the prices at 6 AM on Sunday and Monday are both Friday's close. Crypto, with no session, still compares with
  the previous update's price.
- Tests: 190, on `src/` and on the single file (mutation-checked: the wait, session moves, valuing at the history's
  price, giving up on a symbol that never loads).

### v1.1.55 (Sept 29, 2026) — every credit on a statement; statements read again
- **Requested:** credits with other descriptions were left out of Banesco statements (only "Ach Ibanking" and "Lbtr …"
  were taken). Every credit is now taken, its description kept as the name so a Custom Rule can match it; what it pays
  back stays the user's call. Interest is a credit too (Exclude it). Credits whose description names the account holder
  (first two names) are yours, like an LBTR from the holder.
- Statements already imported are read again: saved emails used to be skipped, so the credits a newer version takes
  would never have come. Each row is recognized by its reference (bank, day, amount, balance), so nothing is saved
  twice; and statement rows get an id from that row, not from their position in the list — positions moved once more
  credits were taken, and a new credit could have been dropped as the duplicate of an older one (mutation-checked).
- The synthetic statement is now generated by `tests/fixtures/statements/make_statement_text.py` (two more credits:
  another description, one naming the holder). On the real statement: every credit, totals matching.
- Tests: 184, on `src/` and on the single file.

### v1.1.54 (Sept 29, 2026) — categories apply as you type them; incoming transfers typed by hand
- **Reported:** incoming transfers didn't change the Dashboard. Its formulas do net them (by category and month), but
  they read Transactions, and a category typed in Incoming Transfers (or Bank Transfers) only reached Transactions at
  the next update. The simple onEdit trigger now copies it to its Transactions row as it's typed (found by the row's
  Id), so the Dashboard changes at once. (Each transfer counts in the month of its date.)
- **Requested:** incoming transfers typed by hand. A row typed in Incoming Transfers (no Id) is saved into Transactions
  as money received before that sheet is rebuilt — at the next update or 🔁 Recategorize — with the category as yours
  (never replaced by recategorizing), and marked with its Id at once, so an interrupted update can't import it twice. A
  row without a date or an amount is listed in Unrecognized with what was typed, not silently dropped; Unrecognized
  gives a Gmail link only to rows that came from an email.
- Tests: 183, on `src/` and on the single file (mutation-checked: the instant copy, saving typed rows, typed categories
  kept, importing once).

### v1.1.53 (Sept 29, 2026) — Incoming Transfers treated like Bank Transfers everywhere
- **Reported:** Incoming Transfers wasn't formatted with the rest after recategorizing. Its styling was applied (it uses
  the sheet layouts), but three places list sheets by name and v1.1.51 added it to none: fitting the columns (so it
  looked unformatted — narrow, cut-off columns), sorting by date, and 🗑️ Reset System (a derived sheet left behind with
  old data). A test now requires it to get what Bank Transfers gets — same conditional formats, same widths for the same
  content, the same order — and to be deleted by the reset. Tests: 179, on `src/` and on the single file.

### v1.1.52 (Sept 29, 2026) — statements read by the tracker itself; LAFISE announcements filtered
- **Reported:** every Banesco statement ended in Unrecognized ("totals were not found · 0 row(s) read"). v1.1.51 had
  Google Drive convert the PDF to a Doc — the one step that couldn't be tested outside Apps Script — and on the real
  statements the text it returned had neither totals nor rows. The PDF is now read by the tracker (new `09_pdfText.gs`):
  it inflates the page content (a pure-JS FlateDecode), follows the text operators with their positions (cm, Tm, Td,
  TJ spacing, Tc/Tw/Tz), decodes WinAnsi, /Differences glyph names and Type0 ToUnicode maps, and rebuilds the lines
  with each glyph's real width. On the real statement: 20 rows, totals matching, the four incoming transfers — through a
  whole run, in memory. No Drive API service, no extra permissions.
- A first version joined pieces by an estimated width and split words ("B alance", "C réd itos"); real glyph widths
  fixed it. The synthetic PDF fixture (`tests/fixtures/statements/make_synthetic_pdf.py`, invented data) is written the
  way the real file is — pieces placed at real widths, words spaced by TJ numbers with no space character, a Type0
  title — so a reader ignoring either fails (mutation-checked). Inflate is checked against Node's zlib (stored, fixed
  and dynamic blocks; wrapped and raw; up to 1 MB).
- **Reported:** LAFISE's "HORARIO TRANSFERENCIAS PAGOS AL INSTANTE" announcement (from the incoming-transfers sender)
  landed in Unrecognized as "Amount not found"; announcements are now filtered. Tests: 177, on `src/` and on the single
  file.

### v1.1.51 (Sept 28, 2026) — incoming transfers: money paid back reduces what you spent
- **Requested:** shared costs (rent, utilities) are paid with the user's cards and a roommate transfers their share —
  the Dashboard should show what was really spent. Money received is saved as a **negative** row of the new Type
  **Incoming**, the way reversals are: given a category it reduces that category everywhere (Dashboard formulas already
  net by category; the daily and monthly summaries now count Incoming rows). Without one it counts nowhere.
- Nothing is decided for the user (no rules for anyone's own situation): categories come from Custom Rules on the
  sender's name, or are typed in the new **Incoming Transfers** sheet (same layout as Bank Transfers, edits synced back
  to Transactions and kept by recategorizing). The one automatic rule is generic: money from your own account (the
  sender is the account holder — first two names, accents and cut names aside) is Exclude.
- **LAFISE** "TRANSFERENCIA ENTRANTE" emails come from a third address, now searched. Their body says "TRANSFERENCIA …
  RECIBIDA" and "PAGOS AL INSTANTE" (Transfer keywords): the subject now types them first, or they'd read as sent.
- **Banesco** doesn't notify most incoming transfers; its monthly savings statement (PDF) lists them. With the Drive API
  service on, the PDF is converted to a temporary Google Doc, read and trashed. Rows are read from the text in any layout
  (columns, one line, one cell per line); credit or debit comes from the running balance; and everything must add up to
  the statement's own totals (credits, debits, closing balance) or nothing is taken and it goes to Unrecognized. Credits
  by ACH ("Ach Ibanking", no sender) and LBTR ("Lbtr <name>") are the incoming transfers; interest is not. Checked on a
  real statement (20 rows, totals matching); the fixtures are synthetic.
- 📘 Start here: incoming transfers without a category; the Drive API when a tracked bank has a statement to read.
- Tests: 172, on `src/` and on the single file (mutation-checked: incoming typed as sent, the credit total check, own
  money after recategorizing, the summary netting).

### v1.1.50 (Sept 28, 2026) — Holdings named a menu item that no longer existed
- Holdings' note and its empty "Other accounts" row still sent people to "📊 Tracker › ➕ Add Fund / Pension Balance",
  renamed "➕ Add Balance or Deposit" in v1.1.40. Found reviewing a frame of the new demo video. A test now checks every
  "📊 Tracker › …" the tracker shows against the real menu (it fails with the old name back). Tests: 166.

### v1.1.49 (Sept 28, 2026) — a Spanish guide; deleted rows come back; Reset System starts over for real
- **docs/GUIA.md**, the user guide in Spanish (install, setup, 📘 Start here, daily use, categories, investments with
  HAPI, updating, common problems, adding a bank, privacy), linked from the README and from 📘 Start here. A test checks
  that it names every menu item exactly as the menu shows it and that its links resolve — so it can't fall behind.
- Found while documenting: the read log (v1.1.43) also recorded emails that WERE saved, so a transaction row you deleted
  was never read again — and after 🗑️ Reset System, re-reading the year skipped every email. The log now holds only
  emails with nothing to save (statements, promotions, declined); saved ones are recognized by Transactions itself.
- **🗑️ Reset System** also deletes Unrecognized, the read log and the "last update" record, and its confirmation says
  what's kept (the investment tabs: what you typed, which no email can bring back) and that it can't be undone. The
  guide's first draft had described it as only clearing settings — checked against the code before publishing.
- **Reported:** no investments in the monthly report — "Send Monthly Summary Now" reports the previous month, which was
  before the investment history began, so the section was left out without a word. It now says when the history starts
  and which summary will be the first with figures.
- Tests: 165, on `src/` and on the single file (mutation-checked: the read log, the reset, the guide).

### v1.1.48 (Sept 28, 2026) — paste the broker's portfolio screen to make a Snapshot
- **📊 Tracker › 📋 Paste Broker Positions** (also from 📘 Start here): paste the broker's portfolio screen as copied from
  the web app — plain, or with links — and the tracker reads each asset's ticker, quantity, value and gain into a
  Snapshot (cost = value − gain, price = value ÷ quantity, tiny prices kept exact) plus the cash from "Total money".
  A preview comes first; Save is enabled only after it, and again only after previewing any edit.
- "Total assets" in the paste is checked against the positions' sum: a position left out of the copy is named with the
  amount missing (the way a missing SHIB-sized position had to be found by hand before), and Save becomes "Save anyway".
- Saving the same account and day again replaces that snapshot instead of adding a second one. Tests: 161, on `src/`
  and on the single file (mutation-checked: the total check, same-day replacement); the dialog was also exercised in a
  real browser.

### v1.1.47 (Sept 28, 2026) — 📘 Start here: a checklist that checks itself
- New **📊 Tracker › 📘 Start here** (first in the menu): a sidebar with every step of setting up and keeping the tracker
  healthy — settings, the daily update and summary emails being scheduled, this year's emails read (and whether the last
  run stopped early, failed or is over a day old), emails waiting in Unrecognized, transfers this month without a
  category, and for investments: each broker's snapshot and where its return starts, undated ledger rows, deposits
  without an amount, fund and pension balances older than 45 days. Every step is checked against the sheet, never ticked
  by hand, so the list is also the health check. Each step has a button for what to do; buttons can only call a fixed
  list of functions and open a fixed list of tabs. The Setup Wizard ends pointing to it.
- New source file `08_startHere.gs`; the list of source files lives in one place (`tools/bundle.js`), which the test
  harness reads too. Tests: 155, on `src/` and on the single file (mutation-checked: an unscheduled update, ignored
  emails counted).

### v1.1.46 (Sept 28, 2026) — one file to install and update
- The tracker is published as **one file, `dist/FinancialTracker.gs`**: the seven files of `src/` in load order, built
  by `npm run bundle`. Installing and updating is pasting one file — nothing can be half-updated, mixed with another
  version or pasted into the wrong file (what removed the menu in v1.1.33). The whole test suite runs against it too
  (`npm run test:bundle`), and CI fails when `dist/` isn't what `src/` builds (`npm run bundle:check`).
- Considered and not taken: an Apps Script **library**. Per Google's documentation, a library's script properties and
  script lock are one instance shared by every script that includes it — two people's run records and runs would mix
  and block each other — its dialogs can't call library functions directly (each button needs a bridge function in
  every user's project), libraries add latency, and updating still means changing a version by hand.
- The user guide's install steps said six files and missed `07_investments.gs`; they now describe the one file, how to
  update, and how to move from the seven files. `clasp` pushes `dist/`. Tests: 149, on `src/` and on the single file.

### v1.1.45 (Sept 28, 2026) — a deposit notice edited into the deposit clears its flag
- **Reported:** a HAPI deposit notice stayed in Unrecognized after its amount was added — by editing the Notice row itself
  (type changed to Deposit, amount typed). Only a Notice paired with a separate Deposit was cleared, so with no Notice
  left its row stayed forever. A Deposit row carrying the notice's Gmail id now clears it too: both ways of recording the
  amount work. Tests: 147.

### v1.1.44 (Sept 28, 2026) — marking only what's pending; timings in the log; start-day sales are cash
- **Reported:** a year-long range was still killed — reading ended after about a minute, and nothing was logged until
  the 6-minute limit. The time went to marking: every thread in the range was marked read and labelled again, even the
  ones earlier runs had marked — minutes of Gmail calls over hundreds of threads. Gmail now lists the threads still
  unread or without the label (`{is:unread -label:Procesado}`), only those are marked, and marking stops at the time
  budget. The search returns its query for this.
- Every phase logs how long it took (⏱ save, mark, read log, each step), so a slow one shows in View › Executions.
- The missing-deposit check counts the proceeds of a sale made on an account's start day as cash at the start (a sale on
  Dec 31 that settles in January funds January's purchases without a deposit). Found reconciling a real broker history,
  whose cash matched the recorded flows to within cents once its deposits were complete.
- Tests: 146 (mutation-checked: re-marking, start-day sale proceeds).

### v1.1.43 (Sept 28, 2026) — long ranges finish; stopped runs stay light; undated ledger rows are flagged
- **Reported:** a year-long date range stopped reading in time ("54 thread(s) left") and then hit the 6-minute limit
  anyway. Two causes:
  - Emails read without saving anything — statements, promotions, notices, declined — were read again on every run (only
    saved transactions were skipped), so the same range kept re-reading them. Their ids now go to a hidden **Read Emails**
    sheet, tagged with the tracker version (after an update they're read once more, in case the new version reads them
    differently). Emails that failed aren't logged: they're retried.
  - A stopped run still ran every heavy step (sorting, recategorizing with the full formatting, investments with
    GOOGLEFINANCE). A stopped run now saves, marks and records what it read, and leaves those to the run that completes the
    range; and no step starts after 5 minutes. The summary lists what was left ("⏭ Left for the next run: …").
  - The formatting of every sheet ran twice per run (again after the investments step); now only the investment tabs are.
- **Reported:** two manual deposits showed no date. A ledger row without a date can't be placed in time and wasn't
  counted — silently. It's now highlighted in red, and Holdings warns how many rows aren't counted.
- Tests: 142 (mutation-checked: the read log, deferred steps, the 5-minute brake, the undated-row warning; and the
  deposit dialog's date, which the v1.1.40 test didn't check).

### v1.1.42 (Sept 28, 2026) — HAPI deposits missing from the ledger are flagged, one by one
- HAPI's "Deposit Completed" email has no amount, so it was skipped — and a deposit that didn't also arrive as a bank
  transfer the tracker reads went unrecorded, counted as gain. The email is now kept as a **Notice** row in the Investment
  Ledger (it moves no money), and every refresh pairs each notice with a recorded deposit of the same account dated from
  7 days before to 2 days after it (each deposit used once). Each notice left without one goes to **Unrecognized** —
  "Deposit without amount", with its date and a Gmail link — and leaves it once the deposit is added (➕ Add Balance or
  Deposit › A deposit). Notices on or before the account's tracking start are inside its start value and aren't checked.
- Tests: 137 (mutation-checked: the date window, one deposit per notice, notices before the start).

### v1.1.41 (Sept 28, 2026) — the balance/deposit dialog works again; every dialog's script is tested
- **Reported:** in ➕ Add Balance or Deposit, "A balance" and "A deposit" still showed the Units fields. v1.1.40 added a help
  text with an apostrophe ("account's") inside a quoted string of the dialog's own script; the template literal consumed
  its escape, the browser got a broken string and the whole script failed to load — so no option switched and **nothing
  could be saved**. The text no longer has it; the dialog declares UTF-8 and says "Deposit date" for deposits.
- Why the tests missed it: they checked the dialog's HTML for text and never ran its script. A new test compiles every
  dialog's page script as the browser gets it (Setup Wizard, date range, balance/deposit) and checks that every button
  and option calls a function that exists — it fails on the v1.1.40 file. The three modes were also exercised in a real
  browser. Tests: 132.

### v1.1.40 (Sept 28, 2026) — missing deposits are flagged; deposits can be added by hand
- **Reported:** HAPI's 2026 gain looked like it included the money put in. The maths was right (value − start − deposits);
  the data wasn't: only the deposits the tracker saw as bank transfers were recorded, and every missing one shows up as
  gain. Performance now checks each account: when the purchases since its start (net of sales and dividends) exceed the
  recorded deposits by more than US$50 and 5%, it says by how much — unless that came from cash already in the account,
  deposits are missing.
- **📊 Tracker › ➕ Add Balance or Deposit** (was "Add Fund / Pension Balance") gains a third option, *A deposit*: money
  put into an account on a date (a broker funded another way, pension contributions). The same deposit twice is refused.
- Tests: 130 (mutation-checked: the funding check, duplicate deposits).

### v1.1.39 (Sept 28, 2026) — categories you set by hand are kept; HAPI's return from an earlier date
- **Reported:** recategorizing — from the menu and in every daily run — wiped categories set by hand: a transfer you
  categorised went back to empty, a purchase you re-categorised went back to the tracker's choice. And Bank Transfers,
  where transfers are reviewed, is rebuilt from Transactions, so a category typed there was lost too.
  - Transactions gains a hidden **Auto Category** column (O): the category the tracker last set. A category different
    from it was set by hand and is kept. Rows from before this version: a transfer with a category no rule gives is taken
    as yours. Clear a cell to get the automatic category back.
  - Bank Transfers gains a hidden **Id**: before recategorizing, a category typed there is copied to Transactions as yours
    (a sheet from before the Id is matched by date, beneficiary and amount).
- **Reported:** HAPI showed "tracked since 2026-09-26" — an account with positions started at its latest snapshot. It now
  starts at the earliest of its first snapshot and its first balance: add HAPI's value on a past date (➕ Add Fund /
  Pension Balance, kind Broker) and its return runs from there, deposits since then counted as deposits. That balance
  only marks the start — it isn't listed under Other accounts.
- Portfolio History: every other day is banded in a visible colour (the row stripe was too faint to tell days apart).
- Tests: 126 (mutation-checked: manual categories kept, Bank Transfers edits carried back, HAPI's earlier start).

### v1.1.38 (Sept 28, 2026) — HAPI limit orders; Recategorize reorders tabs; hidden tabs stay hidden
- **HAPI limit orders** (from a live email in Unrecognized): a limit order's Cost includes the fee — e.g. 2 × 150.25 + 2.99
  = 303.49 — while a market order's doesn't. Both are accepted now; the cost basis is quantity × price either way (what HAPI
  itself shows as cost), the fee goes in its column and the row is noted "Limit order". A cost matching neither is still
  refused. The quantity was there all along; a one-character quantity line had been dropped while inspecting the email.
- **Reported:** tabs weren't reorganized after 🔁 Recategorize — that menu item never reordered them (only runs, the
  wizard, the Dashboard and investments did). It does now.
- Reordering activates each tab, which can show a hidden one: hidden tabs are hidden again afterwards, and nothing is
  moved when the order is already right. The test mock now treats activating a hidden tab as showing it (the worst
  case), and supports confirmation dialogs (`Button`, `ButtonSet`). Tests: 120.

### v1.1.37 (Sept 28, 2026) — investment changes account by account; distinct status colours; tab groups
- **Reported:** the daily email showed "+US$17,104 since Sat 26 Sep" — the day a fund and a pension were added. The change
  compared totals, so accounts added to the tracker counted as gain. Daily and monthly changes are now measured account
  by account: an account added in the period starts from its first recorded value, and the email says so.
- **Reported:** transfers without a category were highlighted in a colour close to Electricity's chip. A test now measures
  the perceptual distance (CIE ΔE) between every status colour and every category chip and requires ≥ 25 — it also
  caught the unreadable-merchant row colour at ΔE 5.8 from Rent's chip. Both changed (#FDBA74, #FCA5A5).
- **Tabs grouped**: spending, then Holdings / Investment Ledger / Portfolio History together, then settings.
  **📊 Tracker › 🙈 Show / Hide Settings Tabs** hides Investment Accounts, Configuration and Categories (Custom Rules stays:
  it's edited often and the emails link to it). Never automatic, and reordering never unhides them.
- Unrecognized: tracking links are removed from "What the email says". Tests: 116.

### v1.1.36 (Sept 27, 2026) — runs stop in time and resume; saved emails aren't read again
- Reported: a long run (a big date range) hit Apps Script's 6-minute limit — killed mid-step, with the "Saving…" toast
  left on screen and the last steps (recategorize, derived sheets, investments, Unrecognized) never run. A hard kill
  runs no `finally`, so the fix is not to reach it: reading emails — the slow part, one `getPlainBody()` each — stops
  3.5 minutes after the action started, which leaves time to save, mark and run every step. Threads not reached stay
  unread and the summary says to run it again; the next run continues.
- **Already-saved emails are skipped before being read** (their Gmail id is in Transactions). Every run used to read
  them again and drop them as duplicates — even the daily run, whose window re-reads the previous month — so a
  stopped range could keep re-reading the same emails and never finish. Same for HAPI emails already in the ledger.
- Tests: 112 (mutation-checked: saved emails not re-read, the time budget, unread threads not marked processed).

### v1.1.35 (Sept 27, 2026) — the Unrecognized sheet; balances update instead of duplicating
- **Unrecognized** lists every bank or broker email the tracker couldn't read — amount not found, a reading error, a
  HAPI email that didn't validate — and emails saved with an unreadable merchant: date, bank, subject, reason, what the
  email says and a link to it in Gmail. One row per email (a later run updates it and keeps your Status: New or Ignore);
  a row disappears once a later version reads that email. The run summary and the daily email's data-health line say
  how many are waiting. Styled like the other tabs (reason and status chips, ignored rows greyed out).
- **Fund / pension balances**: saving the same account with the same statement date again now updates that balance
  instead of adding a second row. An earlier statement date adds the start of that account's history.
- Tests: 108 (mutation-checked: resolved emails drop off, Status kept, balances not duplicated).

### v1.1.34 (Sept 27, 2026) — investment tabs with the Dashboard's look; Código Cash; one date format
- **Holdings redesigned** like the Dashboard: navy title band, six KPI cards (portfolio value, cost basis, unrealized
  P/L, return since start, dividends, deposited), underlined sections, striped tables with total rows, price-source
  chips, a weight colour scale, and two charts — value over time and allocation by account. The Investment Ledger
  (type and source chips), Portfolio History (day bands, TOTAL rows) and Investment Accounts (kind chips) are styled too.
- **Reported:** balances saved as units × price and as an amount showed their date differently ("9/27/2026" vs
  "2026-09-08") — dates were written as text, which Sheets converts or not depending on the cell. Dates are now real
  dates with one format, in Other accounts and Performance.
- **All accounts** in Performance showed later-starting accounts' start values as "Net deposits"; the return was right,
  the row wasn't. It now shows every account's start value and real deposits only.
- **Código Cash** (POPULAR): a withdrawal has no merchant column, so the status word "Aprobada" was saved as the merchant.
  A status word is never a merchant: these rows read "Código Cash (cash withdrawal)" (category Dining/Other) — new ones at
  parse time, saved ones repaired by recategorize, in a narrow step kept outside `computeRecategorization`, which still
  can never rewrite merchants (v1.1.19's C5 test caught the first attempt).
- Test mock: `hideColumns(column, count)` now hides every column, as Sheets does; style calls keep all their arguments.
  Tests: 103 (mutation-checked: text dates, "Aprobada" as a merchant).

### v1.1.33 (Sept 26, 2026) — progress toasts close; a dialog for fund and pension balances
- Reported from the live sheet: "Refreshing investments..." stayed on screen after the summary. A progress toast with
  no timeout stays until another toast replaces it, and nothing replaced it — nor any progress toast on an error path
  (daily run, date range, Setup Wizard). `withRunLock()` now closes whichever is still open when its action ends,
  successful or not; a test runs the actions and fails if a progress toast is left (mutation-checked).
- **📊 Tracker › ➕ Add Fund / Pension Balance**: a dialog that adds the Valuation row (units × unit price, or a
  balance), lists the account in Investment Accounts and rebuilds Holdings — instead of typing ledger rows by hand.
  A new row per statement; Holdings shows the latest of each account. Tests: 97.

### v1.1.32 (Sept 26, 2026) — portfolio history, real returns, investments in the emails
- **Portfolio History** sheet: every run records each position (quantity, price, value), cash and balance-tracked
  account in US$, plus a TOTAL row — one set per day (a second run the same day replaces it). Values are what
  `GOOGLEFINANCE` computed in Holdings, or quantity × price when a cell hasn't loaded.
- **Returns** per account and for all accounts, since each started being tracked (latest Snapshot, first Valuation, or
  first movement): **Modified Dietz** for the period (deposits weighted by the days they were invested) and
  **XIRR** annualized — only after 180 days, since annualizing a few weeks gives absurd numbers. Holdings shows them in
  a Performance block with a line chart of the total. (Sheets keeps embedded charts on `clear()`, so the rebuild removes
  the old chart instead of stacking a new one every day.)
- **Emails**: the daily summary gains an Investments section (value, gain since the previous day with deposits left
  out, biggest movers, return since tracking began); the monthly one, the month's gain vs deposits, dividends, fees and
  allocation. On/off in the Setup Wizard. Investment percentages use two decimals — daily moves are mostly under 1%.
- Tests: 93 (mutation-checked: chart replacement, time-weighted deposits, deposits not counted as gain, one set of
  history rows per day).

### v1.1.31 (Sept 26, 2026) — crypto prices from Coinbase; sanity check only against recent prices
- Reported from a live sheet: ETHUSD and SHIBUSD showed "last known" — `GOOGLEFINANCE` doesn't price crypto pairs
  (a known limitation). Crypto now comes from Coinbase's public spot price (`/v2/prices/<PAIR>/spot`, no key), one
  batched fetch per refresh; stocks and ETFs stay on `GOOGLEFINANCE`. If Coinbase doesn't answer, the last known
  price is used and labelled.
- Design fix found while doing it: the price sanity check compared a live price with the last known one however old
  it was — after months without trades, a real 50%+ move (NVDA has done it) would have frozen the position at its
  old price. The check now applies only when the last known price is 90 days old or newer.
- The test mock gains `UrlFetchApp` (responses per URL, failures). Tests: 84 (mutation-checked).

### v1.1.30 (Sept 26, 2026) — crypto pairs and tiny prices
- Every crypto pair (6+ letters ending in USD: ETHUSD, SHIBUSD…) is priced as `CURRENCY:<pair>`; before, only ETH and
  BTC were mapped, so SHIBUSD had no live price.
- The last known price went into the Holdings formula rounded to 6 decimals — a price like 0.0000061234 became 0.000006
  (+4% on the position). Now written with 10 significant digits, never in scientific notation. Found while loading a
  real portfolio; covered by a test that goes through the whole Holdings build (the old test called the price
  function directly and missed it).
- Prices under a cent show 8 decimals instead of US$0.00. Tests: 82.

### v1.1.29 (Sept 26, 2026) — investments: ledger, HAPI emails, holdings
- New file **`07_investments.gs`** and three sheets: **Investment Ledger** (every movement), **Holdings** (positions
  valued with `GOOGLEFINANCE`, other accounts, total in US$ and DOP-equivalent) and **Investment Accounts**.
- **HAPI emails** are read in every run, like the bank alerts: executed orders (ticker, quantity, average price,
  cost and the per-order fee — its label is blank in HAPI's template) and dividends (net amount, payment date). An
  order is only saved when its own numbers agree (quantity × average price = cost). "Deposit Completed" has no
  amount, so **deposits come from the bank side**: transfers whose beneficiary contains the account's keyword
  (HAPI: its DR collection account) become Deposit rows — the transfer keeps its own category, e.g. Exclude.
- **Snapshots** make positions exact without history: positions start from each account's latest Snapshot and add
  only later movements, so re-reading older emails never counts a trade twice. Funds and pensions tracked by
  balance use a **Valuation** row (units × unit price, or the amount).
- Prices: a live price more than 50% away from the last known one is treated as a wrong symbol and the last known
  price is used instead ("check symbol" in Price source) — a ticker Google maps to another security can't
  silently misprice a position.
- Menu **📈 Refresh Investments**; the run summary reports the step. Checked end to end against the broker's own
  portfolio screen: per-position P/L and percentages match. Tests: 81 (mutation-checked: order validation,
  snapshot day, de-duplication). The test mock's Gmail search now honours `from:`, as Gmail does.

### v1.1.28 (Sept 26, 2026) — formatting of the data sheets
- **Category colours** (one source: `color` in `DEFAULT_CATEGORIES`): each category shows as a coloured chip in
  Transactions, Bank Transfers, every Raw_ sheet, Custom Rules and Categories. "Exclude" is muted; your own
  Custom Rules categories take colours from a rotation. Every text/background pair is tested for WCAG AA contrast
  (4.5:1) — the test caught the first "Exclude" grey at 4.39:1.
- **Rows that need you** stand out: transfers still without a category (amber), rows whose merchant couldn't be
  read or reversals without their purchase (red). Negative amounts (reversals, refunds) are green; alternate rows
  are striped. All of it is conditional formatting, so it follows the data when rows are recategorized or added.
- **Bank Transfers shows each transfer's Category** (new column D) — the sheet for reviewing transfers didn't show
  which ones still had none. Existing sheets are migrated on the next run; the filter is recreated, since filter
  criteria are kept by column number and one on "Amount" would have landed on "Category".
- Navy, frozen headers on every data sheet; date and amount formats applied to whole columns.
- **Custom Rules**: a dropdown of every category in the Category column (typing a new name still creates one);
  the example row is muted. **Configuration**: keys highlighted, a note that settings are edited in the Setup Wizard.
- The Dashboard is unchanged. Tests: 74 (the mock now records styles, so a preview of each sheet can be rendered).

### v1.1.27 (Sept 25, 2026) — other income, credit cards in the Setup Wizard, wizard closes while saving
- **Other monthly income** (Setup Wizard): an amount in DOP or USD, added in full to net income with no
  deductions — in the Dashboard's income box (its own row), the KPI card, and both summary emails.
- **Credit-card table showed no data** (reported from the live Dashboard): since v1.1.24 the defaults were
  bank names with empty cells, so unless an older table had values, nothing showed. Cards are now set in the
  Setup Wizard — per bank, the card you hold (LAFISE Clásica Mastercard, BANESCO Super Cashback, BHD Mi País,
  or "Other card" with a name and rate), the statement-close day and the payment-due day. Rates and notes
  come from a catalogue of public product facts (`CARD_PRODUCTS`); your cards and days live in Configuration,
  never in the code. The same cards drive the cashback tips, which now name the card ("your BHD Mi País").
  An older Dashboard's typed rows are kept until cards are set in the wizard.
- **Setup Wizard no longer sits frozen while saving:** the window closes after 1.5 s (like Monitor by Date
  Range); the sheet shows progress toasts, rebuilds the Dashboard, and ends with a summary (net income, emails,
  cards) — or the error, which is now always shown even with the window closed. Saving runs under the run lock.
- Found by the new tests: the server rejected a bank marked "No credit card" as an unknown card (the form
  filtered those rows, so it hadn't surfaced yet). Tests: 69.

### v1.1.26 (Sept 25, 2026) — redesigned daily email, new monthly summary
- **Daily email redesign** (shared email kit, table layout + inline styles so Gmail renders it): hero number
  with a status chip, KPI tiles (month so far, month-end pace, daily average), "net income used" vs.
  "month elapsed" bars, last-7-days mini chart, yesterday's purchases, variable categories vs. their usual
  month, transfers to review, recommendation cards by severity, card tips, a data-health line (when the
  morning update ran, how many new transactions, emails it couldn't read — recorded by each monitor run),
  buttons to the Dashboard / Transactions / Custom Rules, and inbox preview text.
- **Day-to-day comparison:** bills and fixed costs (rent, gym, phone, subscriptions, electricity) are left out
  of "vs. your daily average" — a rent or power bill no longer makes a day look like a spike. The total still
  includes them. Categories are flagged "above usual" only from 5% over.
- **Monthly summary** (new file `06_monthlySummary.gs`), sent on the 1st about the previous calendar month:
  spent, left over and savings rate; vs. previous month and usual month; fixed vs. variable; a day-by-day
  heat calendar (day-to-day spending); categories with change vs. previous month; top merchants;
  subscriptions detected (with yearly cost); spend by bank and **cashback left on the table** (purchases paid
  with a card that doesn't reward them, when you have one that does); transfers; year to date;
  recommendations; data health. Enabled in the Setup Wizard; menu **🗓️ Send Monthly Summary Now**.
- Configuration gains `notifyMonthly`; a monthly trigger (`onMonthDay(1)`, same hour as the daily email).
- Both emails were checked rendered in Chromium at desktop and mobile widths. Tests: 62.

### v1.1.25 (Sept 25, 2026) — emoji in the daily summary email
- Every emoji in the summary email arrived as six "�" (subject, recommendation icons, footer), while
  characters like — → − were fine: `GmailApp.sendEmail()` breaks characters outside Unicode's Basic
  Multilingual Plane. The HTML body is now pure ASCII (non-ASCII characters as numeric entities, which
  every client decodes), and the subject and plain-text body carry no emoji. Tests: 55.

### v1.1.24 (Sept 25, 2026) — DR payroll deductions, daily summary email, auto-fit columns, no personal data in code
- **No personal values in the code.** The Setup Wizard no longer ships anyone's email or amounts: a first run
  suggests the email of the Google account opening it, and placeholders are neutral (`you@example.com`,
  `0.00`). Default Dashboard card rows come from the banks you select, with empty rates and dates (what you
  type is kept). Personal names were removed from code comments, the README and tests; tests now check this
  generically (no hard-coded emails besides bank senders, no numeric placeholders, no built-in dates).
- **Dominican payroll deductions (DOP salaries).** The wizard offers *automatic* (ARS/SFS 3.04% and AFP
  2.87% with their 2026 caps of RD$232,230 and RD$464,460; ISR from the DGII scale on salary net of those,
  annualized) with a live preview, or *manual* (ARS, AFP and ISR in RD$). USD keeps a flat tax rate.
  Parameters are per year (`DR_PAYROLL_PARAMS`, 2026 from TSS Res. 01-2025 and DGII DDG-AR1-2026-00001);
  Ley 30-26 changes the ISR scale from 2027 — until that table is added, 2027 uses 2026's and is flagged.
  Automatic values are recomputed on each Dashboard build and daily summary. The Dashboard shows
  "ISR — Impuesto Sobre la Renta (auto)" for DOP and "Income tax (x%)" otherwise, as an amount.
- **Daily summary email** (new file `05_dailySummary.gs`): previous day's spending and top purchases, vs. your
  daily average and month pace, transfers to review, rule-based recommendations, card/cashback tips (only for
  cards in your Dashboard card table), and a link to the spreadsheet. Configured in the wizard (on/off,
  recipient, 7–10 AM, sections); sent from your own Gmail by its own trigger. Menu: **📬 Send Daily Summary Now**.
- **Columns fit their data** after every recategorize (so every monitor run) and every Dashboard build: they
  widen up to 420 px, never shrink below the width you set, and hidden columns are left alone. Dashboard
  column B is sized to its longest category label.
- **Education removed** from the default categories (a Custom Rule with Category "Education" brings it back
  as its own Dashboard row).
- Configuration gains `deductionMode`, `ISR`, `notifyEnabled`, `notifyEmail`, `notifyHour`, `notifySections`;
  older Configurations keep working with defaults. Tests: 54.

### v1.1.23 (Sept 25, 2026) — reversals, bank-id dedup, category fixes, Card Payment → Exclude
- **BHD reversals (real .eml):** a purchase followed seconds later by the same row with Estado
  "Reversada" and no merchant was saved as a second RD$488 "Unknown Merchant" expense. Reversed rows are
  now saved as a **negative** amount that takes the original purchase's merchant and category (paired by
  bank + amount + the table's date/time, or by day against rows already saved), so the two net to zero.
  An unmatched reversal stays uncategorized and is reported in the run summary.
- **Duplicate notices (real case, BANESCO transfer sent twice with identical content):** each bank's own
  id — BANESCO "No. Referencia", BHD "Número de confirmación", LAFISE reference — is stored in a new hidden
  **TxRef** column (N); a second email with the same id is a duplicate, in the same run or later ones.
- **Categories:** spaces around `*` are ignored ("UBER * EATS" → Dining); ALISS / Metro Plaza → Dining
  ("METRO" alone is still Transportation); POLA → Groceries; FARMA, FARM (whole word), ANALISA,
  LABORATORIO, ESPEC MED → Health; UBERBV / UBER BV → Transportation; GOOGLE → Streaming & Subscriptions.
- **Card Payment rows get Category "Exclude"** (parse and recategorize); Categories always lists Exclude.
- **Statement close:** BANESCO and BHD on day 3 (filled in only where it was still "—").
- POPULAR payroll deposit notices are skipped as non-transactional (they were "Could not parse").
- Tests: 43 (reversal thread, duplicate notice, payroll notice, new category cases).

### v1.1.22 (Sept 25, 2026) — "Which card for what": the three cashback programs side by side
- The LAFISE-only reference table is replaced by a matrix of 17 kinds of spending × the three programs
  (LAFISE 10/10, BANESCO SuperCashBack, BHD Visa Mi País) with MCC, each program's rate, minimum and cap,
  and the best card per the terms — including the conditional cases (restaurants, fast food, barbershops:
  LAFISE only once its per-cycle minimum is reached). The recommended card's cell is tinted.
- Card notes rewritten from each program's terms. A note is replaced only while it's still one of the
  old built-in defaults (now also on the named-range path); anything you typed is kept.
- Program rules summarized under the matrix (LAFISE all-or-nothing per category and RD$7,000 total cap;
  BANESCO no minimum, monthly caps, credited at the cut; BHD figures come from the product page only;
  BHD debit purchases earn nothing; all programs pay by MCC, which emails don't include).
- Sources: LAFISE 10/10 terms, BANESCO SuperCashBack reglamento (table 1), BHD Visa Mi País product page.

### v1.1.21 (Sept 25, 2026) — Dashboard redesign + LAFISE 10/10 reference
- **New layout:** title band, month picker by name with a **Current month** option (the Dashboard now
  follows today by itself), KPI cards (net income · spent this month with change vs. previous month ·
  remaining · % of income with a progress bar · transfers to review), "Where the money went" with
  in-cell bars, share and monthly average, income & deductions, fixed vs. variable, spend by bank,
  a month-by-month table with a column chart, and the year as a heat map with the selected month
  highlighted. Title and controls stay frozen on screen.
- **Actual spending, not a projection:** the old "Total Expenses Approx." was fixed-this-month +
  AVERAGE variable. Every month figure is now what was really spent in that month.
- **Inputs in named ranges** (`DASH_MONTH`, `DASH_YEAR`, `RATE_USD`, `RATE_EUR`, `RATE_COP`,
  `RATE_UPDATED`, `DASH_CARDS`), so future layout changes can move cells without losing what you typed.
  The first build carries over the v1.1.19/20 year, rates, rate date and cards; the month starts on
  "Current month" (the old D4 had been a hard-coded 9). `onEdit` finds the rate cells by name.
- **Credit cards:** statement close and payment due columns; the LAFISE note is corrected per the
  10/10 terms — only if it was still the old "Restaurants, Gas, Groceries" default.
- **LAFISE "10/10" reference table:** the 10 categories with cashback, minimum per cycle, maximum back,
  MCC and the closest tracker category, the RD$7,000 monthly cap, and the key rules (all-or-nothing per
  category, credited on the next statement, exclusions). Reference only — nothing is computed from it yet.
- Rebuilds remove old charts, conditional-format rules, validations and merges first, so nothing stacks.
- Tests (35): the strict mock now rejects overlapping merges and values written under a merge, and
  every Dashboard formula is linted (balanced syntax, real Sheets functions only, existing named ranges).

### v1.1.20 (Sept 25, 2026) — DiDi rides → Transportation
- Real POPULAR rows in COP ("DiDi CO Ride", "DL*DIDI RIDES", "DLO*Didi") were landing in the Dining
  fallback — no keyword matched DiDi. Added `DIDI` to Transportation (whole-word match, so the `*`
  variants match too). "DIDI FOOD" still goes to Dining via `FOOD`. Existing rows are fixed by
  "🔁 Recategorize" (also runs automatically at the end of every monitor run).

### v1.1.19 (Sept 25, 2026) — full review: 7 critical fixes, 13 minor fixes, 7 improvements, test suite
**Critical**
- **C1 — last day of every month was never imported.** Gmail's `before:` excludes its date, so the
  daily run skipped today, the run on the 1st searched an empty window, and date-range runs dropped
  their own end date. Now exact epoch bounds (`buildRangeBounds()`), end date included, and the daily
  window starts on the 1st of *yesterday's* month (`computeDailyWindow()`).
- **C2 — concurrent runs duplicated rows and corrupted derived sheets.** New `withRunLock()`
  (LockService) around every monitor/recategorize entry point.
- **C3 — 'ACH' inside "CACHAREPA" typed a real purchase as Transfer**, at parse time and again on
  every recategorize (which passed the merchant as if it were the email body). Whole-word matching for
  short keywords; confirmed consumo subjects pin Type = Transaction; recategorize re-derives Type from
  the subject only and otherwise keeps the saved Type.
- **C4 — a blank Custom Rules keyword matched everything; a numeric one (an account's last 4 digits) crashed every parse.**
  Rules are sanitized; incomplete rows are skipped.
- **C5 — recategorize permanently overwrote merchants that "looked garbled".** Removed; garbled-text
  detection only happens at extraction time now.
- **C6 — `SCRIPT_VERSION` was stuck at 1.1.12.** Now 1.1.19.
- **C7 — rebuilding the Dashboard reset the exchange rates and forced month 9.** D4, G4, G5/I5/K5,
  M5 and the Credit Cards box are preserved; month defaults to the current one.

**Found while implementing (verified against v1.1.18):** a *declined* BANESCO charge was saved as
spending anyway, plus a second fake row with the "Dispones de RD$ …" balance — the extractor dropped
the declined row, so the generic fallback ran. Extractors now flag declined rows, a fully declined
email is skipped without fallback, and balance/limit amounts are never treated as charges.

**Minor**
- M1 whole-email "declined" filter only fires when no row was approved (multi-row BHD tables keep their
  approved rows) · M2 removed generic `RENT`/`RENTA`/`LUZ`, whole-word short keywords · M3 IsCredit
  means money in, scoped to the item · M4 unparseable threads stay unread, "Procesado" label created
  once and applied in batches · M5 paginated search (2,000-thread cap, reported) · M6 messages outside
  the range are skipped · M7 Raw_<BANK> Notes survive rebuilds · M8 Year selector + custom-only
  categories in the grid · M9 month headers at midnight (DATE formulas) · M10 date-range dialog
  validates start ≤ end, closes after 1.5 s, errors are always shown · M11 Setup Wizard pre-fills and
  validates; clear error for a broken banksToTrack; View Config shows currency and version · M12 only
  this system's trigger is deleted/recreated · M13 dead code removed (`getTransactions`, summaries,
  pivot, CSV export, stats, `cleanOldTransactions`, `getUnreadTransactionCount`, rolling-window
  search, `amountPattern`, `getMergedCategoryRules`).

**Improvements**
- E1 batch save: one read + one `setValues()` per run instead of a full-sheet read per transaction ·
  E2 batch recategorize; parse and recategorize categorize on the same text (merchant) · E3 named
  ranges for Configuration, block `setFormulas()`, Google Finance reference row, auto-stamped rate date ·
  E4 extractors declared per bank in `BANK_PATTERNS` · E5 one shared keyword engine · E6 test suite
  (34 tests, real anonymized fixtures, strict mock) · E7 run summary with every counter.

**After deploying:** delete the stale rows (HOLA PLAZA LAS AMERICAS 2026-02-16, the two BHD
"Unknown Merchant" rows, the BHD transfer 2026-09-03) and re-run their dates; then run a date range
over 2026 to pick up the missing month-end days (dedup makes this safe).

### v1.1.18 (Sept 25, 2026) — real BANESCO merchant was getting nuked by its own name; Date Range dialog now closes on Run; vet clinic across all 3 banks
- **"LA CASITA DE" (the vet clinic) wasn't categorizing for POPULAR.** The existing keyword was `'LA CASITA
  DE BOB'`, which matched LAFISE/BHD's full merchant text ("LA CASITA DE BOB-EP SANTO DOMINGO DOM") but not
  POPULAR's, which truncates the merchant name to just "LA CASITA DE" (no "BOB-EP" suffix) — so POPULAR rows
  fell through to the Dining fallback instead. Narrowed the keyword to `'LA CASITA DE'`, a substring of the
  old one, so it now matches all three banks' variants with a single keyword.
- **Real bug found, from a real .eml**: `looksGarbled()`'s `'HOLA '` substring check — added to catch a broken
  fragment ("Hola <name>, Acabas de realiza...") from several versions back — was a false-positive magnet. A
  real BANESCO merchant, **"HOLA PLAZA LAS AMERICAS"** (a real business inside Plaza Las Américas mall),
  extracted correctly by `extractBANESCOConsumoTransactions()`, then got nuked into
  `"(unparsed — see Email Subject)"` by this same check during the very next auto-recategorize pass — which
  runs at the **end of every monitor run**, so a fresh transaction there gets corrupted immediately after
  being saved correctly, not just once. Confirmed the original fragment this rule targeted is still caught
  without it (starts lowercase AND has a bracket — either alone is sufficient). Removed the `'HOLA '` check.
- **Two real "Unknown Merchant" BHD rows, confirmed from real .eml — already fixed by prior versions, not a
  new bug.** Both (`CACHAREPA CHURCHILL` $642, `PedidosYa*Som Cafe` $488) extract correctly against the
  *current* code — the rows are stale, saved by a script version predating the v1.1.11 fix, and never
  reprocessed since. **Fixing a stale row**: delete it from the sheet first, then re-run "📅 Monitor by Date
  Range" for that specific date — re-running without deleting won't help, since `isDuplicate()` keys off the
  email's `messageId` and will just skip it as an existing duplicate rather than re-parsing it. The BHD
  Transfer row confirmed working in v1.1.17 (RD$91.37, "<ACCOUNT HOLDER NAME>") is the same situation — same fix.
- **"📅 Monitor by Date Range" dialog now closes immediately on Run**, per request, instead of sitting open
  for the whole batch. `runGmailMonitorForDateRange()` already reports progress independently via toasts
  ("Searching Gmail...", "Parsing N email(s)...", "Recategorizing...", "Done.") and a final summary alert —
  both are native Sheets UI, not tied to this dialog — so there was nothing the open dialog was adding.

### v1.1.17 (Sept 24, 2026) — LAFISE card payments were double-counting as expenses
- **Real bug found**: the confirmed real LAFISE subject "¡Realizaste un pago a tu tarjeta LAFISE!"
  (active/informal — "you made a payment") never matched the old guessed body-keyword 'PAGO
  REALIZADO A SU TARJETA' (passive/formal — "was made to your card"). These rows got
  Type=Transaction with Category defaulting to Dining (the fallback for an unmatched merchant
  "LAFISE"), meaning paying off the card bill was counted as a brand-new expense on top of the
  original purchases that made up that balance — genuine double-counting. Added the confirmed real
  subject to `TYPE_SUBJECT_KEYWORDS` under Card Payment; these rows now correctly get
  Type=Card Payment (already excluded from the Dashboard, and from Raw_<BANK>/Bank Transfers, by
  existing logic — the only gap was detection).
- **Real bug found**: a live "UBER EATS-W*UBER EATS- SANTO DOMINGO DOM" transaction categorized as
  Transportation instead of Dining. Neither `UBER*EATS` nor `UBEREATS` matched that exact spacing
  (space, no asterisk, between UBER and EATS), so it fell through Dining entirely and landed on
  Transportation's bare `UBER` keyword instead. Added bare `UBER EATS` (space-separated) to Dining.

### v1.1.16 (Sept 24, 2026) — BHD transfers: asterisk-tolerant amount, own-account fallback identifier
- Real detail confirmed from a log: `"Monto: *RD$ 2,950.00"` — an asterisk directly before the
  currency (Markdown-style bold from an HTML→text conversion) that the amount regex didn't account
  for at all. Fixed.
- Rewrote the extractor's structure: finds every `Monto:` occurrence independently, then looks
  **forward** (bounded to before the next `Monto:`) for that transaction's own `Beneficiario:`. If
  none is found there — the working theory, inferred from garbled fragments seen in logs, is that
  BHD's template has no `Beneficiario:` field at all for an **internal transfer between the user's
  own accounts** (no external beneficiary to name) — it looks **backward** instead (bounded to
  after the previous `Monto:`) for that same transaction's own `Producto destino:` account, which
  structurally comes *before* `Monto:`, not after, and uses its last 4 digits as a traceable
  identifier: `"BHD Transfer (to account ...7777)"`. Only falls back to the plain placeholder if
  neither is found.
- Verified against the one confirmed real single-transaction sample (still extracts correctly) and
  a constructed two-transaction bundle (one internal, one to a named beneficiary) — each
  transaction now correctly picks up *its own* destination account, not a neighboring
  transaction's (an earlier version of this idea got this backward and would have grabbed the
  wrong account). **Still not verified against a real bundled multi-transaction email** — the
  field order and the internal-transfer theory are both inferred from log fragments, not confirmed
  from a raw sample. This is a real, structurally-reasoned improvement over the plain placeholder,
  but a genuine `.eml` of a bundled BHD transfer would let it be verified properly instead of
  inferred.

### v1.1.15 (Sept 24, 2026) — the real BHD garble root cause, plus two keyword fixes
- **Real bug found — the garble guard's own rejection was causing the garbled text, not
  preventing it.** Traced from a live log where the guard's target text (`": *DO60BCBH..."`)
  showed up anyway despite the guard demonstrably matching it. Root cause: `extractBHDTransferTransactions()`
  used `continue` to reject a garbled match, which (if it was the only match in the email) left
  `results` EMPTY — and `parseEmailMessage()` treats an empty result as "this extractor found
  nothing at all" and falls back to the GENERIC `extractAllAmounts()`, which has no garble
  protection of its own and re-extracts equally-broken text from scratch. The guard's rejection was
  triggering a *worse*, unprotected fallback path instead of preventing bad data. Fixed: a garbled
  match now keeps the transaction (the amount/date/currency were never the problem) with the
  placeholder text directly, instead of being discarded — so `results` is never empty just because
  of this, and the fallback never fires for this reason anymore.
- **Vehicle Gas keyword fix**: `TOTAL <branch>` (no "ENERGIES" suffix — "TOTAL MIRAMAR", "TOTAL LA
  VECINA") and `NEXT LINCOLN` (a real gas-station brand, confirmed as "NEXT LINCOLN GASOPOLIS" from
  LAFISE and bare "NEXT LINCOLN" from POPULAR) now categorize as Vehicle Gas. Bare `TOTAL` was
  deliberately left out before because "BONJOUR TOTAL ARENOSO" (→ Dining) also contains "TOTAL" —
  solved by reordering Dining/Delivery + Entertainment + Other to be checked *before* Vehicle Gas
  (previously the reverse), so "BONJOUR" intercepts that specific case first. Re-tested every
  previously-confirmed category case alongside the new ones — no regressions.
- **Amazon keyword fix**: bare `AMAZON` used to sit under Streaming & Subscriptions, catching every
  Amazon purchase (retail orders, Marketplace) as if it were the Prime subscription. Narrowed
  Streaming's keyword to `AMAZON PRIME` only; general Amazon purchases now fall under Dining/
  Delivery + Entertainment + Other's bare `AMAZON` instead. Streaming is still checked before
  Dining, so `AMAZON PRIME` specifically still gets intercepted correctly before Dining's broader
  keyword would otherwise also match it.

### v1.1.14 (Sept 23, 2026) — Bank Transfers/Raw_<BANK> could drift out of sync with Transactions
- **Real architectural bug, confirmed from a screenshot**: a row with Email Subject "BHD
  Notificación de Transacciones" (a Consumo email, not a Transfer) was sitting in the Bank
  Transfers sheet with merchant "Unknown Merchant". Cause: recategorize corrected Type/Category/
  Currency by patching Transactions, every `Raw_<BANK>` sheet, and Bank Transfers **independently**
  — so a Type correction made on the Transactions row never relocated the row it left behind in a
  derived sheet (or added it to the one it now belonged in). The three sheets could silently
  diverge from each other.
- **Fix**: Transactions is now cleaned as the single source of truth, and `Raw_<BANK>` + Bank
  Transfers are entirely **rebuilt** from it afterward (`rebuildDerivedSheets()`) — cleared and
  repopulated from Transactions' current Type/Bank/Category/Currency values every time recategorize
  runs (which is now after every monitor run, manual or scheduled). Which sheet a row lives in can
  no longer drift out of sync with its own values, because those derived sheets no longer hold
  independently-patched copies at all — they're always a fresh reflection of Transactions.
  `saveTransaction()` still writes an initial best-guess placement at save time; this rebuild is
  the authoritative reconciliation pass that runs right after.

### v1.1.13 (Sept 23, 2026) — real duplicate-detection bug, DOP income toggle, Transfers now counted everywhere
- **Real data-loss bug, confirmed: two different real transactions could look like duplicates.**
  `isDuplicate()` only compared at DAY granularity — same bank, same day, same exact amount (e.g.
  two separate UBER*EATS orders totaling the same figure) were indistinguishable, and the second
  one got silently discarded. Fixed by keying primarily on the Gmail message's own unique ID
  instead (new hidden `MessageId` column, suffixed per bundled sub-transaction so one email that
  yields several rows — the BHD table case — can't collide with itself either). Falls back to the
  old date+bank+amount heuristic only for legacy rows saved before this column existed. **Legacy
  rows from before this version aren't retroactively fixed** — a same-day-same-amount collision
  that already happened in the past isn't recovered by this change, only prevented going forward.
- **New Setup Wizard currency toggle**: Monthly Income/ARS/AFP can now be entered in DOP instead
  of USD. Stored as `Configuration!B9` (`incomeCurrency`), appended *after* the existing rows
  (not inserted among them) specifically to avoid reintroducing the v1.1.6 wrong-cell-reference
  bug. Dashboard labels are now formulas that read the actual currency instead of a hardcoded
  "(USD)", and "Net Income (DOP equivalent)" only multiplies by the USD rate when the income was
  actually entered in USD.
- **"Are Transfers Not Yet Categorized included in Total Spend / Total Logged Expenses?" — direct
  answer: they weren't, now they are.** It only existed as a Selected-Month-only figure in the
  Income & Taxes box, invisible to the main Category × Month grid and the bottom summary table.
  Added as its own row in the grid (computed for all 12 months, not just the selected one), so it
  now flows into the grid's TOTAL row and from there into "Total Logged Expenses per Month" too.
  Box 2's figure now just reads the selected month from this same grid row instead of duplicating
  the calculation.
- **BHD "Producto destino" still showing in an old log**: re-verified the garble-guard against
  that exact text again — it still correctly flags it as garbled. Given auto-recategorize (v1.1.12)
  now runs after every monitor run, this specific failure mode should self-correct within one
  cycle even in the case where extraction-time somehow still let something through — worth
  checking the `SCRIPT_VERSION` line at the top of a *fresh* run's log (also new in v1.1.12) to
  confirm which code actually produced a given log before treating it as a live discrepancy.
- **Robustness**: `runGmailMonitorCore()`'s parse/save steps are now wrapped in `try/finally`, so
  sort/recategorize/sheet-ordering still run even if something throws a catchable error partway
  through. This does **not** help against a hard execution-time-limit kill — Apps Script
  terminates the whole process in that case, and no code (finally block included) can run after
  that. The only real defense against that remains keeping each run's scope small, which is why
  v1.1.12 narrowed the daily trigger to the current month and "📅 Monitor by Date Range" exists
  for backlogs.

### v1.1.12 (Sept 23, 2026) — the 6:00 AM trigger has been crashing since day one
- **Real bug, confirmed from a real Executions error: the daily trigger never actually worked.**
  `Exception: Cannot call SpreadsheetApp.getUi() from this context.` — a time-triggered execution
  has no UI session at all (no one is looking at the sheet), so `getUi()` throws immediately. Worse,
  the original error handler tried to *report* that failure via another `getUi().alert()` call
  inside the `catch` block, which threw too, uncaught — that second crash is what actually showed
  up in Executions. The real work (search/parse/save) likely completed fine before hitting the
  first alert; only the pointless-with-no-one-watching notification crashed. New `safeAlert()` /
  `safeToast()` wrappers degrade to `Logger.log()` instead of throwing when there's no UI, used
  everywhere the monitor pipeline can be reached from a trigger. Menu-only functions (Setup Wizard,
  Reset System, etc.) still use `getUi()` directly — they're never triggered, always menu-clicked.
- **`runGmailMonitor()` (and the trigger that calls it) now scoped to the current calendar month**,
  not a rolling 60-day window — per request, a function meant to run daily doesn't need 60 days of
  lookback every time, and a narrower window runs faster and further reduces execution-time risk.
  For an actual backlog, "📅 Monitor by Date Range" is still the right tool — that's what it's for.
- **"🔁 Recategorize" now runs automatically at the end of every monitor run** (manual and
  scheduled), per request — Type/Category/Currency corrections apply immediately without a
  separate manual step. The result alert now shows how many cells it touched.
- **`SCRIPT_VERSION` bumped and actually used** — was stuck at `"1.0.0"` since the very first
  version. Now logged at the start of every monitor/recategorize run (View > Logs), so it's
  possible to tell at a glance whether a specific run used the latest deployed code, instead of
  guessing after the fact from symptoms alone (this has come up more than once).
- **LAFISE transfer stopgap improved**: now tries a handful of common Spanish reference-number
  labels (Referencia / No. Referencia / Número de confirmación) and includes whatever it finds —
  "LAFISE Transfer (ref: XXXXX)" instead of the fully generic placeholder — so a row is at least
  traceable back to the real transfer even without a confirmed beneficiary field. Falls back to
  the plain placeholder if none of those labels match.
- **BHD "Producto destino" still showing despite the garble-guard**: re-verified the guard logic
  directly against the exact log text (`": *DO60BCBH0000000000XXXXXXX0011* Producto destino:"`) —
  it matches and should be discarded by the currently-shipped code. The most likely explanation is
  the same one as several times before: the version that produced that specific log predates this
  fix being deployed. Check the new version-logged line at the top of a fresh run's log to confirm,
  then re-run "🔁 Recategorize" to clean up the specific already-saved bad row (it now cleans
  garbled Merchant/Description text too, see v1.1.10).
- **New Dashboard row: "Transfers Not Yet Categorized"** — sum of `Type = Transfer` rows with a
  blank Category (multi-currency, same conversion as the main grid), for the selected month.
  Deliberately excludes any Transfer that already has a real category (e.g. the landlord/Rent case —
  already counted in the main grid's Rent row, so including it here too would double-count) and
  now also feeds into Remaining Balance Approx., which previously ignored uncategorized transfer
  spending entirely.
- **New reserved Custom Rules category: `"Exclude"`** — per request, add a Custom Rules row with
  your own name as the Keyword and `Exclude` as the Category to leave a matching Transfer (a
  self-transfer between your own accounts) out of every Dashboard total, including the new row
  above. No new mechanism needed — it reuses `findCustomRuleOverride()` exactly as-is; `"Exclude"`
  simply isn't one of the 11 real category names, so it never matches a grid row, and it's
  non-blank, so it's automatically excluded from "Transfers Not Yet Categorized" too. A
  documentation row demonstrating this is now added when Custom Rules is first created.
- **Executions stuck showing "Running" forever, after a run keeps going past 6 minutes — this is
  a known Apps Script display quirk, not a bug here.** The platform force-terminates an execution
  that exceeds the time limit, but the Executions transcript UI doesn't always update its status
  cleanly afterward, so it can show "Running" indefinitely even though the run is long dead. This
  is exactly why narrower runs (current-month-only for the daily trigger, "Monitor by Date Range"
  in smaller chunks for backlogs) matter — it's not just about speed, it's avoiding this ambiguous
  failure mode entirely.

### v1.1.11 (Sept 23, 2026) — BHD "Unknown Merchant", finally fixed from a real failing log
- **Root cause, confirmed from a real "Amount not found" log entry**: the BHD consumo regex
  required a literal newline (`\n`) between every field (Fecha/Moneda/Monto/Comercio/Estado/Tipo).
  The failing email — `"08/04/2026 10:20 am US $7.85 LIBERTARIO COFFEE ROASTER Aprobada Compra"` —
  has its fields separated by spaces instead, so the strict-newline pattern never matched at all,
  and the whole transaction silently fell through to the generic fallback ("Unknown Merchant").
  This is also the first confirmed real sample with currency **"US"** rather than "RD" — a foreign
  (USD) purchase on the BHD card.
- **Fix**: every field separator switched from `\n` to `\s+` (matches a newline OR a space), so
  the same regex now handles both layouts. Since `\s+` alone is ambiguous with the spaces *inside*
  a multi-word merchant name (would have stopped the non-greedy merchant capture too early, e.g.
  misreading "LIBERTARIO" as the merchant and "COFFEE"/"ROASTER" as Status/Type), the boundary
  right after the merchant is now anchored to the known status words
  (`Aprobada`/`Rechazada`/`Declinada`) instead of a generic `\w+`. Re-verified against both
  previously-working real samples plus this new one — all three extract correctly with the new
  pattern, no regression.

### v1.1.10 (Sept 23, 2026) — LAFISE transfers never had a real extractor, plus a garbled-data cleanup pass
- **Real bug found: LAFISE transfers were never dispatched to their own extractor at all.**
  `extractTransactionItems()` always called `extractLAFISETransactions()` (the CONSUMO one, which
  requires the "Comercio/Ciudad/País:" label) regardless of Type — a real LAFISE transfer doesn't
  have that label, so it always returned `[]` and silently fell through to the generic
  backward-looking fallback. That's exactly what produced garbled merchants in a live run ("cia a
  banco local] Hola <name>, Acabas de realiza...", "cia cuentas LAFISE] Hola <name>, Acabas de
  realiz...") — mid-sentence fragments, not real data. New `extractLAFISETransferTransactions()`
  is a deliberate **stopgap**: no real LAFISE transfer `.eml` has been seen yet, so it extracts
  only the first amount in the body and labels the merchant generically ("LAFISE Transfer (details
  unconfirmed)") rather than guessing at a beneficiary field whose label isn't confirmed to exist.
  A real sample would let this become a proper extractor like BANESCO/BHD/POPULAR's.
- **New shared `looksGarbled()` detector**, used to both reject a bad capture live and (new) clean
  up already-saved rows. Real bank/beneficiary text is always UPPERCASE in every sample seen so
  far, so a capture starting lowercase is itself treated as a strong garble signal, on top of the
  specific fragment patterns already known (brackets, "Producto", "*DO" + digits, "Hola ",
  "Acabas de"). BHD's transfer extractor now uses this shared check instead of its narrower inline
  one.
- **"🔁 Recategorize Saved Transactions" now also cleans up garbled Merchant/Description text**
  (Transactions, every `Raw_<BANK>` sheet, and Bank Transfers) — replaces an already-saved garbled
  capture with a clear `"(unparsed — see Email Subject)"` placeholder instead of leaving confusing
  fragments in the sheet. Doesn't touch Amount/Date/Bank/Type/Category on that row.
- **Dashboard multi-currency formula reconfirmed correct** — a live formula-bar screenshot showed
  all four `SUMIFS` terms (DOP + USD×rate + EUR×rate + COP×rate) present and correctly referencing
  the exchange-rate cells, matching what shipped in v1.1.8. If a specific EUR/COP transaction still
  looks missing, the likely cause is either it hasn't been picked up by a monitor run yet, or its
  Currency cell holds a stale invalid value from before v1.1.6 — recategorize should now fix the
  latter (see above).
- **How to share a "Amount not found" log for a BHD "Unknown Merchant" row**: open
  [script.google.com](https://script.google.com), open this project, click the clock/history icon
  (**View executions**) in the left sidebar, find the execution around the time that row was
  saved (or re-run "📅 Monitor by Date Range" for that specific date to regenerate it fresh), open
  it, and copy the log lines — specifically the one starting `Amount not found | BHD | ...`, which
  includes a body snippet. Paste that text directly into the chat.

### v1.1.9 (Sept 23, 2026) — POPULAR COP extraction, credit-limit notices, Dashboard now includes categorized Transfers
- **Real bug found: POPULAR's own extractor never accepted COP as a currency prefix.**
  `detectCurrencyFromMatch()` was fixed to *recognize* COP a few versions back, but the actual
  *extraction* regex in `extractPOPULARTransactions()` (and, it turned out, every other bank's
  extractor) still only matched `RD|DOP|USD|US$` — a real COP sample ("COP$33,000.00") never
  matched at all, so the transaction was silently dropped entirely, not just mis-tagged. This is
  what looked like "transactions within a POPULAR thread not being returned": whichever message in
  the thread happened to be COP-denominated failed outright while DOP/USD ones in the same thread
  succeeded. Added EUR/COP to every extractor's currency prefix (LAFISE, BANESCO ×2, BHD ×2,
  POPULAR, the generic fallback), not just POPULAR's.
- **New: credit-limit-increase notifications filtered out.** A real POPULAR "Actualización de
  Límite" email — mentioning the new/old limit as a dollar figure — was getting parsed as if it
  were a purchase (this explains an earlier odd row: 50,000/70,000 DOP under POPULAR with no real
  merchant). Added limit-notice phrases to `NON_TRANSACTIONAL_KEYWORDS`.
- **Dashboard now includes categorized Transfers, not just card Transactions**, per request — a
  Transfer that picked up a real category via a Custom Rule (the landlord/Rent case) should count
  toward that category's total. Changed the grid's Type criterion from an exact match on
  `"Transaction"` to excluding `"Card Payment"` and `"Cashback"` instead. This is safe by
  construction: an uncategorized Transfer (the normal case — internal money movement, Regla 3)
  still has an empty Category and never matches any category row regardless of Type, so this only
  pulls in Transfers that already have a real category assigned.

### v1.1.8 (Sept 23, 2026) — the Dashboard goes multi-currency
- **Same root cause behind two separate complaints: a DOP-only Dashboard next to a USD-only
  income.** Confirmed from a live screenshot — Total Expenses Approx. % showed **2453.6%** and
  Remaining Balance showed **($80,021.44)**, because Monthly Income ($3,400, entered in USD via
  Setup Wizard) was being compared directly against DOP-denominated expenses (~RD$71,050) with no
  conversion. The same DOP-only filter was also why **Streaming & Subscriptions showed "-" every
  month despite real transactions existing** — Spotify, Amazon, and OpenAI are typically billed in
  USD even for a DR cardholder, so a DOP-only `SUMIFS` was correctly, but silently, excluding them.
  Not a date-validation bug — the dates were fine; the currency filter was the actual gap.
- **Fix: the whole Dashboard is now DOP-equivalent, not DOP-only.** New editable exchange-rate
  cells (row 5: USD→DOP, EUR→DOP, COP→DOP — seeded from a live check, ~RD$59.50/USD as of Sept 23,
  2026 via Wise/Xe; EUR/COP are rougher placeholders). Every grid cell now sums all 4 currencies
  (DOP + USD×rate + EUR×rate + COP×rate) instead of filtering to DOP only. Income & Taxes gained a
  new "Net Income (DOP equivalent)" row (USD net income × the USD rate), and that DOP figure — not
  the raw USD one — is what the Remaining Balance / Total Expenses % actually compare against now.
  **These rates aren't fetched automatically and move over time — revisit and update them
  periodically, not just once.**
- Electricity's "wrong amount" turned out to be the same story in reverse: the DOP figure shown
  was probably correct for DOP-only transactions, just missing anything on that category billed in
  another currency, which the multi-currency fix above now includes.

### v1.1.7 (Sept 23, 2026) — the real reason every Dashboard cell read "-"
- **Dashboard grid was comparing icon-prefixed labels against plain category names — never
  matched, for any category, in any month.** Confirmed straight from the formula bar: `$A18` held
  `"💪 Gym + Calisthenics"` (via `getCategoryWithIcon()`), but `Transactions!$F:$F` stores the
  PLAIN name only (`categorizeTransaction()` never adds an icon) — so every `SUMIFS` compared
  `"💪 Gym + Calisthenics"` against `"Gym + Calisthenics"` and got zero, every time. This is what
  the last few "Dashboard not updating" reports were actually hitting, on top of the frozen-column
  crash and the wrong Configuration cell references already fixed. The grid's row labels are now
  the plain category name, matching what's actually stored. (The small Fixed/Variable reference
  table further down the sheet still shows the icon — that one's matched by row *position*, not by
  comparing text, so the icon there was never a functional bug, just cosmetic.)
- **New managed "Categories" sheet** — a reference sheet (Icon / Category / Type / Keywords),
  auto-rebuilt from `DEFAULT_CATEGORIES` every time the Dashboard rebuilds, so it can't go stale
  the way a manually-copied version (e.g. one carried over from the Excel workbook) does when the
  categorizer changes in code. Added at the end of the sheet order, after Configuration.
- Confirmed: BHD's consumption subject is exactly `"BHD Notificación de Transacciones"`, already
  what `BANK_PATTERNS`/comments have on file — no gap there. The still-open BHD extraction issues
  (occasional "Unknown Merchant", transfer-format garbling) are unrelated to the subject line
  itself; still need a real raw sample of the specific failing email to fix precisely.

### v1.1.6 (Sept 23, 2026) — Dashboard crash, wrong cell references, currency over-correction
- **Dashboard crash: "Sorry, you can't freeze columns which contain only part of a merged cell."**
  Real bug in the v1.1.5 Dashboard rebuild — several section headers/labels are merged across
  columns (e.g. "Income & Taxes" spans A6:C6), and `setFrozenColumns(1)` tries to freeze only
  column A, splitting those merges down the middle, which Sheets refuses. Removed the column
  freeze entirely (frozen rows, via `setFrozenRows`, still work and matter more here) rather than
  redesign every merge to avoid column A.
- **Dashboard showing "weird values" — a real off-by-one in the Configuration cell references.**
  The Income & Taxes box's formulas pointed at `'Configuration'!B5:B8`, but Configuration's actual
  layout (row1=header, row2=email, row3=monthlyIncome, row4=ARS, row5=AFP, row6=taxRate) puts
  those values at `B3:B6` — two rows off. Fixed. Because the crash above meant the function never
  even finished a full run before, this bug hadn't been visible yet either.
- **Currency detection over-corrected — real bug from the v1.1.5 broadening.** Widening currency
  detection to "any 2-3 letter code" (to catch a real COP transaction) was too permissive: a live
  run showed it capturing garbage — "FKR", "WEC", "QAH", "JDH", "UCO", "BGJ" — random uppercase
  fragments from reference numbers and authorization codes elsewhere in the email that happened to
  precede a digit. Reverted to an explicit fixed list per request: DOP, USD, EUR, COP only (plus
  RD→DOP, US→USD). `recategorizeAllTransactions()` now also resets any already-saved Currency
  value outside that set back to DOP, to clean up rows saved during the brief window the bad
  version was live.
- **`getUserCustomRules()` email matching now trims whitespace and ignores case** — a mismatched
  email between the Custom Rules sheet and Configuration would otherwise silently return zero
  rules, which is one way the landlord/Rent override could fail even with the right keyword. If the rent transfer
  is still uncategorized after this: confirm the Custom Rules row has `UserEmail` exactly matching
  your Configuration email, `Category` = `Rent`, and `Keyword` = the landlord's first name (not the accented full
  name — see the v1.1.5 note on why), then run "🔁 Recategorize Saved Transactions" again.
- **IsCashback column hidden** too now (same treatment as Timestamp) — "no necesito mostrar si es
  cashback o no." Still written on every save, just not shown by default.
- **Setup Wizard now lands on Dashboard if one already exists** (re-running setup on an existing
  system), otherwise Configuration (first-time setup — Dashboard has nothing to show yet).
- **BHD consumption extractor re-verified against a second real sample** ("SOLO PASTELITOS
  GUILBE") — matched correctly, so the earlier "Unknown Merchant" row was likely a one-off (a
  different email subtype, or a Gmail rendering quirk) rather than a pattern bug — no evidence yet
  to fix further without seeing that specific email's actual text.
- **BHD transfer garbling**: no new sample was provided this round (the attached .eml was the
  consumo type, not transfer) — the v1.1.5 sanity-check guard (discards an obviously-broken
  merchant capture rather than saving it) should already reduce bad rows once this version is
  deployed, but the underlying multi-transaction layout is still unconfirmed. A real BHD transfer
  email (ideally one with 2+ transactions the same day) would let this get fixed properly instead
  of just guarded against.
- **If category names in the Dashboard/sheets still show old ones (Internet, Mobile Data,
  Clothing, Other)**: this isn't a code bug on its own — `getCategories()` already returns the
  current 11-category list once `02_categorizer.gs` is deployed. Make sure **all 4 files** were
  replaced completely in the Apps Script editor (not just the ones that changed most recently),
  save, and reload the Google Sheets tab so `onOpen()` rebuilds the menu with current code — the
  same reload step mentioned for the earlier "function not found" issue applies to stale category
  names too.

### v1.1.5 (Sept 23, 2026) — Dashboard rebuild, timezone bug, custom-rule override, currency, and a dozen smaller fixes
- **Dashboard button "deleting everything" — root cause: there was nothing else to delete.**
  `buildOrRefreshDashboard()` only ever built the Category × Month grid; the Income & Taxes /
  Selected Month Summary / Credit Cards boxes were only ever built in the Excel companion, never
  in the live Apps Script version. Rebuilt to include all four boxes, with Income & Taxes wired
  as **live formulas against the Configuration sheet** (`='Configuration'!B5` etc.) so editing
  Configuration updates the Dashboard automatically.
- **Dashboard read Dec-25→Nov-26 instead of Jan-26→Dec-26 — a real timezone bug.** Month headers
  were built at midnight (`new Date(year,m,1)`); if the Apps Script project's time zone (Project
  Settings) differs from the spreadsheet's own time zone (File > Settings) — a very common
  mismatch — midnight in one can land on the previous calendar day in the other. Same root cause
  as the earlier "21:00:00" bug, just hitting month headers this time. Now builds at **noon**
  instead, which absorbs any reasonable mismatch. `formatDate()` (actual transaction dates) got
  the same fix. The permanent fix is aligning the two time zone settings to match; this is a
  defensive floor under that.
- **Custom Rules can now override a Transfer's "stays uncategorized" default.** New
  `findCustomRuleOverride()` (02_categorizer.gs) is checked FIRST, regardless of Type — this is
  what lets a landlord's name categorize a rent transfer. **Important:** if your beneficiary name
  has an accented character (ñ, é, etc.), check what actually landed in the sheet — email
  encoding can mangle it (a real example: a name with an Ñ was stored with the Ñ
  replaced by a space). Use the shorter, unaccented fragment that's actually stored (e.g. just
  the first name) as the Custom Rules keyword, not the fully-accented name.
- **Currency detection broadened beyond USD/DOP.** A real POPULAR sample showed a transaction in
  Colombian Pesos ("COP$120,000.00") that the old USD-vs-DOP-only check missed entirely,
  defaulting it to DOP and risking it silently inflating DOP totals. `detectCurrencyFromMatch()`
  now captures whichever 2-3 letter code actually precedes the amount (DOP, USD, COP, EUR, ...).
- **LAFISE transfers weren't found — a second real sender confirmed.** LAFISE sends consumption
  alerts from `notificaciones@bancolafise.com` but transfers ("<Name>, ¡Transferencia exitosa!")
  from a *different* address, `digital@notificaciones.lafise.com`. `fromDomain`/`searchQuery`
  broadened to match both.
- **`IsCredit` accent bug fixed** — checked for `'CREDITO'` (no accent), but real bank text says
  "Tarjeta de **Crédito**" (accented); `.toUpperCase()` doesn't strip accents, so this never
  matched and IsCredit was always NO. Checks both forms now. `IsCashback` stays NO for now — no
  real "you received cashback" sample exists yet to build real detection from.
- **Sheet order swapped**: Raw_BDI now before Raw_POPULAR, per request.
- **Tab colors added** — every `Raw_<BANK>` sheet shares one common gray; everything else gets
  its own color.
- **"Monitor by Date Range" landing on Configuration — a real side-effect bug.**
  `ensureSheetOrder()` repositions sheets via `setActiveSheet()`+`moveActiveSheet()`, which leaves
  the *last* sheet processed (Configuration) active as an unintended side effect. Now restores
  whatever was active before reordering, and callers that want to land somewhere specific
  (Dashboard, after a monitor run) activate it themselves afterward.
- **Sheets now sort newest-first** (`sortAllDataSheets()`) — Transactions, Bank Transfers, and
  every `Raw_<BANK>` — at the end of every monitor run.
- **Friendlier processing feedback** — a non-blocking toast ("Searching Gmail...", "Parsing N
  email(s)...") shows immediately instead of the person staring at a blank sheet until the final
  alert.
- **Category list consolidated further**: `Housing` → `Rent`; `Internet` + `Mobile Data` merged
  into `Telecommunications`; `Clothing` and `Other` removed as separate categories — both folded
  into `Dining/Delivery + Entertainment + Other` (that's now also the fallback for anything
  unmatched, replacing the old bare `Other`). Added real merchants that were falling through:
  PedidosYa (a delivery app), Krispy Kreme, IKEA Restaurant.
- **BDI added to the Setup Wizard** — was missing entirely; no way to select it before.
- **Trigger time changed from 8:00 AM to 6:00 AM.** If you set up before this change, your
  trigger still fires at 8:00 AM — re-run Setup Wizard (safe to repeat; it always deletes and
  recreates the trigger) to pick up the new time.
- **Timestamp column hidden** in Transactions (still written, just not shown — unhide via Format
  menu if you want it back).
- **Raw_<BANK> sheets now only receive `Type = Transaction` rows** — Transfers still go to
  Transactions (complete ledger) and Bank Transfers (dedicated view), not into the per-bank raw
  sheets anymore, per request.
- **BHD transfer extractor hardened against garbled multi-transaction captures** — a real
  multi-transaction BHD transfer email (confirmed from a live screenshot) broke the merchant
  capture, producing fragments like `": *DO60BCBH..."` instead of a real name. Added a sanity
  check that discards an obviously-broken capture instead of saving it — loses those rows rather
  than mislabeling them, until a real multi-transaction sample is available to fix the pattern
  properly.
- **Not fixed / needs more information:**
  - A BHD consumption row showing merchant = "Unknown Merchant" means `extractBHDConsumoTransactions()`
    didn't match that specific email's structure and it fell through to the generic fallback.
    Check that row's Email Subject and View > Logs for the "Amount not found" line with a body
    snippet, or share the raw text, to fix precisely rather than guess further.
  - Couldn't conclusively identify a formatting change specifically after row ~220 from the
    screenshots — every row gets the same number-format calls in `saveTransaction()` regardless
    of row number, so nothing in the code should behave differently past a specific row. If it
    persists, a screenshot comparing a "before" and "after" row side by side (same columns
    visible) would help pin it down.
  - The "Invalid: Input must fall within specified range" error isn't caused by this codebase —
    nothing here ever sets data validation on the Category column (only the Dashboard's month
    selector, D4). It's almost certainly a leftover validation list from pasting/importing data
    from the Excel workbook, now stale given the category renames above. Data > Data validation >
    select the column > Remove validation clears it.

### v1.1.4 (Sept 23, 2026) — SUPERCASHBACK bug, full English, sheet ordering, fresh Excel
- **Real bug found and fixed: every BANESCO purchase was mistyped as Cashback.** The card
  product itself is named "VISA CLASICA SUPERCASHBACK" (confirmed from a real email) — the bare
  `'CASHBACK'` keyword in `TYPE_KEYWORDS` matched that product name as a substring, so every
  purchase on that card got Type=Cashback instead of Transaction, and since Category is only
  assigned when Type=Transaction, those rows silently got no category — and stayed that way even
  after recategorizing, because recategorization also respected the (wrong) stored Type. Removed
  the bare keyword; kept only more specific reward-language ones (no real "you got cashback"
  sample exists yet, so this Type is best-effort until one does). `recategorizeAllTransactions()`
  now ALSO re-derives Type (from stored Subject + Merchant) and corrects it, not just Category —
  this is what actually fixes already-saved rows; re-run "🔁 Recategorize Saved Transactions".
- **Whole system translated to English** — was a mix (English menus/headers next to Spanish
  sheet names, category names, and Type values). Renamed: `Transacción→Transaction`,
  `Transferencia→Transfer`, `Pago TC→Card Payment`; all 13 categories (Vivienda→Housing,
  Gasolina Vehículo→Vehicle Gas, etc. — see the categorizer's header comment for the full
  mapping); sheet names `Config→Configuration`, `CustomRules→Custom Rules`,
  `Transferencias→Bank Transfers`; every `Raw_<BANK>` and Bank Transfers header
  (Fecha/Tipo/Comercio/Monto/Moneda→Date/Type/Merchant/Amount/Currency); every menu item, dialog,
  and alert message. Keywords themselves stay in Spanish — they match Spanish bank-email text,
  which didn't change.
- **New `ensureSheetOrder()`** arranges sheets as requested: Dashboard, Transactions, Bank
  Transfers, Raw_LAFISE, Raw_BANESCO, Raw_BHD, Raw_POPULAR, Raw_BDI, Custom Rules, Configuration.
  Called after `saveSetupConfig()`, `buildOrRefreshDashboard()`, and every `runGmailMonitorCore()`
  run, so it stays correct as new sheets get created.
- **"Script function not found" isn't a code bug** — Apps Script menus bind function names at
  the moment `onOpen()` runs; if the code was updated but the Sheets tab wasn't reloaded, the menu
  still points at the old (now-removed) function name. Paste the latest code, then reload the
  Sheets tab (or close/reopen it) so `onOpen()` rebuilds the menu.
- **Fresh `Financial_Tracker_2026_v2.xlsx`** — rebuilt from scratch to mirror the current live
  system exactly: same sheet names/order, same English headers, same 13 categories, same Type
  values, live SUMIFS Dashboard. Useful as a clean starting point or as a structural reference.

### v1.1.3 (Sept 23, 2026) — real dates, retroactive recategorization, reset/trigger bugs, date-range dialog
- **"21:00:00" on every row, fixed.** The Date column now gets an explicit `yyyy-MM-dd` number
  format (Transactions, every `Raw_<BANK>` sheet, Transferencias) — the underlying value was
  already a real `Date` object since v1.1.2, but with no format applied Sheets defaulted to a
  datetime display, and since every row's time-of-day was midnight in the script's timezone, it
  rendered as the same constant (wrong-looking) time everywhere.
- **CustomRules now actually used.** The sheet, `getUserCustomRules()`, and `getMergedCategoryRules()`
  existed since v1.0.3, but the live pipeline never called them — `categorizeTransaction()` was
  always invoked with default rules only. `extractTransactionsFromThreads()` → `parseEmailMessage()`
  now thread an optional `customRules` argument through, and `runGmailMonitorCore()` fetches
  `getMergedCategoryRules(config.email)` before each run. For "<LANDLORD FULL NAME>" (or
  similar personal-context rules, like a landlord's name → Vivienda): add a row to the
  `CustomRules` sheet (`UserEmail | Category | Keyword | Timestamp`) rather than hardcoding a
  private individual's name into the shared categorizer — it now takes effect automatically.
- **New "🔁 Re-categorizar Transacciones Guardadas" menu item** (`recategorizeAllTransactions()`).
  `saveTransaction()` writes a static Category value, not a live formula — fixing a categorizer
  keyword only affects rows saved *after* the fix. This re-applies `categorizeTransaction()`
  (CustomRules included) to every already-saved row in Transactions and every `Raw_<BANK>` sheet
  and updates the Category cell in place, so past fixes (BRAVO, FCIA, EDESUR, etc.) apply
  retroactively without re-running the Gmail search.
- **More real merchants**: `HIPER OLE` (was `HIPERMERCADOS OLE` — same lesson as FCIA/MEDICAR,
  the real card text abbreviates it), `365 EL CACIQUE` (confirmed real chain, Supermercado 365 —
  kept as the full phrase rather than bare `365`, a 3-digit number far too collision-prone),
  `HOLA PLAZA` (confirmed real chain, Hola Market — kept as a 2-word phrase rather than bare
  `HOLA`, which is literally the greeting BANESCO's own transfer emails open with: "Hola ,"; a
  bare match would have wrongly categorized every BANESCO transfer as a supermarket purchase —
  verified this doesn't happen), `LA CASITA DE BOB` → Salud/Vet.
- **Reset System now actually resets.** Used to delete only Config and Transactions — every
  `Raw_<BANK>` sheet, Transferencias, Dashboard, the Pivot sheet, monthly Summary sheets,
  CustomRules, and the daily trigger were all left behind. Now discovers and removes everything
  the system creates, and says so in the confirmation dialog.
- **Setup Wizard's "will start automatically" claim, now true.** `createTrigger()` (an 8:00 AM
  daily trigger) existed but was never called from `saveSetupConfig()` — the dialog promised
  automatic monitoring that never actually got scheduled. Now calls it, and the success message
  says when (8:00 AM daily) instead of a vague "automatically."
- **Date-range dialog replaces the two sequential prompts** — both dates are entered together via
  native `<input type="date">` fields (the browser's own calendar picker), pre-filled with last
  calendar month as a one-click default for the common "catch up" case, fully editable for any
  custom range. Kept **both** "🔄 Monitor Gmail Now" (quick incremental runs — also what the new
  daily trigger calls) and "📅 Monitor por Rango de Fechas" (deliberate backlog processing) rather
  than replacing one with the other: the rolling-window and fixed-range use cases are different
  enough that collapsing them into one "last month" button would serve neither well.
- **Raw_POPULAR sheet moved to the last position** on first creation.
- **Dashboard menu item kept, on purpose.** Since `buildOrRefreshDashboard()` (v1.1.2) writes
  live `SUMIFS` formulas, the sheet updates on its own as new rows arrive — the menu item's job
  isn't "refresh," it's create-if-missing and jump-to. Still useful for first-time setup and for
  rebuilding if the sheet is ever deleted by accident.

### v1.1.2 (Sept 23, 2026) — date-range runs, real Dashboard, two real UI bugs fixed, column reorder
- **500-thread question answered:** yes, with a year's worth of notifications across 4-5 banks,
  you'll want to split the backlog into a few date-range runs rather than one pass over all of
  2026 — not just because of the search cap (which now paginates up to `limit`, default 500), but
  because Apps Script triggers have a hard 6-minute execution ceiling regardless. A few hundred
  emails per run is a safer target than a few thousand in one go.
- **New "📅 Monitor por Rango de Fechas" menu item** — prompts for a start/end date
  (AAAA-MM-DD) and runs the same pipeline scoped to that window via
  `searchTransactionEmailsByDateRange()`. `isDuplicate()` still guards every save, so overlapping
  ranges across multiple runs (e.g. re-running January after already having done Q1) never
  double-count — split the year however's convenient.
- **Currency moved next to Amount** in the Transactions sheet (was appended at the very end,
  column L) — now column E, right after Amount (D). This shifted every column after it; all
  reader functions (`getTransactions`, `getSummaryByCategory`/`byBank`, the pivot, stats) were
  updated to a shared `TX_COL` index map instead of magic numbers, so this kind of drift is easier
  to catch next time. Also fixed the filter only covering 11 of the now-12 columns (Currency was
  outside it), and added `#,##0.00` number formatting to the Amount/Monto columns everywhere
  (Transactions, every `Raw_<BANK>` sheet, Transferencias) — they were plain unformatted numbers
  before.
- **Setup Wizard now actually closes.** Real bug: the dialog had two *separate*
  `google.script.run` chains — one called `saveSetupConfig(config)` with no handlers attached, the
  other registered `withSuccessHandler`/`withFailureHandler` (including the `google.script.host.close()`
  call) but never actually invoked a function on that chain, so those handlers never ran. Merged
  into one correctly-chained call.
- **Dashboard now exists and auto-updates.** `openDashboard()` used to just show a "coming in
  Phase 2" alert — there was no dashboard to update, which is why it "wasn't updating." New
  `buildOrRefreshDashboard()` builds a real "Dashboard" sheet with live `SUMIFS` formulas (a
  Categoría × Mes grid, DOP + Type=Transacción only, mirroring the Excel workbook's design) against
  the Transactions sheet. Because these are real spreadsheet formulas, once built the sheet
  recalculates on its own as new rows come in — no re-run needed.
  - This depends on the Date column holding a real date value, which surfaced a second real bug:
    `formatDate()` (`03_gmailMonitor.gs`) returned a locale-formatted **string**
    (`toLocaleDateString('es-DO')`) instead of a Date object — Sheets doesn't reliably
    auto-convert that to a real date, which would have silently broken every date-range formula.
    Now returns an actual `Date` object. Rows saved before this fix may still be text-dated; see
    the code comment for how to spot and fix them if the Dashboard looks like it's missing older
    data.
  - This also meant `isDuplicate()`'s date check (`data[i][0] === transaction.date`, a strict
    reference comparison) would have started silently failing for every row once dates became
    real `Date` objects — two distinct Date objects for the same day are never `===` in
    JavaScript. Rewrote to normalize both sides to a `yyyy-MM-dd` string before comparing.
- **New "Transferencias" sheet** — `Type = "Transferencia"` rows now also get written to a
  dedicated sheet (Fecha/Banco/Beneficiario/Monto/Moneda/Asunto), alongside their existing spot in
  the master Transactions sheet and their `Raw_<BANK>` sheet, for a clean transfers-only view.
- **More real merchants categorized**, several from live transaction data: `AMAZON`, `OPENAI` →
  Streaming & Suscripciones; `SM NACIONAL` → Supermercado (Bravo's two branches already matched
  via the existing bare `BRAVO` keyword); `COMEDOR` → Dining; bare `CLARO` → Datos Móviles (so
  "CLARO P REC" matches — Internet's more specific `CLARO INTERNET` is checked first and still
  wins for actual internet bills); `TOTALENERGIES` (one word, the fuel-pump descriptor) →
  Gasolina — deliberately *not* bare `TOTAL`, since "BONJOUR TOTAL ARENOSO" (the convenience-store
  purchase) contains "TOTAL" as a separate word and Gasolina is checked before Dining; `WENDYS`,
  `JADE TERIYAKI`, `SWEETFROG`/`SWEET FROG` → Dining.

### v1.1.1 (Sept 23, 2026) — search cap, per-bank sheets, filters, categorization fixes
- **Fixed the 50-thread cap.** `searchTransactionEmails()`'s call site in `runGmailMonitor()`
  (`01_main.gs`) was hardcoded to `50` — every run silently dropped anything beyond the 50 most
  recent matching threads, even with a 60-day search window. The function now paginates in
  batches of 500 (Gmail's practical per-call cap) up to a configurable `limit` (default 500), and
  logs when it hits that cap so you know to narrow `daysBack` or raise it.
- **Per-bank Google Sheets now actually populate.** `saveTransaction()` previously only wrote to
  the single master `Transactions` sheet — the `Raw_<BANK>` per-bank tabs (Fecha/Tipo/Comercio-
  Descripción/Categoría/Monto/Moneda/Notas/Asunto del Correo, mirroring the Excel workbook) were
  never created or written to by the live Apps Script system at all. `saveTransaction()` now
  writes to both.
- **Filters added** to both the master `Transactions` sheet and every `Raw_<BANK>` sheet via a
  new `ensureAutoFilter()` helper (range set generously to 2000 rows so appended rows stay under
  it without resetting).
- **New `Currency` column** (master sheet column L, `Raw_<BANK>` column F) — a real POPULAR
  sample showed a transaction in USD ("US$14.27, Dólar estadounidense"), so DOP could no longer
  be assumed for every row. `detectCurrencyFromMatch()` checks each extractor's matched text for
  `US$`/`USD`, defaulting to DOP.
- **Fixed the description field leaking the raw field label.** `description` was built from
  `item.context.substring(0,150)` — the full regex match text, which for LAFISE starts literally
  with `"Comercio/Ciudad/País:"` (the label itself). Now uses the already-clean `item.merchant`.
- **Categorization fixes**, several driven by real transaction data:
  - `COLMADO` removed from Supermercado — a colmado (corner store) isn't a supermarket; falls
    through to Otros now.
  - `'UBER EATS'` (space) → `'UBER*EATS'` (asterisk) — that's the real merchant descriptor format
    seen in a live LAFISE email, so the space version never matched anything. Added
    `UBER*RIDES`/`UBER*TRIP` to Transporte alongside the existing generic `UBER` catch-all;
    Dining is checked before Transporte so the more specific UBER*EATS match wins correctly.
  - Added `HELADOS BON` and `BONJOUR` (the convenience-store brand inside Total gas
    stations — sells sandwiches/coffee, confirmed via search, not fuel) to Dining, per direct
    correction.
  - Added `FCIA` — the actual abbreviation Dominican banks use for "Farmacia" in transaction text
    (confirmed from a real BHD email: "FCIA MEDICAR GBC 30 DE MA" — the old rules only had the
    unabbreviated `FARMACIA`, so this real pharmacy transaction would have fallen through to
    Otros). Added major pharmacy chains researched for this update: Medicar GBC, Los Hidalgos,
    Farmax/FarmaXtra, Cruz Verde, Farmatodo, FarmaValue.
  - Added major supermarket chains beyond Bravo/Carrefour/Jumbo: Supermercados Nacional, La
    Sirena, Plaza Lama, Iberia, Aprezio, La Fuente, PriceSmart, Hipermercados Olé.
  - Added a few major fast-food chains to Dining: McDonald's, Burger King, KFC, Pizza Hut,
    Subway, Pollos Victorina.
  - `BRAVO` (Supermercados Bravo) was already correctly mapped — verified, no change needed.

### v1.1.0 (Sept 23, 2026) — extraction rewritten against 6 real .eml samples
- The user shared actual `.eml` files for all 6 confirmed email types (LAFISE/BANESCO/BHD
  consumo + transferencia, POPULAR consumo). Extraction is no longer proximity-based guessing —
  each bank+type combination now has its own regex, written and unit-tested against the real
  body text before shipping.
- **Key discovery: currency prefix varies by bank/template**, not just the `$` presence fixed in
  v1.0.8. Real formats seen: `RD$ 2,640.00`, `RD 8,315.20` (no $), `DOP 412.86` (LAFISE, BANESCO
  transfers), `DOP545.00` (no space), `RD$ 91.37`, `RD` + `$118.40` split across a table
  cell/newline (BHD), `US$14.27` (POPULAR). `BANK_PATTERNS.amountPattern` (kept for BDI) and every
  new extractor use `\b(?:RD|DOP|USD|US\$)` followed by an *independently* optional `\$?` — that's
  what makes both the attached and cell-split cases match.
- **Key discovery: merchant position relative to the amount is bank-specific.** LAFISE states the
  merchant *before* the amount ("Comercio/Ciudad/País: X ... Monto: Y"); BANESCO, BHD, and POPULAR
  all state it *after* ("consumo de RD$Y, en X y su estado..." / a Monto-then-Comercio table row).
  The old v1.0.9 "context window before the amount" approach was structurally wrong for 3 of the 4
  banks — replaced by six dedicated extractors:
  - `extractLAFISETransactions` — merchant before amount
  - `extractBANESCOConsumoTransactions` — amount before merchant, skips a declined row via its own
    status check (defense-in-depth alongside the whole-email `isDeclinedTransactionEmail`)
  - `extractBANESCOTransferTransactions` — "Nombre del Beneficiario" as merchant
  - `extractBHDConsumoTransactions` — real 6-column table (Fecha/Moneda/Monto/Comercio/Estado/Tipo);
    uses a global regex so it naturally picks up as many transaction rows as exist — this is where
    the same-day-bundling case is most likely to actually surface
  - `extractBHDTransferTransactions` — "Beneficiario" as merchant
  - `extractPOPULARTransactions` — compact one-row table, lower confidence (tab/space layout
    inferred from a single sample)
  - `extractAllAmounts` (renamed scope) is now BDI-only + a safety-net fallback if a specific
    extractor finds nothing
- All 6 real samples were also re-checked against `PROMOTIONAL_KEYWORDS`, `NON_TRANSACTIONAL_KEYWORDS`,
  and `DECLINED_KEYWORDS` — zero false hits, confirming none of the earlier filter tightening
  accidentally excludes a real transaction.

### v1.0.9 (Sept 23, 2026) — confirmed senders/subjects + multi-transaction support
- **All 5 bank senders now confirmed directly by the user**, no more guessing:
  - LAFISE — `notificaciones@bancolafise.com` (unchanged; transfer subject now known: "*, ¡Transferencia exitosa!")
  - BANESCO — `notificaciones@banesco.com.do` (unchanged; transfer subject confirmed: "Notificación de Transferencia Realizada")
  - BHD — **`Alertas@bhd.com.do`** (was a domain-wide provisional rule; now pinned to the exact
    confirmed address, same as the others). Consumption subject: "BHD Notificación de
    Transacciones". Transfer subject: "Transacciones entre mis productos".
  - POPULAR — **`notificaciones@popularenlinea.com`** — re-enabled (was disabled since every
    earlier hit was a false positive). Consumption subject: "Notificación de Consumo".
- **New `TYPE_SUBJECT_KEYWORDS`**, checked before the body-keyword fallback in
  `detectTransactionType()` — subject lines are a far more reliable Type signal than guessing
  body phrasing, and we now have the real ones for LAFISE/BANESCO/BHD transfers.
- **Multi-transaction support**: the user confirmed a bank can bundle several same-day
  transactions into one thread/message. `parseEmailMessage()` now returns an **array** (was a
  single object), and a new `extractAllAmounts()` finds every currency figure in the body — not
  just the first — pairing each with its own nearby context for merchant extraction
  (`extractMerchantFromContext()`, scoped to that context window instead of the whole email).
  `extractTransactionsFromThreads()` flattens the arrays. Best-effort: the exact bundled-email
  layout hasn't been seen in a real sample yet, so this is unconfirmed — every parse still logs
  its context, so the real layout will surface from the next live run.
- Removed the now-dead whole-body `extractAmount()` / `extractMerchant()` functions, replaced by
  the per-item versions above.

### v1.0.8 (Sept 23, 2026) — real amount/merchant extraction fixes from live data
- **Root cause of most "Amount not found" failures:** `amountPattern` used `.*?` between the
  keyword (monto/consumo/pago) and the currency symbol, but JavaScript's `.` never matches a
  newline without the `s` (dotAll) flag. Real bank emails are multi-paragraph, so the keyword and
  the actual `RD$` figure are almost always on different lines — added `s` to every
  `amountPattern` and the generic fallback in `extractAmount()`.
- **"RD 8,315.20" has no `$`** — a real Banesco decline notice confirmed the bank sometimes
  omits the currency symbol entirely. `RD\$` → `RD\$?` (and same for `USD`) everywhere.
- **Added `\b` before RD/USD** — bare "RD" without a word boundary risks matching inside
  ordinary Spanish words that contain that letter pair (tarde, orden, acuerdo, recordar).
- **New `isDeclinedTransactionEmail()` / `DECLINED_KEYWORDS`** — a real Banesco sample was a
  *declined* charge ("ha sido rechazada... TARJETA VENCIDA") with a real amount and merchant in
  the body. No money moved, so it's excluded before ever reaching `extractAmount()`.
- **`isAccountNoticeEmail()` renamed to `isNonTransactionalEmail()`** and `ACCOUNT_NOTICE_KEYWORDS`
  to `NON_TRANSACTIONAL_KEYWORDS`, widened with real categories seen in the same run: account
  statements ("Estado de cuenta..."), fund reports ("Fondo de Inversión"), satisfaction surveys
  ("Queremos conocer tu opinión"), and event invites ("Acompáñanos en...") — none of these are a
  single transaction.
- **Removed the standalone `'GANA'` promotional keyword** — it was matching essentially at random
  inside long tracking-parameter strings in HTML email boilerplate (`z=1AvGy9akdi2...`), not real
  promotional text. `PARTICIPA Y GANA` (the full phrase) is unaffected.
- **New BANESCO `merchantPattern`**, rewritten from a real sample: `realizada en el ([^\n]+?) por` —
  the old pattern looked for "establecimiento/comercio/lugar", none of which the real template
  uses. Unconfirmed for an *approved* consumption alert yet (the only real sample was the declined
  one above, now excluded) — will need a real approved-charge sample to verify.
- **Every successful parse is now also logged**, with merchant + amount + a body snippet — the
  last real run saved 3 transactions with merchant `"<first name>"` (the customer's own name from the
  email greeting, not the actual store), confirming `LAFISE.merchantPattern` still needs a real
  sample to fix properly. This log line means the next run surfaces what's needed without asking
  for another manual copy-paste.

### v1.0.7 (Sept 23, 2026) — verbose rejection logging
- 13 real emails were found (confirming the v1.0.5 sender-domain fix works) but 0 parsed —
  meaning `extractAmount()`'s regexes, also written without ever seeing a real email, likely
  don't match the actual amount-line format your banks use.
- `parseEmailMessage()` now logs a body snippet whenever amount extraction fails, and
  `isPromotionalEmail()` / `isAccountNoticeEmail()` now log which specific keyword matched when
  they reject something. Run "Monitor Gmail Now" (or re-run the search) and check View > Logs —
  the exact reason for each of the 13 rejections is now visible without opening Gmail manually.

### v1.0.6 (Sept 23, 2026) — filter account/security notices, not just promos
- BDI's search is domain-wide (`from:bdi.com.do`) since we don't yet have a consumption-specific
  sender for it, which meant OTP codes, login alerts, and "beneficiario agregado" notices — real
  bank mail, just not transactions — could reach the parser. If one of those happened to mention
  a dollar figure in passing (an account limit, say), `extractAmount()` could have logged it as a
  phantom transaction.
- **New `ACCOUNT_NOTICE_KEYWORDS` / `isAccountNoticeEmail()`**, checked right after the
  promotional filter in `parseEmailMessage()`. Same mechanism as `PROMOTIONAL_KEYWORDS`, separate
  list/log line so you can tell from `View > Logs` which filter caught what.
- Once BDI's real "Aviso de Consumo" sender is confirmed (see the v1.0.5 note — hasn't shown up
  yet since no BDI card spend so far), pin `BDI.searchQuery` to that exact address the same way
  LAFISE/BANESCO are; this keyword filter stays on regardless as a second layer.

### v1.0.5 (Sept 23, 2026) — search by sender, not by keyword-in-body
- **Root cause of the Uber/Uber Eats contamination:** the search matched the bank's name
  anywhere in the email (subject **or body**), and Uber's own receipts mention the card's bank
  as the payment method (e.g. "charged to your LAFISE card"). A real `debugBankEmailSample()`
  run confirmed it: Uber Receipts (`noreply@uber.com`) showed up under both LAFISE and BHD,
  a LinkedIn invitation showed up under POPULAR, and even a self-sent email showed up under BDI
  — none of them from a bank.
- **Fix:** identification now happens by the message's actual sender domain
  (`BANK_PATTERNS[bank].fromDomain`), and the Gmail search itself is restricted with `from:`
  (`BANK_PATTERNS[bank].searchQuery`) instead of a bareword bank name. Confirmed senders so far:
  - **LAFISE** — `notificaciones@bancolafise.com`
  - **BANESCO** — `notificaciones@banesco.com.do` (pinned to this exact address, not the whole
    `banesco.com.do` domain — BANESCO's own marketing also comes from that domain, just a
    different address: `banescontigo@banesco.com.do`)
  - **BDI** — domain `bdi.com.do` (`bdinforma@bdi.com.do` confirmed for account-management mail;
    no consumption alert seen yet since BDI hasn't been used for card spend)
  - **BHD** — domain `bhd.com.do` minus the one confirmed marketing address
    (`info@bhd.com.do`), provisional until a real "Alerta de Consumo" email is seen
  - **POPULAR** — disabled (`searchQuery: null`). Every POPULAR hit in the diagnostic sample was
    a false positive; no real sender confirmed yet. Uncheck it in the Setup Wizard if you don't
    actually use it for spending — otherwise share a real sender address to re-enable it.
- This also fixes promotional bleed-through for banks whose marketing shares a domain with real
  alerts (BANESCO) — no more reliance on guessing every possible marketing phrase.

### v1.0.4 (Sept 23, 2026) — fixed the "0 saved" bug from v1.0.3
- **Root cause:** v1.0.3 narrowed the Gmail search to exact phrases ("aviso de consumo" /
  "notificación de consumo") that were a guess, not confirmed against real bank emails — and
  it still required `is:unread`, so any bank email you'd already opened (the normal case) was
  invisible to every search, regardless of keywords.
- **Fix:** search terms widened back to a high-recall list (`transacción OR pago OR consumo OR
  compra OR transferencia`); `is:unread` dropped entirely — duplicate protection is
  `isDuplicate()` in `04_sheetsWriter.gs` (matches by date + bank + amount), which already made
  the unread requirement unnecessary. The search is now bounded by a rolling date window
  (`daysBack`, default 60) instead, so it stays fast without depending on read/unread state.
  Promotional and $0.00 filtering still happen, but only in `parseEmailMessage()` (inspecting
  the full body) — more reliable than query-level phrase/negative-keyword matching, which is
  what caused the false-empty result.
- **New `debugBankEmailSample()`** — run it directly from the Apps Script editor (function
  dropdown → run → View > Logs) any time the monitor comes back empty. It searches by bank name
  only, no keyword filtering, and logs real subject lines so `BANK_PATTERNS` / `TYPE_KEYWORDS` /
  the amount regex can be tuned to match your actual emails instead of guessed phrasing.
- **"Monitor Gmail Now" alert now shows the funnel**: correos encontrados → transacciones
  parseadas → guardadas/duplicados/fallidas, so a future "0 saved" tells you which stage failed
  instead of just the final count.

### v1.0.3 (Sept 23, 2026) — Excel companion, categories rewrite, cleaner Gmail capture
- **New:** `Financial_Tracker_2026.xlsx` — a standalone workbook with filterable raw-transaction
  tabs per bank (`Raw_LAFISE`, `Raw_BANESCO`, `Raw_BHD`, `Raw_BDI`), a `Categorias` config tab,
  and a `Dashboard` that auto-totals spend by category and month via `SUMIFS`/`SUMPRODUCT`
  formulas (no hardcoded numbers — edit the raw tabs and the Dashboard recalculates). Useful on
  its own, or as a manual bridge until the Gmail monitor is fully dialed in.
- **Categories rewritten** (13, now matching the Excel exactly) — see the section below.
  `Cashback` was removed as a category; it's now a `Type` value instead.
- **New `Type` column** (`Transacción` / `Transferencia` / `Pago TC` / `Cashback`), appended as
  column K in the `Transactions` sheet and auto-detected by `detectTransactionType()` in
  `03_gmailMonitor.gs`. Category is only set for `Type = Transacción` — transfers and card
  payoffs stay uncategorized so they don't inflate spending totals.
- **BDI Digital added** to the Gmail bank patterns (was missing before — LAFISE, BANESCO, BHD,
  and POPULAR only).
- **Gmail search narrowed to consumption-only** notifications, with a promotional-keyword
  exclusion list (`isPromotionalEmail()`) and a $0.00 amount filter, so newsletters, offers, and
  zero-amount alerts never reach the sheet.
- If you deployed before this version: your `Transactions` sheet is missing the `Type` column —
  add a header `Type` in `K1` manually, or delete the sheet and let
  `initializeTransactionsSheet()` recreate it (you'll lose logged rows).

### v1.0.2 (Sept 21, 2026) — README fix
- Fixed: Quick Start told you to create a standalone project at script.google.com and paste a "spreadsheet ID" that never existed in the code. The script uses `getActiveSpreadsheet()` and an `onOpen()` menu trigger, both of which require the script to be **container-bound** (created via the Sheet's `Extensions > Apps Script` menu). Rewrote Steps 1–2 accordingly — no ID to find or paste anywhere.

### v1.0.1 (Sept 21, 2026) — Bug fixes
- Fixed: `extractMerchant()` was defined twice (01_main.gs and 03_gmailMonitor.gs) with incompatible signatures, causing a crash on every "Monitor Gmail Now" run.
- Fixed: `categorizeTransaction()` and `saveTransaction()` were also duplicated across files; removed the outdated copies from `01_main.gs` so there's a single source of truth for each.
- Fixed: `runGmailMonitor()` now calls the real pipeline (`searchTransactionEmails` → `extractTransactionsFromThreads` → `saveTransactions` → `markEmailsAsProcessed`) instead of its own out-of-date inline logic.
- Fixed: `Transactions` sheet header now has 10 columns (added `IsCredit`, `IsCashback`) to match what `saveTransaction()` actually writes — previously the header had 8 columns while 10 values were being appended.
- Fixed: `CustomRules` sheet is now created automatically during Setup Wizard, so `addCustomCategoryRule()`/`getUserCustomRules()` won't throw when first used.
- Hardened: all sheet lookups now use `getOrCreateSheet()` instead of `getSheetByName()` so a missing sheet no longer causes an unhandled error.
