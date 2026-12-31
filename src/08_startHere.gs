/**
 * START HERE — v1.1.47
 *
 * A sidebar that walks through setting the tracker up and keeping it healthy. Every step is CHECKED against the sheet
 * and the project, never ticked by hand, so the same list is the health check: a step that breaks later (the daily
 * update unscheduled, emails waiting in Unrecognized, a ledger row without a date) shows up again with what to do.
 *
 * startHereStatus() is what the sidebar renders; it returns plain data (no Date objects), so the sidebar can refresh it.
 */
const START_HERE_STALE_BALANCE_DAYS = 45;
const START_HERE_STALE_RUN_HOURS = 36;
// the only functions the sidebar's buttons may call, and the only tabs it may open
const START_HERE_ACTIONS = ['openSetupWizard', 'openDateRangeDialog', 'openValuationDialog', 'refreshInvestmentsNow', 'openSheetByName',
  'openPortfolioPasteDialog', 'openIbkrDialog', 'sendDailySummaryNow', 'setDisplaySizeWide'];   // v1.1.90: a summary not sent; v1.1.161: the screen's size
const START_HERE_SHEETS = ['Unrecognized', 'Transactions', 'Bank Transfers', 'Incoming Transfers', 'Investment Ledger', 'Holdings', 'Custom Rules', 'Dashboard',
  'Promotions', 'Investment Accounts'];   // v1.1.161: its button did nothing — the tab wasn't on the list

// v1.1.161: the banks whose statements come as a PDF locked with the cédula
const START_HERE_LOCKED_PDF_BANKS = ['BDI', 'BHD', 'POPULAR'];

function openStartHere() {
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput(startHereHtml()).setTitle('📘 Start here'));
}

function openSheetByName(name) {
  if (START_HERE_SHEETS.indexOf(name) === -1) return false;
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) return false;
  if (sheet.isSheetHidden()) sheet.showSheet();
  SpreadsheetApp.setActiveSheet(sheet);
  return true;
}

/** Every step, checked. Each: { group, id, title, status: done|todo|warn|error|optional, detail, action: {label, fn, arg}, list?: [text] }. */
function startHereStatus(now) {
  now = now || new Date();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const steps = [];
  const add = (group, id, title, status, detail, action) => steps.push({ group: group, id: id, title: title, status: status,
    detail: detail, action: action || null });
  const day = d => Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const open = (label, sheet) => ({ label: label, fn: 'openSheetByName', arg: sheet });

  // ---- Setup
  let config = null;
  try { config = getConfig(); } catch (error) { config = null; }
  const banks = config && config.banksToTrack ? Object.keys(config.banksToTrack).filter(b => config.banksToTrack[b]) : [];
  const configured = !!(config && config.email && banks.length);
  add('Setup', 'code', 'Tracker v' + SCRIPT_VERSION + ' is installed', 'done',
    'One file, FinancialTracker.gs. To update: select everything in it, paste the new version, save.');
  add('Setup', 'settings', 'Your settings', configured ? 'done' : 'todo',
    configured ? 'Banks: ' + banks.join(', ') + '. Change income, banks, cards or emails in the Setup Wizard.'
      : 'Income, banks, cards and summary emails — the Setup Wizard asks for all of it.',
    { label: configured ? 'Change settings' : 'Open the Setup Wizard', fn: 'openSetupWizard' });
  let handlers = [];
  try { handlers = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction()); } catch (error) { handlers = []; }
  const scheduled = handlers.indexOf('runGmailMonitor') !== -1;
  add('Setup', 'schedule', 'Daily update scheduled', !configured ? 'todo' : scheduled ? 'done' : 'error',
    scheduled ? 'New bank emails are read every morning at 6 AM.'
      : configured ? 'Nothing is scheduled, so nothing updates by itself. Saving the Setup Wizard schedules it.'
        : 'Scheduled when you save the Setup Wizard.',
    scheduled ? null : { label: 'Open the Setup Wizard', fn: 'openSetupWizard' });
  if (configured && config.notifyEnabled) {
    const ok = handlers.indexOf('sendDailySummary') !== -1;
    const notSent = ok ? summaryNotSentNotice(readSummaryRun(), now) : null;   // v1.1.90: the last one wasn't sent
    add('Setup', 'dailyEmail', notSent ? notSent.title : 'Daily summary email', ok ? (notSent ? 'warn' : 'done') : 'error',
      ok ? (notSent ? notSent.text + ' Send Daily Summary Now sends today\'s.' : 'Sent every morning around ' + config.notifyHour + ':00.')
        : 'Turned on but not scheduled — save the Setup Wizard again.',
      ok ? (notSent ? { label: 'Send Daily Summary Now', fn: 'sendDailySummaryNow' } : null) : { label: 'Open the Setup Wizard', fn: 'openSetupWizard' });
  }
  if (configured && config.notifyMonthly) {
    const ok = handlers.indexOf('sendMonthlySummary') !== -1;
    add('Setup', 'monthlyEmail', 'Monthly summary email', ok ? 'done' : 'error',
      ok ? 'Sent on the 1st of every month.' : 'Turned on but not scheduled — save the Setup Wizard again.',
      ok ? null : { label: 'Open the Setup Wizard', fn: 'openSetupWizard' });
  }
  if (configured && config.notifyYearly) {   // v1.1.202
    const ok = handlers.indexOf('sendYearlySummary') !== -1;
    add('Setup', 'yearlyEmail', 'Yearly summary email', ok ? 'done' : 'error',
      ok ? 'Sent on January ' + YEARLY_SEND_DAY + ', about the year before.' : 'Turned on but not scheduled — save the Setup Wizard again.',
      ok ? null : { label: 'Open the Setup Wizard', fn: 'openSetupWizard' });
  }

  // v1.1.161: before the first locked statement arrives, not only after one fails (the 'pdfPassword' step below)
  const lockedBanks = banks.filter(b => START_HERE_LOCKED_PDF_BANKS.indexOf(b) !== -1);
  if (configured && (lockedBanks.length || pdfPassword())) {
    add('Setup', 'pdfSaved', pdfPassword() ? 'Password for locked PDF statements' : 'Locked PDF statements: save their password', pdfPassword() ? 'done' : 'optional',
      pdfPassword() ? 'Saved where only your Google account can read it. Change or delete it in the Setup Wizard (PDF Statements).'
        : lockedBanks.join(', ') + ' (and AFP Popular and BHD Fondos) email PDF statements that open with your cédula. Type it once in the Setup Wizard ' +
          '(PDF Statements) and they are read when they arrive.', pdfPassword() ? null : { label: 'Open the Setup Wizard', fn: 'openSetupWizard' });
  }
  // v1.1.192: without it, money received through Banreservas' app is saved as sent
  if (configured && banks.indexOf('BANRESERVAS') !== -1 && !config.holderName) {
    add('Setup', 'holderName', 'Banreservas: your full name', 'todo', 'Banreservas emails the same receipt to who sends the money and to who receives it. ' +
      'Type your name in the Setup Wizard (Banks to Track), as the bank writes it; until then every receipt counts as money you sent.',
      { label: 'Open the Setup Wizard', fn: 'openSetupWizard' });
  }
  if (configured && !displaySizeChosen()) {
    add('Setup', 'display', 'A screen wider than 1920?', 'optional', 'The Dashboard and Holdings have a wider layout for 2K / 4K, with more in view. ' +
      'Any other screen: choose FHD under Display size, in the 📊 Tracker menu, and this step goes away.', { label: 'Use 2K / 4K', fn: 'setDisplaySizeWide' });
  }

  // ---- Your data
  let last = null;
  try { last = readLastRun(); } catch (error) { last = null; }
  if (!last || !last.at) {
    add('Your data', 'firstRun', "Read this year's bank emails", configured ? 'todo' : 'optional',
      'Run Monitor by Date Range from January 1 to today. Repeat it until its summary has no ⏸ or ⏭ line — each run gets further.',
      configured ? { label: 'Monitor by Date Range', fn: 'openDateRangeDialog' } : null);
  } else {
    const at = new Date(last.at), hours = (now - at) / 3600000;
    const bits = ['Last update: ' + Utilities.formatDate(at, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm') + ' · ' + (last.saved || 0) + ' saved.'];
    if (last.partial) bits.push('It stopped early to stay within the time limit — run it again to finish.');
    // v1.1.76: cut off by Apps Script at 6 minutes (still running if it started less than that ago)
    const cutOff = last.unfinished && hours * 60 >= SUMMARY_RUN_LIMIT_MINUTES;
    if (cutOff) bits.push('It did not finish: Apps Script stopped it at its 6-minute limit' + (last.step ? ' during "' + last.step + '"' : '') +
      '. The next run finishes it, or run Monitor Gmail Now.');
    if (last.errors) bits.push(last.errors + ' error(s): see Extensions › Apps Script › Executions.');
    if (hours > START_HERE_STALE_RUN_HOURS) bits.push('That is more than a day ago — is the daily update running?');
    add('Your data', 'lastRun', 'Bank emails up to date', last.partial || cutOff || last.errors || hours > START_HERE_STALE_RUN_HOURS ? 'warn' : 'done',
      bits.join(' '), last.partial ? { label: 'Monitor by Date Range', fn: 'openDateRangeDialog' } : null);
  }
  const unrec = ss.getSheetByName(UNRECOGNIZED_SHEET);
  const waiting = unrec && unrec.getLastRow() > 1
    ? unrec.getRange(2, 7, unrec.getLastRow() - 1, 1).getValues().filter(r => r[0] === 'New').length : 0;
  add('Your data', 'unrecognized', waiting ? waiting + ' email(s) could not be read' : 'Every email was read', waiting ? 'warn' : 'done',
    waiting ? 'Each one says why and links to the email. Send it to get its format supported, or set its Status to Ignore.'
      : 'Emails the tracker cannot read are listed in Unrecognized.', waiting ? open('Open Unrecognized', 'Unrecognized') : null);
  // v1.1.101: promotion rows the summary can't use
  const promos = ss.getSheetByName(PROMOTIONS_SHEET) ? readPromotions(ss) : null;
  if (promos && promos.problems.length) {
    add('Your data', 'promotions', promos.problems.length + ' promotion(s) not read', 'warn', promos.problems.slice(0, 5).join('; ') +
      '. Fix the row in Promotions; until then the daily summary leaves it out.', open('Open Promotions', PROMOTIONS_SHEET));
  }
  // v1.1.97: a statement waiting for its password (none saved, or not the right one)
  if (waiting && unrec.getDataRange().getValues().some(r => r.indexOf('New') !== -1 && r.some(c => String(c).indexOf(PDF_PASSWORD_HELP) !== -1))) {
    add('Your data', 'pdfPassword', 'A statement needs its password', 'warn',
      (pdfPassword() ? 'The saved password does not open it' : 'Its PDF is locked') + ' — banks use your cédula. Type it in the Setup Wizard (PDF Statements); ' +
      'the next update reads the statement.', { label: 'Open the Setup Wizard', fn: 'openSetupWizard' });
  }
  const tx = ss.getSheetByName(TRANSACTIONS_SHEET), rows = tx && tx.getLastRow() > 1 ? tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues() : [];   // v1.1.200: read once
  if (rows.length) {
    const month = day(now).slice(0, 7);
    const open$ = rows.filter(r => r[TX_COL.DATE] &&
      r[TX_COL.TYPE] === 'Transfer' && !String(r[TX_COL.CATEGORY] || '').trim() && normalizeDateForCompare(r[TX_COL.DATE]).slice(0, 7) === month).length;
    add('Your data', 'transfers', open$ ? open$ + ' transfer(s) this month without a category' : 'Transfers categorized',
      open$ ? 'warn' : 'done', open$ ? 'Type a category in Bank Transfers (Exclude for moves between your own accounts), or add a Custom Rule for ones that repeat.'
        : 'Every transfer this month has a category.', open$ ? open('Open Bank Transfers', 'Bank Transfers') : null);
  }

  // v1.1.51: money received — only counted once it has a category
  if (rows.length) {
    const received = rows.filter(r => r[TX_COL.DATE] && r[TX_COL.TYPE] === 'Incoming' && !String(r[TX_COL.CATEGORY] || '').trim()).length;
    if (received) {
      add('Your data', 'incoming', received + ' incoming transfer(s) without a category', 'warn',
        'Give each one the category it pays back (a roommate\'s share of the rent → Rent & housing) and it is taken off what you spent there; ' +
        'Exclude for money that pays nothing back. A Custom Rule on the sender\'s name does it by itself.',
        open('Open Incoming Transfers', 'Incoming Transfers'));
    }
  }

  // v1.1.200: what v1.1.199 learns was only said in the execution log
  const learned = learnedStores(rows), count = learned.stores.length;
  if (count || learned.mixed.length) {
    add('Your data', 'learned', count + (count === 1 ? ' store' : ' stores') + ' learned from your categories', 'done',
      'A store the tracker does not know takes the category you set on one of its purchases, from the next update. To correct one, change it in Transactions on the day below.' +
      (learned.mixed.length ? ' You gave two categories to ' + learned.mixed.join(', ') + ', so it is not guessed.' : ''), open('Open Transactions', TRANSACTIONS_SHEET));
    steps[steps.length - 1].list = learned.stores.map(s => s.store + ' → ' + s.category + ' (yours' + (s.day ? ', ' + s.day : '') +
      (s.more ? '; ' + s.more + ' more purchase' + (s.more === 1 ? '' : 's') : '') + ')');
  }

  // v1.1.70: Custom Rules still on a category name that merged several kinds of spending (one-to-one names were renamed)
  if (configured) {
    let rules = {};
    try { rules = getUserCustomRules(config.email); } catch (error) { rules = {}; }
    const old = Object.keys(rules).filter(isMergedLegacyCategory);
    if (old.length) {
      add('Your data', 'oldCategories', 'Custom Rules with a category from before v1.1.70', 'warn',
        'These names were split into several categories: ' + old.map(c => '"' + c + '" → ' +
          LEGACY_CATEGORIES[c].within.join(' or ')).join('; ') + '. Pick the new one in the Category column of each rule.',
        open('Open Custom Rules', 'Custom Rules'));
    }
  }

  // v1.1.71: POPULAR purchases saved before v1.1.71 with the email's text as merchant ("1234. A continuación le
  // informamos…"). The row doesn't keep the email's text, so only reading the email again fixes it: a deleted row is
  // read again by the next run (v1.1.49).
  if (tx && tx.getLastRow() > 1) {
    const bad = tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues()
      .filter(r => r[TX_COL.DATE] && r[TX_COL.BANK] === 'POPULAR' && POPULAR_TEXT_AS_MERCHANT_RE.test(String(r[TX_COL.MERCHANT] || '')));
    if (bad.length) {
      const dates = bad.map(r => normalizeDateForCompare(r[TX_COL.DATE])).sort();
      add('Your data', 'popularMerchant', bad.length + ' POPULAR purchase(s) saved without their merchant', 'warn',
        'Saved before v1.1.71 with "… A continuación le informamos …" as the merchant (between ' + dates[0] + ' and ' +
        dates[dates.length - 1] + '). Delete those rows in Transactions (filter the Merchant column by "A continuación") ' +
        'and run 📊 Tracker › 📅 Monitor by Date Range for those dates: they come back with the merchant\'s name.',
        open('Open Transactions', TRANSACTIONS_SHEET));
    }
  }

  // v1.1.80: split rows (✂️ Split Transaction) that no longer hold — their parts would count wrong or not at all
  if (tx && tx.getLastRow() > 1) {
    const broken = splitProblems(tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues());
    if (broken.length) {
      const why = { sum: 'its parts no longer add up to it', orphan: 'parts left without their row', notSplit: 'its category is no longer "' +
        SPLIT_CATEGORY + '" but its parts are still there (counted twice)', noParts: '"' + SPLIT_CATEGORY + '" without parts (counted nowhere)' };
      add('Your data', 'splits', broken.length + ' split transaction(s) to fix', 'warn',
        broken.slice(0, 5).map(b => b.date + ' ' + b.merchant + ': ' + why[b.kind]).join('; ') + (broken.length > 5 ? '; …' : '') +
        '. Select the row in Transactions and use 📊 Tracker › ✂️ Split Transaction to split it again or undo the split ' +
        '(parts without their row: delete them — their Id starts with "split:").', open('Open Transactions', TRANSACTIONS_SHEET));
    }
  }

  // ---- Investments (optional)
  // v1.1.80: Interactive Brokers, when connected — how its last read went
  if (isIbkrConnected()) {
    const last = ibkrLastRead();
    const age = last && last.at ? Math.floor((now.getTime() - new Date(last.at).getTime()) / 86400000) : null;
    const when = last && last.at ? day(new Date(last.at)) : '';
    if (!last) {
      add('Investments (optional)', 'ibkr', 'Interactive Brokers: connected', 'todo',
        'Its report is read with every daily update. To read it now: Refresh Investments.',
        { label: 'Refresh investments', fn: 'refreshInvestmentsNow' });
    } else if (!last.ok && !last.pending) {
      add('Investments (optional)', 'ibkr', 'Interactive Brokers: the last read failed (' + when + ')', 'error',
        String(last.error || 'unknown error'), { label: 'Connect IBKR', fn: 'openIbkrDialog' });
    } else if (age > IBKR_START_HERE_STALE_DAYS) {
      add('Investments (optional)', 'ibkr', 'Interactive Brokers: last read ' + age + ' days ago', 'warn',
        'It is read with every daily update. Check that the update runs, or read it now.',
        { label: 'Refresh investments', fn: 'refreshInvestmentsNow' });
    } else if (last.pending) {
      add('Investments (optional)', 'ibkr', 'Interactive Brokers: report on its way', 'done',
        'On ' + when + ' IBKR was still preparing it; the next update collects it.');
    } else if (last.period) {   // v1.1.80: a report of a few days — a missed day would be lost
      add('Investments (optional)', 'ibkr', 'Interactive Brokers: its report covers too few days', 'warn', String(last.period));
    } else {
      add('Investments (optional)', 'ibkr', 'Interactive Brokers: read on ' + when, 'done',
        'Its report up to ' + (last.to || when) + ' is in the Investment Ledger (' + last.rows + ' new row(s) in that read' +
        (last.unread ? '; ' + last.unread + ' not read, see Unrecognized' : '') + ').');
    }
    // v1.1.89: the token's expiry date, typed in Connect IBKR (IBKR's API doesn't give it)
    const token = ibkrTokenWarning(now);
    if (token) {
      add('Investments (optional)', 'ibkrToken', token.title, token.tone, token.text, { label: 'Connect IBKR', fn: 'openIbkrDialog' });
    } else if (!ibkrTokenExpires()) {
      add('Investments (optional)', 'ibkrToken', 'Interactive Brokers: add the token\'s expiry date', 'optional',
        'IBKR does not say when its token expires. Type the date IBKR shows next to the token in Connect IBKR, and you are ' +
        'reminded ' + IBKR_TOKEN_WARN_DAYS + ' days before.', { label: 'Connect IBKR', fn: 'openIbkrDialog' });
    }
  }
  const connectIbkr = () => {   // v1.1.161
    if (!isIbkrConnected()) add('Investments (optional)', 'ibkr', 'Interactive Brokers: not connected', 'optional',
      'If you have an account there, its report is read with every daily update. The token it needs can only read reports.',
      { label: 'Connect IBKR', fn: 'openIbkrDialog' });
  };
  const ledger = ss.getSheetByName(INVESTMENT_LEDGER_SHEET);
  const values = ledger ? readLedger(ledger) : [];
  if (!ledger || values.length < 2) {
    add('Investments (optional)', 'investments', 'Track your investments', 'optional',
      'HAPI: orders and dividends are read from its emails; start by pasting your positions from its screen. AFP Popular and BHD Fondos: their ' +
      'emailed statements are read by themselves. Any other fund or pension: 📊 Tracker › ➕ Add Balance or Deposit.',
      { label: 'Paste broker positions', fn: 'openPortfolioPasteDialog' });
    connectIbkr();
  } else {
    const rows = values.slice(1).filter(r => String(r[LG.ACCOUNT] || '').trim());
    const accounts = [...new Set(rows.map(r => String(r[LG.ACCOUNT]).trim()))];
    const positionAccounts = accounts.filter(a => rows.some(r => String(r[LG.ACCOUNT]).trim() === a && ['Snapshot', 'Buy', 'Sell'].indexOf(r[LG.TYPE]) !== -1));
    const hasSnapshot = a => rows.some(r => String(r[LG.ACCOUNT]).trim() === a && r[LG.TYPE] === 'Snapshot');
    // v1.1.80: an account read from IBKR's report starts with the report: from its opening, or from a Snapshot it wrote
    const fromReport = a => rows.some(r => String(r[LG.ACCOUNT]).trim() === a && String(r[LG.SOURCE]) === 'ibkr');
    if (!positionAccounts.length && !accounts.some(fromReport)) {
      add('Investments (optional)', 'snapshot', "Your broker's positions", 'todo',
        "Paste the broker's portfolio screen — the tracker turns it into a Snapshot (one row per ticker and the cash).",
        { label: 'Paste broker positions', fn: 'openPortfolioPasteDialog' });
    }
    positionAccounts.forEach(a => {
      if (!hasSnapshot(a)) {
        if (fromReport(a)) return;
        add('Investments (optional)', 'snapshot-' + a, a + ': positions', 'todo',
          "Orders are recorded, but positions need a Snapshot to start from — paste the broker's portfolio screen.",
          { label: 'Paste broker positions', fn: 'openPortfolioPasteDialog' });
        return;
      }
      const firstSnap = rows.filter(r => String(r[LG.ACCOUNT]).trim() === a && r[LG.TYPE] === 'Snapshot' && r[LG.DATE])
        .map(r => normalizeDateForCompare(r[LG.DATE])).sort()[0];
      const start = rows.filter(r => String(r[LG.ACCOUNT]).trim() === a && r[LG.TYPE] === 'Valuation' && r[LG.DATE])
        .map(r => normalizeDateForCompare(r[LG.DATE])).sort()[0];
      const fromStart = start && firstSnap && start < firstSnap;
      add('Investments (optional)', 'start-' + a, a + ': return measured from ' + (fromStart ? start : firstSnap || '—'), fromStart ? 'done' : 'todo',
        fromStart ? "From its value on that date, with every deposit since counted as money put in."
          : "It starts at the snapshot. To measure the year, add the account's value on its opening date (from the broker's statement) as a balance.",
        fromStart ? null : { label: 'Add a balance', fn: 'openValuationDialog' });
    });
    connectIbkr();
    // v1.1.196: the prices between runs. Without positions there is nothing to schedule
    if (holdingPriceRows(ss.getSheetByName(HOLDINGS_SHEET)).length) {
      const live = handlers.indexOf(LIVE_PRICES_HANDLER) !== -1;
      add('Investments (optional)', 'livePrices', live ? 'Prices updated every ' + LIVE_PRICES_MINUTES + ' minutes' : 'Prices only move with a run', live ? 'done' : 'warn',
        live ? 'Holdings says the time of each one. Stocks and ETFs can be some 20 minutes behind: Google gives them with that delay.' : 'Refresh Investments schedules them every ' + LIVE_PRICES_MINUTES + ' minutes.',
        live ? null : { label: 'Refresh Investments', fn: 'refreshInvestmentsNow' });
    }
    // v1.1.161: a price that looks like a split (Holdings sets it aside until the Split row is there)
    const splits = startHereSplitHints(ss);
    if (splits.length) {
      add('Investments (optional)', 'splitHint', splits.length + ' possible stock split(s)', 'warn', splits.slice(0, 5).join('; ') + '.',
        open('Open the Investment Ledger', 'Investment Ledger'));
    }
    // v1.1.161: sales the year's realized P/L leaves out — nothing to fix, so never a warning
    let noCost = 0;
    try { noCost = computeHoldings(values, { year: day(now).slice(0, 4) }).totals.salesBeforeSnapshotYtd; } catch (error) { noCost = 0; }
    if (noCost) {
      add('Investments (optional)', 'salesNoCost', noCost + ' sale(s) this year with no known cost', 'optional',
        'Made before the Snapshot, and nothing in the Investment Ledger says what they cost: Realized P/L leaves them out. Performance includes them if ' +
        'it starts before them.');
    }
    // v1.1.165: the savings accounts' minimum — asked for once, and a balance under it
    const savings = savingsAccounts();
    if (savings.length) {
      let usd = 0;
      try { usd = readDashboardRates(ss).USD; } catch (error) { usd = 0; }
      const last = computeHoldings(values, { year: day(now).slice(0, 4), savings: savings.map(a => a.account) }).savings;
      if (last.length && !savings.some(a => a.minimum > 0)) {
        add('Investments (optional)', 'savingsMinimum', 'Savings: the minimum you want to keep', 'optional',
          'Type it in US$ in the last column of Investment Accounts, for each savings account: Holdings shows whether the balance is under it, and this list warns you.',
          open('Open Investment Accounts', INVESTMENT_ACCOUNTS_SHEET));
      }
      last.forEach(v => {
        const min = (savings.filter(a => a.account.toLowerCase() === v.account.toLowerCase())[0] || {}).minimum || 0;
        const value = v.currency === 'DOP' ? (usd > 0 ? v.value / usd : 0) : v.value;
        if (!(min > 0) || (v.currency === 'DOP' && !(usd > 0)) || value >= min - 0.5) return;
        add('Investments (optional)', 'savings-' + v.account, v.account + ': US$' + Math.round(min - value).toLocaleString('en-US') + ' under your minimum', 'warn',
          'Its balance of ' + v.day + ' is US$' + Math.round(value).toLocaleString('en-US') + (v.currency === 'DOP' ? " at the Dashboard's rate" : '') + '; you keep US$' +
          Math.round(min).toLocaleString('en-US') + '. It is checked again with the next statement.', open('Open Holdings', 'Holdings'));
      });
    }
    const undated = rows.filter(r => !r[LG.DATE] && r[LG.TYPE]).length;
    if (undated) {
      add('Investments (optional)', 'undated', undated + ' ledger row(s) without a date', 'error',
        "They aren't counted anywhere until they have one (highlighted in red in the Investment Ledger).",
        open('Open the Investment Ledger', 'Investment Ledger'));
    }
    let noAmount = 0;
    try { noAmount = checkDepositNotices(values).missing.length; } catch (error) { noAmount = 0; }
    if (noAmount) {
      add('Investments (optional)', 'deposits', noAmount + ' deposit(s) without an amount', 'warn',
        'The broker confirmed them but its email has no amount — add each one as a deposit, or it counts as gain.',
        open('Open Unrecognized', 'Unrecognized'));
    }
    accounts.filter(a => positionAccounts.indexOf(a) === -1).forEach(a => {
      const latest = rows.filter(r => String(r[LG.ACCOUNT]).trim() === a && r[LG.TYPE] === 'Valuation' && r[LG.DATE])
        .map(r => normalizeDateForCompare(r[LG.DATE])).sort().pop();
      if (!latest) return;
      const age = daysBetween(latest, day(now));
      // v1.1.161: AFP Popular and BHD Fondos, whose emailed statements are read since v1.1.108
      const byItself = rows.some(r => String(r[LG.ACCOUNT]).trim() === a && String(r[LG.SOURCE]) === 'statement');
      const recent = byItself ? 'Read from its emailed statements.' : 'Recent enough. Add each new statement when it arrives.';
      const old = byItself ? age + ' days ago — its statements are read when they arrive. Look for the last one in Unrecognized, or add the balance by hand.'
        : age + ' days ago — add the latest statement.';
      add('Investments (optional)', 'balance-' + a, a + ': balance of ' + latest, age > START_HERE_STALE_BALANCE_DAYS ? 'warn' : 'done',
        age > START_HERE_STALE_BALANCE_DAYS ? old : recent,
        age > START_HERE_STALE_BALANCE_DAYS ? { label: 'Add a balance', fn: 'openValuationDialog' } : null);
    });
  }

  const counted = steps.filter(s => s.status !== 'optional');
  return { version: SCRIPT_VERSION, checkedAt: Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'),
    steps: steps, done: counted.filter(s => s.status === 'done').length, total: counted.length,
    problems: steps.filter(s => s.status === 'error').length };
}

/** v1.1.161: the positions whose Holdings price looks like a split, as the run's summary words them. */
function startHereSplitHints(ss) {
  try {
    const sheet = ss.getSheetByName(HOLDINGS_SHEET);
    if (!sheet || sheet.getLastRow() < 10 || sheet.getMaxColumns() < HC.sourceRaw) return [];
    const rows = sheet.getRange(1, 1, sheet.getLastRow(), HC.sourceRaw).getValues();
    return splitHintWarnings(rows.map(r => ({ ticker: r[HC.ticker - 1], account: r[HC.account - 1] })), rows.map(r => r[HC.sourceRaw - 1]));
  } catch (error) { return []; }
}

function startHereHtml() {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 14px 14px 24px; color: #1F2937; font-size: 13px; }
  h1 { font-size: 16px; margin: 0 0 4px; color: #1F3864; }
  .sub { color: #6B7280; font-size: 12px; margin-bottom: 10px; }
  .bar { height: 6px; background: #E5E7EB; border-radius: 3px; overflow: hidden; margin: 6px 0 4px; }
  .bar div { height: 100%; background: #0F766E; }
  h2 { font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: #6B7280; margin: 16px 0 6px; }
  .step { display: flex; gap: 9px; padding: 9px 0; border-bottom: 1px solid #F1F3F6; }
  .icon { width: 20px; flex: none; font-size: 15px; line-height: 18px; text-align: center; }
  .title { font-weight: 600; color: #111827; }
  .detail { color: #4B5563; margin-top: 2px; line-height: 1.4; }
  details { color: #4B5563; margin-top: 4px; line-height: 1.4; } summary { cursor: pointer; color: #0F766E; }
  ul { margin: 4px 0 0; padding-left: 16px; } li { margin: 2px 0; overflow-wrap: anywhere; }
  .error .title { color: #B91C1C; } .warn .title { color: #92400E; }
  button { margin-top: 6px; padding: 5px 10px; border: 1px solid #0F766E; background: #fff; color: #0F766E; border-radius: 5px;
    font-size: 12px; cursor: pointer; } button:hover { background: #E0F2F1; }
  .top { display: flex; justify-content: space-between; align-items: center; }
  .refresh { margin: 0; border-color: #D1D5DB; color: #374151; }
  .foot { margin-top: 18px; color: #6B7280; font-size: 12px; line-height: 1.5; }
  a { color: #1D4ED8; }
</style></head><body>
  <div class="top"><h1>📘 Start here</h1><button class="refresh" onclick="load()">↻ Check again</button></div>
  <div id="summary" class="sub">Checking your tracker…</div>
  <div class="bar"><div id="fill" style="width:0"></div></div>
  <div id="steps"></div>
  <div class="foot">Every step is checked against your sheet — nothing to tick by hand. Something breaks later? It shows up
    here again. The full guide: <a href="https://github.com/joaquinganan/agentic-fin-tracker/blob/main/docs/USER_GUIDE.md" target="_blank">USER_GUIDE</a>
    · <a href="https://github.com/joaquinganan/agentic-fin-tracker/blob/main/docs/GUIA.md" target="_blank">Guía en español</a>.</div>
<script>
  var ICONS = { done: '✅', todo: '⬜', warn: '⚠️', error: '❌', optional: '○' };
  var current = [];
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function render(r) {
    current = r.steps;
    document.getElementById('summary').textContent = r.done + ' of ' + r.total + ' done' +
      (r.problems ? ' · ' + r.problems + ' problem(s) to fix' : '') + ' · v' + r.version + ' · checked ' + r.checkedAt;
    document.getElementById('fill').style.width = (r.total ? Math.round(100 * r.done / r.total) : 0) + '%';
    var html = '', group = '';
    r.steps.forEach(function (s, i) {
      if (s.group !== group) { group = s.group; html += '<h2>' + esc(group) + '</h2>'; }
      html += '<div class="step ' + s.status + '"><div class="icon">' + ICONS[s.status] + '</div><div><div class="title">' + esc(s.title) +
        '</div><div class="detail">' + esc(s.detail) + '</div>' +
        (s.list && s.list.length ? '<details><summary>See them</summary><ul>' + s.list.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></details>' : '') +
        (s.action ? '<button onclick="act(' + i + ')">' + esc(s.action.label) + '</button>' : '') + '</div></div>';
    });
    document.getElementById('steps').innerHTML = html;
  }
  function fail(e) { document.getElementById('summary').textContent = 'Could not check: ' + e; }
  function load() {
    document.getElementById('summary').textContent = 'Checking your tracker…';
    google.script.run.withSuccessHandler(render).withFailureHandler(fail).startHereStatus();
  }
  function act(i) {
    var a = current[i] && current[i].action;
    if (!a) return;
    var run = google.script.run.withSuccessHandler(function () { setTimeout(load, 800); }).withFailureHandler(fail);
    if (a.fn === 'openSetupWizard') run.openSetupWizard();
    else if (a.fn === 'openDateRangeDialog') run.openDateRangeDialog();
    else if (a.fn === 'openValuationDialog') run.openValuationDialog();
    else if (a.fn === 'refreshInvestmentsNow') run.refreshInvestmentsNow();
    else if (a.fn === 'openSheetByName') run.openSheetByName(a.arg);
    else if (a.fn === 'openPortfolioPasteDialog') run.openPortfolioPasteDialog();
    else if (a.fn === 'openIbkrDialog') run.openIbkrDialog();
    else if (a.fn === 'sendDailySummaryNow') run.sendDailySummaryNow();
    else if (a.fn === 'setDisplaySizeWide') run.setDisplaySizeWide();
  }
  load();
</script></body></html>`;
}
