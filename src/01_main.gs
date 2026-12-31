/**
 * FINANCIAL TRACKER SYSTEM
 * Main Orchestrator
 * 
 * Purpose: Track all transactions from Gmail notifications
 * 
 * HOW TO USE:
 * 1. Copy all .gs files into Google Apps Script editor
 * 2. Run: onOpen()
 * 3. Click menu "📊 Tracker" > "Setup Wizard"
 * 4. Authorize Gmail & Sheets access
 * 5. Enter your financial data
 * 6. Monitor runs automatically
 */

// v1.1.12: was stuck at "1.0.0" since the very first version, never updated
// — logged at the start of every monitor/recategorize run (View > Logs) so
// it's possible to tell at a glance whether a specific run used the latest
// deployed code, instead of guessing after the fact. Bump this whenever you
// paste in an update.
const SCRIPT_VERSION = "1.1.202"; // bump on every release (v1.1.19 fixed it being stuck at 1.1.12)
// v1.1.4: renamed "Config" → "Configuration" and (below) "CustomRules" →
// "Custom Rules", to match the requested sheet naming/order and keep
// spacing/casing consistent with the rest of the English UI.
const CONFIG_SHEET = "Configuration";
const TRANSACTIONS_SHEET = "Transactions";
const CUSTOM_RULES_SHEET = "Custom Rules";

// ============================================
// MAIN ENTRY POINTS
// ============================================

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu("📊 Tracker")
    .addItem("📘 Start here", "openStartHere")   // v1.1.47
    .addSeparator()   // v1.1.161: in groups — emails and rows, sheets, investments, summary emails, settings. No submenus: the
    // guides and every message give an option's path in this menu
    .addItem("🔄 Monitor Gmail Now", "runGmailMonitor")
    .addItem("📅 Monitor by Date Range", "openDateRangeDialog")
    .addItem("🔁 Recategorize Saved Transactions", "recategorizeAllTransactionsPrompt")
    .addItem("✂️ Split Transaction", "openSplitDialog")   // v1.1.80
    .addSeparator()
    .addItem("📊 Dashboard", "openDashboard")
    .addItem("🏷️ Promotions", "openPromotions")   // v1.1.101
    .addSeparator()
    .addItem("📈 Refresh Investments", "refreshInvestmentsNow")
    .addItem("➕ Add Balance or Deposit", "openValuationDialog")
    .addItem("📋 Paste Broker Positions", "openPortfolioPasteDialog")   // v1.1.48
    .addItem("🔗 Connect IBKR", "openIbkrDialog")   // v1.1.80
    .addSeparator()
    .addItem("📬 Send Daily Summary Now", "sendDailySummaryNow")
    .addItem("🗓️ Send Monthly Summary Now", "sendMonthlySummaryNow")
    .addItem("🎆 Send Yearly Summary Now", "sendYearlySummaryNow")   // v1.1.202
    .addSeparator()
    .addItem("🔧 Setup Wizard", "openSetupWizard")
    .addSubMenu(ui.createMenu("🖥️ Display size")   // v1.1.124
      .addItem("FHD — 1920 wide", "setDisplaySizeFHD")
      .addItem("2K / 4K — 2560 wide", "setDisplaySizeWide"))
    .addItem("🙈 Show / Hide Settings Tabs", "toggleSettingsTabs")
    .addItem("⚙️ View Config", "viewConfig")
    .addSeparator()
    .addItem("🗑️ Reset System", "resetSystem")
    .addToUi();
  // v1.1.80: a run cut off at 6 minutes left its sheets protected (warning only) — removed once it is surely over
  removeRunProtections(RUN_PROTECTION_STALE_MS);
}

/**
 * Simple trigger — stamps the Dashboard's "Rates updated" cell whenever one
 * of the three exchange rates is edited (v1.1.19). v1.1.21: finds the cells
 * through their named ranges (RATE_USD / RATE_EUR / RATE_COP /
 * RATE_UPDATED) instead of fixed addresses, so a layout change can't break
 * it. Simple triggers run on their own; nothing to install.
 */
function onEdit(e) {
  // v1.1.54: a category typed in Bank Transfers or Incoming Transfers reaches Transactions (and so the Dashboard) at once
  try { onEditTransferCategory(e); } catch (err) { /* never surface an error from a convenience trigger */ }
  try {
    const range = e && e.range;
    if (!range || range.getSheet().getName() !== "Dashboard") return;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const overlaps = r => r && r.getSheet().getName() === "Dashboard" &&
      r.getRow() <= range.getLastRow() && range.getRow() <= r.getLastRow() &&
      r.getColumn() <= range.getLastColumn() && range.getColumn() <= r.getLastColumn();
    if (!["RATE_USD", "RATE_EUR", "RATE_COP"].some(name => overlaps(ss.getRangeByName(name)))) return;
    const stamp = ss.getRangeByName("RATE_UPDATED");
    if (stamp) stamp.setValue(new Date()).setNumberFormat(DASH_RATES_EDITED_FMT);   // v1.1.129
  } catch (err) {
    // never let a convenience trigger surface an error to the user
  }
}

/**
 * v1.1.19 (C2): runs `fn` only if no other run of this system is in
 * progress. Nothing used to prevent two runs at once (the 6 AM trigger and
 * a manual click, or a double click on Run now that the date-range dialog
 * closes immediately). Two runs both read the sheet before either wrote,
 * so both saved the same transactions, and two rebuildDerivedSheets()
 * interleaved their clear/write calls and corrupted Raw_<BANK> / Bank
 * Transfers. Apps Script releases the lock automatically when an execution
 * ends — including a hard timeout — so a crashed run can't leave it stuck.
 */
/**
 * v1.1.36: Apps Script kills a run at 6 minutes — mid-step, no finally, the progress toast left on screen and the
 * last steps never run. Reading emails (the slow part: one getPlainBody() per email) now stops RUN_READ_BUDGET_MS
 * after the action started, which leaves time to save, mark and run every cleanup step; the next run continues.
 */
const RUN_READ_BUDGET_MS = 3.5 * 60 * 1000;
// v1.1.43: no step starts after this — reported: a stopped run still ran every heavy step and hit the 6-minute limit
const RUN_STEPS_DEADLINE_MS = 5 * 60 * 1000;
// steps a stopped run leaves to the run that completes the range (the data is re-sorted, recategorized and refreshed there)
const DEFERRABLE_STEPS = ['sort', 'recategorize', 'investments'];
// v1.1.87: Apps Script's limit, and the time a step needs at least — it isn't started with less left (it would be cut off)
const RUN_LIMIT_MS = 6 * 60 * 1000;
const STEP_NEEDS_MS = { recategorize: 2 * 60 * 1000 };
let RUN_STARTED_AT = 0;
let runClock = () => Date.now();   // replaceable in tests

/**
 * v1.1.87: logs the time of each part of a step ("⏱ investments › live prices: 14 s"), like recategorize's. The 6 AM run
 * of Nov 16 spent 182 s in investments (70 s on Nov 4) and its log could not say where. v1.1.89: here, with the other
 * run helpers (investments, the run's styles and sheet order use it).
 */
function lapTimer(prefix) {
  let lap = Date.now();
  return name => { Logger.log('⏱ ' + prefix + ' › ' + name + ': ' + Math.round((Date.now() - lap) / 1000) + ' s'); lap = Date.now(); };
}

function withRunLock(fn, opts) {
  const lock = LockService.getScriptLock(), began = runClock(), free = lock.tryLock(1000);
  // v1.1.196: a turn of the live prices is over in seconds: waited for, or the 6 AM run could be skipped because of it
  if (!free && !(livePricesBusy() && lock.tryLock(LIVE_PRICES_WAIT_MS))) {
    Logger.log("Another run is in progress — skipped.");
    // v1.1.188: opts.busy — what to say instead; '' when a window is open and says it itself (an alert could close it)
    const busy = opts && opts.busy !== undefined ? opts.busy : "⏳ Another run is already in progress. Wait for its summary before starting a new one.";
    if (busy) safeAlert(busy);
    return undefined;
  }
  RUN_STARTED_AT = began;        // v1.1.36; v1.1.197: from before the wait, which Apps Script counts in its 6 minutes
  if (!free) Logger.log('💹 Waited ' + Math.round((runClock() - began) / 1000) + ' s for the live prices');
  RUN_LOCK_ALERTS = [];          // v1.1.77
  const guarded = !!(opts && opts.protect);   // v1.1.80
  try {
    if (guarded) protectSheetsForRun();
    return fn();
  } finally {
    if (guarded) unprotectSheetsAfterRun();
    if (PROGRESS_TOAST_OPEN) safeToast("Finished.", "📊 Financial Tracker", 3);   // v1.1.33
    lock.releaseLock();
    const alerts = RUN_LOCK_ALERTS;
    RUN_LOCK_ALERTS = null;
    alerts.forEach(message => safeAlert(message, true));
  }
}

/**
 * v1.1.188: a window that saves what you type stays open until it is saved. It closed 1.5 s after the button, and when another run
 * held the run lock everything typed was gone. Now the button makes two calls: this one, short, only saves → { ok, message }
 * (not saved: the window shows the message and the button works again); the second updates the sheets with the window closed.
 */
function saveFromWindow(fn) {
  const saved = withRunLock(() => {
    try { return fn(); } catch (error) {
      Logger.log('Not saved from its window: ' + error);
      return { ok: false, message: 'Could not save: ' + error };
    }
  }, { busy: '' });
  return saved || { ok: false, message: 'Another run is in progress, so nothing was saved yet. Keep this window open and press the button again in a couple of minutes.' };
}
/** The page side of it: `saveFirst(saved, fail).<function that saves>(input)`; `saved` starts the second call. */
const SAVE_FIRST_JS = `
  function saveFirst(saved, fail) {
    return google.script.run.withSuccessHandler(function (r) {
      if (!r || !r.ok) { fail(r && r.message ? r.message : 'Not saved.'); return; }
      saved(r);
      setTimeout(function () { google.script.host.close(); }, 1500);
    }).withFailureHandler(function (e) {
      fail('Google did not answer (' + e + '). It may be saved already: press the button again, it is never saved twice.');
    });
  }
`;

/**
 * v1.1.80 (requested): the sheets where an edit during a run loses or misplaces data are protected while it runs:
 * rows typed in Bank Transfers / Incoming Transfers after the run imported them are wiped when it rebuilds those
 * sheets, a row inserted or deleted in Transactions shifts the rows it writes categories to by number, and a row typed
 * at the end of the Investment Ledger can be overwritten by the rows the run adds. Only those four: protecting every
 * sheet the run rewrites, one by one, was slow (reported), and an edit in a Raw_ sheet, the Dashboard or Holdings is
 * lost with or without a run (they are rebuilt). An owner can always edit a protected sheet, so it is WARNING-ONLY:
 * Sheets asks before an edit (to confirm in the real sheet that the owner gets the warning too). Only protections
 * marked as the tracker's are ever changed or removed; a sheet you protected yourself is skipped. The run removes the
 * protections it made directly (no going through the sheets). A run cut off at 6 minutes leaves its protection: the
 * next run removes it (it holds the lock, so no run of ours is on), and opening the sheet removes one older than
 * RUN_PROTECTION_STALE_MS.
 */
const RUN_PROTECTION_MARK = 'Financial Tracker is updating this sheet';
const RUN_PROTECTION_STALE_MS = 7 * 60 * 1000;   // Apps Script stops a run at 6 minutes
// a function: INCOMING_SHEET and INVESTMENT_LEDGER_SHEET are defined in files loaded after this one
// v1.1.193: and Investment Years, where you type a rate or reopen a year
function runProtectedSheets() { return [TRANSACTIONS_SHEET, 'Bank Transfers', INCOMING_SHEET, INVESTMENT_LEDGER_SHEET, YEARS_SHEET]; }
let RUN_PROTECTIONS = [];
function isRunProtectionOfOurs(p) { return String(p.getDescription() || '').indexOf(RUN_PROTECTION_MARK) === 0; }
function protectSheetsForRun() {
  const started = Date.now();
  RUN_PROTECTIONS = [];
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const description = RUN_PROTECTION_MARK + ' — edits now may be lost; wait for it to finish · ' + new Date().toISOString();
    runProtectedSheets().forEach(name => {
      const sheet = ss.getSheetByName(name);
      if (!sheet) return;
      let yours = false;
      sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(p => {
        if (isRunProtectionOfOurs(p)) p.remove();   // left by a run that is over: this one holds the lock
        else yours = true;
      });
      if (yours) return;                           // a protection of yours: left alone
      RUN_PROTECTIONS.push(sheet.protect().setDescription(description).setWarningOnly(true));
    });
  } catch (error) { Logger.log('Could not protect the sheets for the run: ' + error); }   // never stops a run
  Logger.log('⏱ protect: ' + Math.round((Date.now() - started) / 1000) + ' s');
}
function unprotectSheetsAfterRun() {
  const started = Date.now();
  RUN_PROTECTIONS.forEach(p => { try { p.remove(); } catch (error) { Logger.log('Could not remove the run protection: ' + error); } });
  RUN_PROTECTIONS = [];
  Logger.log('⏱ unprotect: ' + Math.round((Date.now() - started) / 1000) + ' s');
}
/** On opening the sheet: the tracker's run protections older than `minAgeMs` (a run cut off at 6 minutes) are removed. */
function removeRunProtections(minAgeMs) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    runProtectedSheets().forEach(name => {
      const sheet = ss.getSheetByName(name);
      if (!sheet) return;
      sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(p => {
        if (!isRunProtectionOfOurs(p)) return;
        const at = Date.parse((String(p.getDescription()).match(/· (\S+)$/) || [])[1] || '');
        if (minAgeMs && isFinite(at) && Date.now() - at < minAgeMs) return;
        p.remove();
      });
    });
  } catch (error) { Logger.log('Could not remove the run protection: ' + error); }
}

/**
 * v1.1.77: an alert waits until someone closes it, and one shown inside withRunLock() kept the run lock that whole
 * time. Reported: the "✅ Done" of a manual Recategorize was closed minutes later and Executions showed the run as
 * "Timed Out" at 6 minutes, its work long finished; a 6 AM run in that window would have been skipped ("Another run
 * is in progress"). Alerts raised inside the lock are now kept here and shown after the lock is released.
 */
let RUN_LOCK_ALERTS = null;

// v1.1.78: the Setup Wizard takes several credit cards per bank (one row each, "+ Another <BANK> card")
const MAX_CARDS_PER_BANK = 4;

/**
 * v1.1.19 (M11): config for an entry point, or null after telling the user
 * why. A broken banksToTrack value used to surface as the misleading "Setup
 * not completed".
 */
function requireConfig() {
  const config = getConfig();
  if (!config) {
    safeAlert("❌ Setup not completed. Please run Setup Wizard first.");
    return null;
  }
  if (config.configError) {
    safeAlert("❌ " + config.configError);
    return null;
  }
  return config;
}

function openSetupWizard() {
  // v1.1.19 (M11): opens pre-filled with the current Configuration. Values are
  // passed as JSON ('<' escaped) and set from script, never pasted into the HTML.
  // v1.1.24: no personal values are written in this file any more — a first run
  // suggests the email of the Google account opening the wizard and leaves every
  // other field empty (placeholders are neutral). New: DOP salaries can have
  // ARS/SFS, AFP and ISR calculated automatically from the DR payroll rules
  // (see computeDrPayroll()), with a live preview; and the daily summary email
  // is configured here.
  const existing = getConfig();
  let defaultEmail = '';
  try { defaultEmail = Session.getActiveUser().getEmail() || ''; } catch (e) { defaultEmail = ''; }
  const prefill = existing ? {
    email: existing.email, incomeCurrency: existing.incomeCurrency, monthlyIncome: existing.monthlyIncome,
    deductionMode: existing.deductionMode, ARS: existing.deductions.ARS, AFP: existing.deductions.AFP,
    taxRate: existing.deductions.taxRate, ISR: existing.deductions.ISR,
    banksToTrack: existing.banksToTrack || {}, holderName: existing.holderName,   // v1.1.192
    notifyEnabled: existing.notifyEnabled, notifyMonthly: existing.notifyMonthly, notifyYearly: existing.notifyYearly, notifyEmail: existing.notifyEmail,
    notifyHour: existing.notifyHour, notifySections: existing.notifySections, usualPerYear: existing.usualPerYear,   // v1.1.201
    otherIncomes: existing.otherIncomes, otherDeductions: existing.otherDeductions,   // v1.1.59
    cards: (existing.cards || []).concat(existing.untickedCards || [])   // v1.1.188
  } : { email: defaultEmail };
  const hasPdfPassword = !!pdfPassword();   // v1.1.97: the window is told only whether there is one, never the password
  // v1.1.27: card catalogue for the "Credit Cards" section (public product facts only)
  // v1.1.60: one checkbox per bank the tracker reads, from the one list of banks
  const bankBoxesHtml = BANK_ORDER.map(b => '<div class="checkbox-item"><input type="checkbox" id="bank_' + b.toLowerCase() +
    '" checked onchange="renderCards()"><label for="bank_' + b.toLowerCase() + '">' + BANK_PATTERNS[b].name + '</label></div>').join('\n            ');
  const catalogJson = JSON.stringify(Object.keys(CARD_PRODUCTS).map(id =>
    ({ id: id, bank: CARD_PRODUCTS[id].bank, name: CARD_PRODUCTS[id].name }))).replace(/</g, '\\u003c');
  const prefillJson = JSON.stringify(prefill).replace(/</g, '\\u003c');
  const html = HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        /* v1.1.59: other incomes / deductions as lines */
        .line { display: flex; gap: 6px; margin-bottom: 6px; align-items: center; }
        .line .lineLabel { flex: 2; } .line .lineAmount { flex: 1.2; } .line .lineCur { flex: 0 0 76px; }
        .lineRemove { flex: 0 0 34px; align-self: stretch; border: 1px solid #D1D5DB; background: #fff; border-radius: 6px; cursor: pointer; color: #6B7280; }
        .lineRemove:hover { color: #B91C1C; border-color: #B91C1C; }
        .lineAdd { background: none; border: none; color: #1D4ED8; cursor: pointer; padding: 2px 0; font-size: 13px; }
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px;
        }
        .container { background: white; border-radius: 12px; box-shadow: 0 20px 60px rgba(0,0,0,0.3);
          max-width: 600px; width: 100%; padding: 36px; }
        .header { text-align: center; margin-bottom: 24px; }
        .header h1 { font-size: 26px; color: #333; margin-bottom: 8px; }
        .header p { color: #666; font-size: 14px; }
        .form-group { margin-bottom: 16px; }
        label { display: block; margin-bottom: 6px; color: #333; font-weight: 600; font-size: 14px; }
        input, select { width: 100%; padding: 11px; border: 2px solid #e0e0e0; border-radius: 8px;
          font-size: 14px; transition: border-color 0.3s; }
        input:focus, select:focus { outline: none; border-color: #667eea; }
        .row { display: grid; grid-template-columns: 1fr 1fr; gap: 15px; }
        .section-title { font-size: 16px; font-weight: 700; color: #333; margin-top: 22px; margin-bottom: 14px;
          border-bottom: 2px solid #667eea; padding-bottom: 8px; }
        .checkbox-group { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
        .checkbox-item { display: flex; align-items: center; gap: 8px; }
        .checkbox-item input { width: auto; margin: 0; }
        .checkbox-item label { margin-bottom: 0; font-weight: 500; }
        .radio-group { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; }
        .hint { color: #777; font-size: 12px; margin-top: 6px; line-height: 1.4; }
        .calc { width: 100%; border-collapse: collapse; font-size: 14px; margin-top: 4px; }
        .calc td { padding: 6px 4px; border-bottom: 1px solid #eee; }
        .calc td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
        .box { background: #f6f7fb; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; }
        .buttons { display: flex; gap: 10px; margin-top: 26px; }
        button { flex: 1; padding: 14px; border: none; border-radius: 8px; font-size: 15px; font-weight: 600;
          cursor: pointer; transition: all 0.3s; }
        .btn-primary { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; }
        .btn-primary:hover { transform: translateY(-2px); box-shadow: 0 10px 20px rgba(102, 126, 234, 0.3); }
        .btn-secondary { background: #f0f0f0; color: #333; }
        .btn-secondary:hover { background: #e0e0e0; }
        .status { text-align: center; margin-top: 20px; padding: 15px; border-radius: 8px; display: none; }
        .status.success { background: #d4edda; color: #155724; display: block; }
        .status.error { background: #f8d7da; color: #721c24; display: block; }
        .status.info { background: #eaf1fe; color: #1d4ed8; display: block; }
        .card-row { display: grid; grid-template-columns: 84px 1fr 96px 96px; gap: 8px; align-items: center; margin-bottom: 8px; }
        .card-row .card-bank { font-weight: 700; font-size: 13px; color: #333; }
        .card-row .c-other { grid-column: 1 / -1; display: none; grid-template-columns: 84px 1fr 120px; gap: 8px; align-items: center; }
        .card-head { display: grid; grid-template-columns: 84px 1fr 96px 96px; gap: 8px; margin-bottom: 4px;
          font-size: 11px; font-weight: 600; color: #777; text-transform: uppercase; letter-spacing: .4px; }
        .c-other .c-label { font-size: 12px; color: #777; }
        .card-row input, .card-row select { padding: 9px; }
        .card-group { margin-bottom: 10px; }
        .c-add { display: inline-block; margin: -2px 0 0 92px; font-size: 12px; color: #4472C4; cursor: pointer; text-decoration: underline; }
        button:disabled { opacity: 0.6; cursor: default; transform: none; }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1>💰 Financial Tracker Setup</h1>
          <p>Configure your transaction tracking system</p>
        </div>
        <form id="setupForm">
          <div class="form-group">
            <label>📧 Email Address</label>
            <input type="email" id="email" placeholder="you@example.com" required>
          </div>
          <div class="row">
            <div class="form-group">
              <label>💱 Income Currency</label>
              <select id="incomeCurrency" onchange="refresh()">
                <option value="USD">USD</option>
                <option value="DOP">DOP</option>
              </select>
            </div>
            <div class="form-group">
              <label>💵 Monthly Gross Salary (<span class="curLabel">USD</span>)</label>
              <input type="number" id="monthlyIncome" placeholder="0.00" step="0.01" min="0" required oninput="refresh()">
            </div>
          </div>

          <div class="form-group">
            <label>➕ Other Monthly Income</label>
            <div id="incomeLines"></div>
            <button type="button" class="lineAdd" onclick="addLine('income')">+ Add another income</button>
          </div>
          <div class="hint" style="margin:-6px 0 4px">Freelance work, rent you receive, etc. — each in its own currency. Added in full to your net income, no deductions.</div>

          <div class="section-title">📊 Monthly Deductions</div>
          <div id="dopModeGroup" class="radio-group">
            <div class="checkbox-item">
              <input type="radio" name="dedMode" id="dedAuto" value="auto" checked onchange="refresh()">
              <label for="dedAuto">Calculate ARS, AFP and ISR automatically (Dominican payroll rules)</label>
            </div>
            <div class="checkbox-item">
              <input type="radio" name="dedMode" id="dedManual" value="manual" onchange="refresh()">
              <label for="dedManual">Enter them myself</label>
            </div>
          </div>
          <div id="autoBox" class="box">
            <div id="autoPreview" class="hint">Enter your monthly gross salary to see the calculation.</div>
          </div>
          <div id="manualBox">
            <div class="row">
              <div class="form-group">
                <label>ARS (<span class="curLabel">USD</span> / month)</label>
                <input type="number" id="arsAmount" placeholder="0.00" step="0.01" min="0">
              </div>
              <div class="form-group">
                <label>AFP (<span class="curLabel">USD</span> / month)</label>
                <input type="number" id="afpAmount" placeholder="0.00" step="0.01" min="0">
              </div>
            </div>
            <div class="form-group" id="taxRateGroup">
              <label>Income Tax Rate (%)</label>
              <input type="number" id="taxRate" placeholder="0" step="0.01" min="0" max="100">
            </div>
            <div class="form-group" id="isrGroup">
              <label>ISR — Impuesto Sobre la Renta (RD$ / month)</label>
              <input type="number" id="isrAmount" placeholder="0.00" step="0.01" min="0">
            </div>
          </div>
          <div class="form-group" style="margin-top:10px">
            <label>➖ Other Monthly Deductions</label>
            <div id="deductionLines"></div>
            <button type="button" class="lineAdd" onclick="addLine('deduction')">+ Add a deduction</button>
          </div>
          <div class="hint" style="margin:-6px 0 4px">Anything else taken from your pay — a loan installment, a cooperative, insurance — each in its own currency. Subtracted from your net income.</div>

          <div class="section-title">🏦 Banks to Track</div>
          <div class="checkbox-group">
            ${bankBoxesHtml}
          </div>
          <div class="form-group">
            <label for="holderName">Your full name, as your banks write it (optional)</label>
            <input type="text" id="holderName" maxlength="80" placeholder="First names and surnames">
            <div class="hint">Needed with Banreservas: it emails the same receipt to who sends the money and to who receives it, and only
              the name tells which one you are. Without it, every receipt counts as money you sent.</div>
          </div>

          <div class="section-title">💳 Credit Cards</div>
          <div class="hint" style="margin:-4px 0 10px">The credit cards you have with each bank (if any), and the day each statement
            closes and the day payment is due. They feed the Dashboard's card table and the cashback tips.
            More than one card from a bank: "+ Another card". To remove one, pick "No credit card".</div>
          <div id="cardsBox"></div>
          <div class="hint" id="untickedCards"></div>

          <div class="section-title">🔐 PDF Statements</div>
          <div class="form-group">
            <label for="pdfPassword">Password of your PDF statements (optional)</label>
            <input type="password" id="pdfPassword" maxlength="100" autocomplete="new-password" placeholder="${hasPdfPassword ? 'A password is saved — leave empty to keep it' : 'Your cédula, digits only'}">
            <div class="hint">Some banks (BDI, BHD, Popular) send statements locked with your cédula. Kept in your own private
              script properties, never in a sheet or an email: only your Google account can read it.</div>
            ${hasPdfPassword ? '<div class="checkbox-item" style="margin-top:8px"><input type="checkbox" id="pdfPasswordRemove"><label for="pdfPasswordRemove">Delete the saved password</label></div>' : ''}
          </div>

          <div class="section-title">📈 Usual Month</div>
          <div class="checkbox-item">
            <input type="checkbox" id="usualPerYear">
            <label for="usualPerYear">Start it over each January</label>
          </div>
          <div class="hint" style="margin-bottom:12px">The Dashboard and the emails compare your spending with the average of the other months of the year.
            From January to March, the last months of the year before complete it. Ticked, only the new year counts: nothing to compare with in
            January, one month in February. From April on it is the same. You can change it at any time.</div>

          <div class="section-title">📬 Summary Emails</div>
          <div class="checkbox-item" style="margin-bottom:8px">
            <input type="checkbox" id="notifyEnabled" onchange="refresh()">
            <label for="notifyEnabled">Daily — a summary of the previous day, every morning</label>
          </div>
          <div class="checkbox-item" style="margin-bottom:8px">
            <input type="checkbox" id="notifyMonthly" onchange="refresh()">
            <label for="notifyMonthly">Monthly — the previous month, on the 1st</label>
          </div>
          <div class="checkbox-item" style="margin-bottom:12px">
            <input type="checkbox" id="notifyYearly" onchange="refresh()">
            <label for="notifyYearly">Yearly — the previous year, on January ${YEARLY_SEND_DAY}</label>
          </div>
          <div id="notifyBox">
            <div class="row">
              <div class="form-group">
                <label>Send to</label>
                <input type="email" id="notifyEmail" placeholder="Same as the email above">
              </div>
              <div class="form-group">
                <label>Around</label>
                <select id="notifyHour">
                  <option value="7">7:00 AM</option>
                  <option value="8" selected>8:00 AM</option>
                  <option value="9">9:00 AM</option>
                  <option value="10">10:00 AM</option>
                </select>
              </div>
            </div>
            <div id="dailySections">
            <label>The daily email includes</label>
            <div class="checkbox-group">
              <div class="checkbox-item"><input type="checkbox" id="sec_totals" checked><label for="sec_totals">Yesterday's total &amp; top purchases</label></div>
              <div class="checkbox-item"><input type="checkbox" id="sec_vsAverage" checked><label for="sec_vsAverage">Comparison with a typical day and your usual month</label></div>
              <div class="checkbox-item"><input type="checkbox" id="sec_transfers" checked><label for="sec_transfers">Transfers to review</label></div>
              <div class="checkbox-item"><input type="checkbox" id="sec_recommendations" checked><label for="sec_recommendations">Recommendations &amp; feedback</label></div>
              <div class="checkbox-item"><input type="checkbox" id="sec_cashback" checked><label for="sec_cashback">Card &amp; cashback tips</label></div>
              <div class="checkbox-item"><input type="checkbox" id="sec_investments" checked><label for="sec_investments">Investments</label></div>
            </div>
            </div>
            <div class="hint">Sent from your own Gmail account after the morning update, with links to this spreadsheet.
              The monthly email covers the whole previous calendar month. The yearly one waits for
              the statements of December, which arrive until the middle of January.</div>
          </div>

          <div class="buttons">
            <button type="submit" class="btn-primary" id="saveBtn">✅ Save Configuration</button>
            <button type="button" class="btn-secondary" onclick="google.script.host.close()">Cancel</button>
          </div>
          <div id="status" class="status"></div>
        </form>
      </div>
      <script>${SAVE_FIRST_JS}
        const SECTIONS = ['totals', 'vsAverage', 'transfers', 'recommendations', 'cashback', 'investments'];
        function el(id) { return document.getElementById(id); }
        function show(id, on) { el(id).style.display = on ? '' : 'none'; }
        function num(id) { return parseFloat(el(id).value) || 0; }
        function mode() {
          if (el('incomeCurrency').value !== 'DOP') return 'manual';
          return el('dedManual').checked ? 'manual' : 'auto';
        }
        function esc(t) {
          return String(t).replace(/[&<>"]/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
        }
        function money(n) {
          return 'RD$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        }
        let previewTimer = null;
        function refresh() {
          const cur = el('incomeCurrency').value;
          const dop = cur === 'DOP';
          document.querySelectorAll('.curLabel').forEach(function(x) { x.textContent = cur; });
          show('dopModeGroup', dop);
          show('autoBox', dop && mode() === 'auto');
          show('manualBox', mode() === 'manual');
          show('taxRateGroup', !dop);
          show('isrGroup', dop);
          show('notifyBox', el('notifyEnabled').checked || el('notifyMonthly').checked || el('notifyYearly').checked);
          show('dailySections', el('notifyEnabled').checked);
          if (dop && mode() === 'auto') { clearTimeout(previewTimer); previewTimer = setTimeout(preview, 350); }
        }
        function preview() {
          const gross = num('monthlyIncome');
          if (!(gross > 0)) { el('autoPreview').textContent = 'Enter your monthly gross salary to see the calculation.'; return; }
          google.script.run
            .withSuccessHandler(function(r) {
              const line = function(a, b) { return '<tr><td>' + a + '</td><td>' + b + '</td></tr>'; };
              el('autoPreview').innerHTML = '<table class="calc">' +
                line('ARS / SFS (3.04%)', money(r.sfs)) + line('AFP (2.87%)', money(r.afp)) +
                line('ISR (DGII scale ' + r.year + ')', money(r.isr)) +
                line('<b>Net monthly salary</b>', '<b>' + money(r.net) + '</b>') + '</table>' +
                '<div class="hint">' + (r.stale ? '⚠️ Using the ' + r.year + ' scale — update it when DGII publishes the new one. ' : '') +
                'Sources: ' + esc(r.sources) + '. Not included: dependents or other deductions.</div>';
            })
            .withFailureHandler(function(e) { el('autoPreview').textContent = '❌ ' + e; })
            .previewDrPayroll(gross);
        }

        const CATALOG = ${catalogJson};
        const BANKS = ${JSON.stringify(BANK_ORDER)};   // v1.1.60
        const MAX_CARDS_PER_BANK = ${MAX_CARDS_PER_BANK};   // v1.1.78
        function cardRows() { return Array.prototype.slice.call(document.querySelectorAll('.card-row')); }
        function readCards() {
          return cardRows().map(function(r) {
            const q = function(c) { return r.querySelector(c); };
            return { bank: r.getAttribute('data-bank'), product: q('.c-product').value,
              closeDay: parseInt(q('.c-close').value, 10) || null, dueDay: parseInt(q('.c-due').value, 10) || null,
              name: q('.c-name').value.trim(), cashback: parseFloat(q('.c-cashback').value) || 0 };
          });
        }
        // v1.1.78: several cards per bank. Each card fills the next row of its bank; a row is added when needed.
        function applyCards(list) {
          const used = {};
          (list || []).forEach(function(c) {
            if (!c || !c.product || c.product === 'none') return;
            const rows = bankCardRows(c.bank);
            const r = rows[used[c.bank] || 0] || addCardRow(c.bank);
            if (!r) return;
            used[c.bank] = (used[c.bank] || 0) + 1;
            const q = function(x) { return r.querySelector(x); };
            q('.c-product').value = c.product;
            if (c.closeDay) q('.c-close').value = c.closeDay;
            if (c.dueDay) q('.c-due').value = c.dueDay;
            if (c.name) q('.c-name').value = c.name;
            if (c.cashback) q('.c-cashback').value = c.cashback;
            refreshCardRow(q('.c-product'));
          });
        }
        function bankCardRows(bank) {
          return cardRows().filter(function(r) { return r.getAttribute('data-bank') === bank; });
        }
        function cardRowHtml(b, first) {
          const opts = ['<option value="none">No credit card</option>']
            .concat(CATALOG.filter(function(c) { return c.bank === b; })
              .map(function(c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }))
            .concat(['<option value="other">Other card…</option>']).join('');
          return '<div class="card-row" data-bank="' + b + '"><div class="card-bank">' + (first ? b : '') + '</div>' +
            '<select class="c-product" onchange="refreshCardRow(this)">' + opts + '</select>' +
            '<input class="c-close" type="number" min="1" max="31" placeholder="Closes (day)" title="Statement closes (day of month)">' +
            '<input class="c-due" type="number" min="1" max="31" placeholder="Due (day)" title="Payment due (day of month)">' +
            '<div class="c-other"><span class="c-label">↳ name / %</span><input class="c-name" placeholder="Card name" title="Card name">' +
            '<input class="c-cashback" type="number" min="0" max="100" step="0.1" placeholder="% cashback" title="% cashback"></div></div>';
        }
        function addCardRow(bank) {
          const group = document.querySelector('.card-group[data-bank="' + bank + '"]');
          if (!group || bankCardRows(bank).length >= MAX_CARDS_PER_BANK) return null;
          const box = document.createElement('div');
          box.innerHTML = cardRowHtml(bank, false);
          const row = box.firstChild;
          group.insertBefore(row, group.querySelector('.c-add'));
          refreshCardRow(row.querySelector('.c-product'));
          return row;
        }
        function refreshCardRow(sel) {
          const r = sel.parentNode;
          const has = sel.value !== 'none';
          r.querySelector('.c-close').style.visibility = has ? 'visible' : 'hidden';
          r.querySelector('.c-due').style.visibility = has ? 'visible' : 'hidden';
          r.querySelector('.c-other').style.display = sel.value === 'other' ? 'grid' : 'none';
          // v1.1.78: "+ Another card" once every row of the bank has a card, up to MAX_CARDS_PER_BANK
          const bank = r.getAttribute('data-bank');
          const link = document.querySelector('.c-add[data-bank="' + bank + '"]');
          const rows = bankCardRows(bank);
          if (link) link.style.display = rows.length < MAX_CARDS_PER_BANK &&
            rows.every(function(x) { return x.querySelector('.c-product').value !== 'none'; }) ? 'inline-block' : 'none';
        }
        // v1.1.188: the cards of the banks not ticked, so that ticking one again brings them back
        let UNTICKED_CARDS = [];
        function renderCards() {
          const keep = readCards().concat(UNTICKED_CARDS);
          UNTICKED_CARDS = keep.filter(function(c) { const box = el('bank_' + String(c.bank).toLowerCase()); return c.product !== 'none' && !(box && box.checked); });
          let html = '';
          BANKS.forEach(function(b) {
            if (!el('bank_' + b.toLowerCase()).checked) return;
            html += '<div class="card-group" data-bank="' + b + '">' + cardRowHtml(b, true) +
              '<a class="c-add" data-bank="' + b + '">+ Another ' + b + ' card</a></div>';
          });
          el('cardsBox').innerHTML = html
            ? '<div class="card-head"><div>Bank</div><div>Card</div><div>Closes (day)</div><div>Due (day)</div></div>' + html
            : '<div class="hint">Select a bank above to add its card.</div>';
          cardRows().forEach(function(r) { refreshCardRow(r.querySelector('.c-product')); });
          applyCards(keep);
          const banks = UNTICKED_CARDS.map(function(c) { return c.bank; }).filter(function(b, i, all) { return all.indexOf(b) === i; });
          el('untickedCards').textContent = banks.length ? 'Kept until you tick the bank again: the cards of ' + banks.join(', ') + '.' : '';
        }
        el('cardsBox').addEventListener('click', function(e) {
          const t = e.target;
          if (t && t.className === 'c-add') { e.preventDefault(); addCardRow(t.getAttribute('data-bank')); }
        });

        // v1.1.59: other incomes / deductions as lines
        function addLine(kind, item) {
          const box = el(kind === 'income' ? 'incomeLines' : 'deductionLines');
          if (box.children.length >= 10) return;
          const row = document.createElement('div');
          row.className = 'line';
          row.innerHTML = '<input class="lineLabel" maxlength="40">' +
            '<input type="number" class="lineAmount" placeholder="0.00" step="0.01" min="0">' +
            '<select class="lineCur"><option value="DOP">DOP</option><option value="USD">USD</option><option value="EUR">EUR</option></select>' +
            '<button type="button" class="lineRemove" title="Remove" onclick="removeLine(this)">✕</button>';
          box.appendChild(row);
          row.querySelector('.lineLabel').placeholder = kind === 'income' ? 'Source (optional)' : 'What (optional)';
          if (item) {
            row.querySelector('.lineLabel').value = item.label || '';
            row.querySelector('.lineAmount').value = item.amount;
            row.querySelector('.lineCur').value = item.currency || 'DOP';
          }
        }
        function removeLine(btn) {
          const row = btn.parentNode, box = row.parentNode;
          box.removeChild(row);
          if (!box.children.length) addLine(box.id === 'incomeLines' ? 'income' : 'deduction');
        }
        function lines(kind) {
          const rows = el(kind === 'income' ? 'incomeLines' : 'deductionLines').children;
          return Array.prototype.map.call(rows, function (row) {
            return { label: row.querySelector('.lineLabel').value.trim(), amount: parseFloat(row.querySelector('.lineAmount').value),
              currency: row.querySelector('.lineCur').value };
          }).filter(function (x) { return x.amount > 0; });
        }
        const EXISTING = ${prefillJson};
        (function prefill() {
          const setVal = function(id, v) { if (v !== undefined && v !== null && v !== '') el(id).value = v; };
          setVal('email', EXISTING.email);
          setVal('holderName', EXISTING.holderName);
          setVal('incomeCurrency', EXISTING.incomeCurrency);
          setVal('monthlyIncome', EXISTING.monthlyIncome);
          (EXISTING.otherIncomes || []).forEach(function (x) { addLine('income', x); });
          (EXISTING.otherDeductions || []).forEach(function (x) { addLine('deduction', x); });
          if (!el('incomeLines').children.length) addLine('income');
          if (!el('deductionLines').children.length) addLine('deduction');
          if (EXISTING.deductionMode === 'manual') el('dedManual').checked = true;
          if (EXISTING.deductionMode !== 'auto' || EXISTING.incomeCurrency !== 'DOP') {
            setVal('arsAmount', EXISTING.ARS);
            setVal('afpAmount', EXISTING.AFP);
            setVal('taxRate', EXISTING.taxRate);
            setVal('isrAmount', EXISTING.ISR);
          }
          if (EXISTING.banksToTrack) {
            // v1.1.60: a bank added since the setup was saved starts unticked — saving doesn't turn on banks you don't use
            BANKS.forEach(function(b) { el('bank_' + b.toLowerCase()).checked = !!EXISTING.banksToTrack[b]; });
          }
          el('notifyEnabled').checked = !!EXISTING.notifyEnabled;
          el('notifyMonthly').checked = !!EXISTING.notifyMonthly;
          el('notifyYearly').checked = !!EXISTING.notifyYearly;   // v1.1.202
          el('usualPerYear').checked = !!EXISTING.usualPerYear;   // v1.1.201
          if (EXISTING.notifyEmail && EXISTING.notifyEmail !== EXISTING.email) setVal('notifyEmail', EXISTING.notifyEmail);
          setVal('notifyHour', EXISTING.notifyHour);
          if (EXISTING.notifySections) {
            SECTIONS.forEach(function(k) { if (k in EXISTING.notifySections) el('sec_' + k).checked = !!EXISTING.notifySections[k]; });
          }
          UNTICKED_CARDS = (EXISTING.cards || []).slice();
          renderCards();
          refresh();
        })();

        el('setupForm').addEventListener('submit', function(e) {
          e.preventDefault();
          const statusEl = el('status');
          const fail = function(msg) { statusEl.className = 'status error'; statusEl.textContent = '❌ ' + msg; el('saveBtn').disabled = false; };
          const cur = el('incomeCurrency').value;
          const income = num('monthlyIncome');
          if (!(income > 0)) return fail('Monthly income must be a number greater than 0.');
          if (cur !== 'DOP' && (num('taxRate') < 0 || num('taxRate') > 100)) return fail('Tax rate must be between 0 and 100.');
          const sections = {};
          SECTIONS.forEach(function(k) { sections[k] = el('sec_' + k).checked; });
          if (el('notifyEnabled').checked && !SECTIONS.some(function(k) { return sections[k]; })) {
            return fail('Pick at least one thing to include in the daily summary.');
          }
          const cards = readCards().filter(function(c) { return c.product !== 'none'; });
          const badDay = cards.find(function(c) { return [c.closeDay, c.dueDay].some(function(d) { return d !== null && (d < 1 || d > 31); }); });
          if (badDay) return fail(badDay.bank + ': statement and payment days must be between 1 and 31.');
          const noName = cards.find(function(c) { return c.product === 'other' && !c.name; });
          if (noName) return fail(noName.bank + ': give the other card a name.');
          const cardKey = function(c) { return c.bank + '|' + (c.product === 'other' ? 'other:' + c.name.toUpperCase() : c.product); };
          const twice = cards.find(function(c, i) { return cards.some(function(d, j) { return j < i && cardKey(d) === cardKey(c); }); });
          if (twice) return fail(twice.bank + ': the same card is listed twice.');
          const config = {
            email: el('email').value.trim(),
            holderName: el('holderName').value.trim(),
            incomeCurrency: cur,
            monthlyIncome: income,
            otherIncomes: lines('income'),         // v1.1.59: as many as needed, each in its currency
            otherDeductions: lines('deduction'),
            cards: cards,
            pdfPassword: { value: el('pdfPassword').value.trim(), remove: !!(el('pdfPasswordRemove') && el('pdfPasswordRemove').checked) },
            deductionMode: mode(),
            deductions: {
              ARS: num('arsAmount'), AFP: num('afpAmount'),
              taxRate: cur === 'DOP' ? 0 : num('taxRate'),
              ISR: cur === 'DOP' ? num('isrAmount') : 0
            },
            banksToTrack: BANKS.reduce(function (o, b) { o[b] = el('bank_' + b.toLowerCase()).checked; return o; }, {}),
            usualPerYear: el('usualPerYear').checked,   // v1.1.201
            notify: {
              enabled: el('notifyEnabled').checked, monthly: el('notifyMonthly').checked, yearly: el('notifyYearly').checked, email: el('notifyEmail').value.trim(),
              hour: parseInt(el('notifyHour').value, 10), sections: sections
            },
            timestamp: new Date().toISOString()
          };
          // v1.1.27: the Dashboard is rebuilt with the window closed, and the sheet shows the progress and a summary.
          // v1.1.188: closed only once the configuration is saved
          el('saveBtn').disabled = true;
          statusEl.className = 'status info';
          statusEl.textContent = '⏳ Saving...';
          saveFirst(function() {
            statusEl.textContent = '✅ Saved. The Dashboard is rebuilt in the background: the progress shows at the bottom-right ' +
              'of the sheet, and a summary pops up when it finishes.';
            google.script.run.finishSetup();
          }, fail).saveSetupConfig(config);
        });
      </script>
    </body>
    </html>
  `);
  html.setWidth(620).setHeight(820);
  SpreadsheetApp.getUi().showModalDialog(html, "Setup Wizard");
}

/**
 * v1.1.24: Dominican payroll deductions for a DOP salary — the employee's
 * SFS (shown as ARS) and AFP contributions, each capped at its maximum
 * contributable salary, and ISR withheld per the DGII scale on the salary
 * net of those contributions (annualized, scale applied, divided by 12).
 * Parameters live per year, each from a published source — update this table
 * when TSS / DGII publish new values. Ley 30-26 changes the ISR scale from
 * 2027 (exempt up to RD$480,000, a new 27% top bracket) but DGII hadn't
 * published the full table yet (Sept 2026): until a 2027 entry is added, a
 * later year uses the latest one available and comes back flagged `stale`.
 * Not covered: dependents, deductible education expenses, other withholdings.
 */
const DR_PAYROLL_PARAMS = {
  2026: {
    sources: 'TSS Res. 01-2025 (caps from Feb 2026, minimum wage for caps RD$23,223) · DGII Res. DDG-AR1-2026-00001',
    sfsRate: 0.0304, afpRate: 0.0287,
    sfsCapMonthly: 232230,        // 10 minimum wages
    afpCapMonthly: 464460,        // 20 minimum wages
    isrAnnualScale: [             // annual taxable income; tax = base + (income - over) * rate
      { over: 0, base: 0, rate: 0 },
      { over: 416220.01, base: 0, rate: 0.15 },
      { over: 624329.01, base: 31216, rate: 0.20 },
      { over: 867123.01, base: 79776, rate: 0.25 }
    ]
  }
};

function drPayrollParams(year) {
  const years = Object.keys(DR_PAYROLL_PARAMS).map(Number).sort((a, b) => a - b);
  const usable = years.filter(y => y <= year);
  const chosen = usable.length ? usable[usable.length - 1] : years[0];
  return Object.assign({ year: chosen, stale: year > years[years.length - 1] }, DR_PAYROLL_PARAMS[chosen]);
}

/** Monthly amounts for a gross monthly DOP salary. Pure — see tests/. */
function computeDrPayroll(grossMonthly, year) {
  const p = drPayrollParams(year || new Date().getFullYear());
  const gross = Number(grossMonthly) || 0;
  const r2 = n => Math.round(n * 100) / 100;
  const sfs = r2(Math.min(gross, p.sfsCapMonthly) * p.sfsRate);
  const afp = r2(Math.min(gross, p.afpCapMonthly) * p.afpRate);
  const annualTaxable = (gross - sfs - afp) * 12;
  let bracket = p.isrAnnualScale[0];
  p.isrAnnualScale.forEach(b => { if (annualTaxable >= b.over) bracket = b; });
  const isrAnnual = bracket.rate ? bracket.base + (annualTaxable - bracket.over) * bracket.rate : 0;
  const isr = r2(Math.max(0, isrAnnual) / 12);
  return { gross: gross, sfs: sfs, afp: afp, isr: isr, net: r2(gross - sfs - afp - isr),
           year: p.year, stale: p.stale, sources: p.sources };
}

/**
 * v1.1.124: the layout of Holdings (and, next, the Dashboard): FHD (1920 wide, the default) or WIDE (2K, and 4K at 150 %
 * scaling: 2560 wide). In the script properties, not in Configuration: the Setup Wizard rewrites that sheet. The layout
 * is in the sheet itself, so it is one for the spreadsheet, whoever opens it.
 */
const DISPLAY_SIZE_PROPERTY = 'DISPLAY_SIZE';
function displaySize() {
  try { return PropertiesService.getScriptProperties().getProperty(DISPLAY_SIZE_PROPERTY) === 'WIDE' ? 'WIDE' : 'FHD'; }
  catch (error) { return 'FHD'; }
}
/** v1.1.161: whether a size was ever chosen (📘 Start here asks until then). */
function displaySizeChosen() {
  try { return !!PropertiesService.getScriptProperties().getProperty(DISPLAY_SIZE_PROPERTY); } catch (error) { return true; }
}
function setDisplaySizeFHD() { setDisplaySize('FHD'); }
function setDisplaySizeWide() { setDisplaySize('WIDE'); }
function setDisplaySize(size) {
  const config = requireConfig();
  if (!config) return;
  PropertiesService.getScriptProperties().setProperty(DISPLAY_SIZE_PROPERTY, size);
  const label = size === 'WIDE' ? '2K / 4K (2560 wide)' : 'FHD (1920 wide)';
  withRunLock(() => {
    safeToast('Rebuilding the Dashboard and Holdings for ' + label + '...', '🖥️ Display size', -1);
    refreshHoldings(null, { redraw: true });
    const sheet = buildOrRefreshDashboard();   // v1.1.125: the Dashboard too
    if (sheet) SpreadsheetApp.setActiveSheet(sheet);
    safeToast('Done.', '🖥️ Display size', 3);
    safeAlert('🖥️ Display size: ' + label + '\n\nThe Dashboard and Holdings were rebuilt for it.' +
      '\n\nWith 4K, the wide layout matches Windows scaling at 150 % (or Sheets zoom at 150 % without it).');
  });
}

/** Called by the Setup Wizard for its live preview. */
function previewDrPayroll(grossMonthly) {
  return computeDrPayroll(grossMonthly);
}

/** Writes key → value pairs into Configuration (by key; appends a missing key). */
function setConfigValues(values) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_SHEET);
  if (!sheet) return;
  const keys = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getValues().map(r => String(r[0]).trim());
  Object.keys(values).forEach(key => {
    const row = keys.indexOf(key) + 1;
    if (row > 0) sheet.getRange(row, 2).setValue(values[key]);
    else { sheet.appendRow([key, values[key]]); keys.push(key); }
  });
}

/**
 * v1.1.24: in automatic mode the stored ARS / AFP / ISR are recomputed from
 * the current parameters (called when the Dashboard is built and before each
 * daily summary), so a parameter update in code reaches the numbers without
 * re-running the wizard. Returns the calculation, or null when not in auto mode.
 */
function refreshAutoDeductions() {
  const config = getConfig();
  if (!config || config.incomeCurrency !== 'DOP' || config.deductionMode !== 'auto') return null;
  const calc = computeDrPayroll(config.monthlyIncome);
  setConfigValues({ ARS: calc.sfs, AFP: calc.afp, ISR: calc.isr, taxRate: 0 });
  return calc;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * v1.1.19 (M11): server-side check of what the wizard sends — the browser
 * checks are a convenience, this is the guard.
 */
function validateSetupInput(config) {
  // v1.1.24: deduction mode (auto only for DOP), ISR amount, daily summary options
  if (!config || typeof config !== 'object') return "No configuration received.";
  if (!EMAIL_RE.test(String(config.email || '').trim())) return "Enter a valid email address.";
  const name = cleanHolderName(config.holderName);   // v1.1.192: one word can't tell you from someone else (sameHolder)
  if (name && nameWords(name).length < 2) return "Write your full name as your banks do (first names and surnames), or leave it empty.";
  if (['USD', 'DOP'].indexOf(config.incomeCurrency) === -1) return "Income currency must be USD or DOP.";
  if (!(Number(config.monthlyIncome) > 0)) return "Monthly income must be a number greater than 0.";
  const mode = config.deductionMode || 'manual';
  if (['auto', 'manual'].indexOf(mode) === -1) return "Deduction mode must be automatic or manual.";
  if (mode === 'auto' && config.incomeCurrency !== 'DOP') return "Automatic deductions are only available for a DOP salary.";
  const d = config.deductions || {};
  if (Number(d.ARS) < 0 || Number(d.AFP) < 0 || Number(d.ISR) < 0) return "Deductions can't be negative.";
  const tax = Number(d.taxRate || 0);
  if (!(tax >= 0 && tax <= 100)) return "Tax rate must be between 0 and 100.";
  if (!config.banksToTrack || typeof config.banksToTrack !== 'object') return "Select at least one bank.";
  if (!Object.keys(config.banksToTrack).some(b => config.banksToTrack[b])) return "Select at least one bank.";
  // v1.1.27: other income and cards
  if (Number(config.otherIncome || 0) < 0) return "Other income can't be negative.";   // the older single field
  // v1.1.59: other incomes and other deductions — lists, each line in its own currency
  for (const [list, what] of [[config.otherIncomes, 'Other income'], [config.otherDeductions, 'Other deduction']]) {
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) return what + 's must be a list.';
    if (list.length > MONEY_LINES_MAX) return 'Up to ' + MONEY_LINES_MAX + ' ' + what.toLowerCase() + 's.';
    for (const x of list) {
      if (!x || !(Number(x.amount) >= 0) || !isFinite(Number(x.amount))) return what + ' amounts must be numbers of 0 or more.';
      if (OTHER_MONEY_CURRENCIES.indexOf(x.currency) === -1) return what + ' currency must be ' + OTHER_MONEY_CURRENCIES.join(', ') + '.';
    }
  };
  const cards = config.cards || [];
  if (!Array.isArray(cards)) return "Cards must be a list.";
  const seenCards = {};   // v1.1.78: several cards per bank — each one once
  for (const c of cards) {
    if (!c || c.product === 'none') continue;          // "No credit card" — nothing to check
    if (c.product !== 'other' && !CARD_PRODUCTS[c.product]) return c.bank + ": unknown card.";
    if (c.product === 'other' && !String(c.name || '').trim()) return c.bank + ": give the other card a name.";
    const cardKey = c.bank + '|' + (c.product === 'other' ? 'other:' + String(c.name).trim().toUpperCase() : c.product);
    if (seenCards[cardKey]) return c.bank + ": the same card is listed twice.";
    seenCards[cardKey] = true;
    if (cards.filter(d => d && d.product !== 'none' && d.bank === c.bank).length > MAX_CARDS_PER_BANK) {
      return c.bank + ": at most " + MAX_CARDS_PER_BANK + " cards per bank.";
    }
    for (const d of [c.closeDay, c.dueDay]) {
      if (d !== null && d !== undefined && d !== '' && !(Number(d) >= 1 && Number(d) <= 31)) {
        return c.bank + ": statement and payment days must be between 1 and 31.";
      }
    }
  }
  const n = config.notify || {};
  if (n.enabled || n.monthly) {
    if (n.email && !EMAIL_RE.test(String(n.email).trim())) {
      return "Enter a valid email for the summaries, or leave it empty to use the main one.";
    }
    const h = Number(n.hour);
    if (!(h >= 0 && h <= 23 && Math.floor(h) === h)) return "Pick an hour for the summary emails.";
  }
  if (n.enabled && (!n.sections || !Object.keys(n.sections).some(k => n.sections[k]))) {
    return "Pick at least one thing to include in the daily summary.";
  }
  return null;
}

function saveSetupConfig(config) {   // → { ok, message }; v1.1.188: only saves (finishSetup does the rest)
  const problem = validateSetupInput(config);
  if (problem) return { ok: false, message: problem };
  return saveFromWindow(() => {
    const cards = (config.cards || []).concat(untickedCardsToKeep(config));
    getOrCreateSheet(CONFIG_SHEET);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(CONFIG_SHEET);
    forgetSheetStyle(CONFIG_SHEET);   // v1.1.174

    if (!Array.isArray(config.otherIncomes) && Number(config.otherIncome) > 0) {   // v1.1.59: the older single field
      config.otherIncomes = [{ label: '', amount: Number(config.otherIncome), currency: config.otherIncomeCurrency === 'USD' ? 'USD' : 'DOP' }];
    }
    const dop = config.incomeCurrency === 'DOP';
    const auto = dop && config.deductionMode === 'auto';
    const calc = auto ? computeDrPayroll(config.monthlyIncome) : null;
    const d = config.deductions || {};
    const n = config.notify || {};
    const rows = [
      ["Key", "Value"],
      ["email", String(config.email).trim()],
      ["incomeCurrency", config.incomeCurrency],
      ["monthlyIncome", Number(config.monthlyIncome)],
      // v1.1.59: the lines, and their totals per currency (what the Dashboard converts at its live rates)
      ["otherIncomes", JSON.stringify(normalizeMoneyLines(config.otherIncomes))],
      ["otherDeductions", JSON.stringify(normalizeMoneyLines(config.otherDeductions))],
    ].concat(moneyTotalsRows(config)).concat([
      ["deductionMode", auto ? 'auto' : 'manual'],
      ["ARS", auto ? calc.sfs : Number(d.ARS) || 0],
      ["AFP", auto ? calc.afp : Number(d.AFP) || 0],
      ["ISR", auto ? calc.isr : (dop ? Number(d.ISR) || 0 : 0)],
      ["taxRate", dop ? 0 : Number(d.taxRate) || 0],
      ["banksToTrack", JSON.stringify(config.banksToTrack)],
      ["holderName", cleanHolderName(config.holderName)],   // v1.1.192
      ["cards", JSON.stringify(cards.filter(c => c && c.product && c.product !== 'none').map(c => ({ bank: c.bank, product: c.product,
        closeDay: Number(c.closeDay) || null, dueDay: Number(c.dueDay) || null,
        name: c.product === 'other' ? String(c.name || '').trim() : '', cashback: c.product === 'other' ? Number(c.cashback) || 0 : null })))],
      ["setupDate", config.timestamp || new Date().toISOString()],
      ["notifyEnabled", !!n.enabled],
      ["notifyMonthly", !!n.monthly],
      ["notifyYearly", !!n.yearly],   // v1.1.202
      ["notifyEmail", String(n.email || '').trim()],
      ["notifyHour", Number(n.hour) || 8],
      ["notifySections", JSON.stringify(Object.assign({}, SUMMARY_SECTIONS_DEFAULT, n.sections || {}))],
      ["usualPerYear", !!config.usualPerYear]   // v1.1.201: the usual month starts over each January
    ]);
    // v1.1.187: written over the one before — it was cleared first, and a cut in between left no configuration at all
    const width = Math.max(2, sheet.getLastColumn());
    sheet.clearFormats();
    replaceRows(sheet, rows.map(r => r.concat(new Array(width - 2).fill(''))), width, 1);
    HOLDER_NAME = null;
    ensureConfigNamedRanges();
    savePdfPassword(config.pdfPassword);   // v1.1.97: to the user properties — it is not one of the rows above
    createTrigger();   // the hour of the summaries is part of what is saved
    Logger.log("✅ Config saved successfully");
    return { ok: true };
  });
}

/** v1.1.188: the saved cards of the banks this configuration unticks: they were deleted with them, days and all. */
function untickedCardsToKeep(config) {
  const saved = getConfig() || {}, given = config.cards || [];
  return (saved.cards || []).concat(saved.untickedCards || [])
    .filter(c => c && config.banksToTrack[c.bank] === false && !given.some(g => g && g.bank === c.bank));
}

/**
 * The second call of the Setup Wizard, with its window closed: the sheets and the Dashboard, with toasts while it works and a
 * summary alert (or the error) at the end (v1.1.27).
 */
function finishSetup() {
  return withRunLock(() => {
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      safeToast("Preparing the sheets...", "📊 Financial Tracker", -1);
      getOrCreateSheet(TRANSACTIONS_SHEET);
      initializeTransactionsSheet();
      // Custom Rules starts with one example row: Category "Exclude" leaves a
      // matching transfer (e.g. between your own accounts) out of every total.
      const customRulesSheet = getOrCreateSheet(CUSTOM_RULES_SHEET);
      if (customRulesSheet.getLastRow() < 1) {
        customRulesSheet.appendRow(["UserEmail", "Category", "Keyword", "Timestamp"]);
        customRulesSheet.appendRow(["(example — delete this row)", "Exclude", "YOUR OWN NAME HERE",
          "Category=\"Exclude\" leaves a matching Transfer out of every Dashboard total (self-transfers)"]);
      }
      ensureSheetOrder();

      safeToast("Rebuilding the Dashboard...", "📊 Financial Tracker", -1);
      buildOrRefreshDashboard();          // also lands on the Dashboard
      safeToast("Done.", "📊 Financial Tracker", 3);
      safeAlert(setupSavedMessage(getConfig(), ss));
      return true;
    } catch (error) {
      Logger.log("❌ Error after saving the config: " + error);
      safeAlert("⚠️ Your configuration is saved, but the Dashboard could not be rebuilt: " + error + "\nTry 📊 Tracker › 📊 Dashboard.");
      return false;
    }
  }, { busy: "✅ Configuration saved.\n\nAnother run is in progress: when it finishes, 📊 Tracker › 📊 Dashboard shows it with your changes." });
}

/** v1.1.27: what the user sees after saving the Setup Wizard. */
function setupSavedMessage(config, ss) {
  const rates = readDashboardRates(ss);
  const lines = ["✅ Configuration saved and Dashboard updated.", "",
    "💵 Net income: " + summaryMoney(computeNetIncomeDop(config, rates)) + " / month (DOP-equivalent)" +
      ((config.otherIncomes || []).length ? ", with " + config.otherIncomes.length + " other income(s)" : "") +
      ((config.otherDeductions || []).length ? " and " + config.otherDeductions.length + " other deduction(s)" : ""),
    "🔄 Bank emails are read every morning around 6 AM."];
  if (config.notifyEnabled) lines.push("📬 Daily summary around " + config.notifyHour + ":00.");
  if (config.notifyMonthly) lines.push("🗓️ Monthly summary on the 1st around " + config.notifyHour + ":00.");
  if (config.notifyYearly) lines.push("🎆 Yearly summary on January " + YEARLY_SEND_DAY + ", around " + config.notifyHour + ":00.");
  const cards = resolveCards(config.cards);
  lines.push("💳 Credit cards: " + (cards.length ? cards.map(c => c.bank + (c.name ? ' ' + c.name : '')).join(', ') : 'none set'));
  lines.push("", "Next: 📊 Tracker › 📘 Start here — a checklist of what's left, checked against your sheet.");   // v1.1.47
  return lines.join("\n");
}

/**
 * v1.0.3: Added the "Type" column (Transaction / Transfer / Card Payment / Cashback).
 * v1.1.2: Moved "Currency" from the end to right after "Amount" (was column L,
 * now column E) per request — see TX_COL in 04_sheetsWriter.gs for the full
 * layout every reader function now uses. If you deployed before v1.1.2, your
 * sheet's headers won't match new rows until you delete and let this
 * function recreate it (you'll lose logged rows), or manually reorder the
 * header row to: Date, Bank, Merchant, Amount, Currency, Category,
 * Description, Email Subject, Timestamp, IsCredit, IsCashback, Type.
 * v1.1.4: Type values are now English ('Transaction'/'Transfer'/etc,
 * were Spanish) — see 03_gmailMonitor.gs TYPE_KEYWORDS for why that mattered
 * beyond naming (a real bug: bare 'CASHBACK' matched inside "SUPERCASHBACK",
 * a real Banesco card product name, mistyping every purchase on that card).
 */

function initializeTransactionsSheet() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  
  if (sheet.getLastRow() < 2) {
    const headers = [
      "Date",
      "Bank",
      "Merchant",
      "Amount",
      "Currency",
      "Category",
      "Description",
      "Email Subject",
      "Timestamp",
      "IsCredit",
      "IsCashback",
      "Type",
      "MessageId",
      "TxRef",     // v1.1.23: bank's own transaction id, hidden
      "Auto Category"   // v1.1.39: the category the tracker last set, hidden — a different one was set by hand
    ];
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
    // v1.1.5: Timestamp (column I) hidden per request — "no es necesario
    // mostrar el Timestamp". Kept in the data model (still written on every
    // save) in case it's useful later; just not shown by default. Unhide via
    // Format > Hidden sheets/columns if you ever want it back.
    sheet.hideColumns(TX_COL.TIMESTAMP + 1);
    // v1.1.6: IsCashback (column K) hidden too, same reasoning — "no
    // necesito mostrar si es cashback o no."
    sheet.hideColumns(TX_COL.IS_CASHBACK + 1);
    // v1.1.13: MessageId (column M) hidden — internal-only, used by
    // isDuplicate() to tell apart two real transactions that happen to
    // share the same date/bank/amount. Not meant to be read by a person.
    sheet.hideColumns(TX_COL.MESSAGE_ID + 1);
    sheet.hideColumns(TX_COL.TX_REF + 1);
    sheet.hideColumns(TX_COL.AUTO_CATEGORY + 1);   // v1.1.39
  }
}

/**
 * v1.1.12: BUG FIX — the 6:00 AM daily trigger has been crashing on every
 * run since it was introduced. A time-triggered execution has no UI session
 * at all (no one is looking at the sheet), so SpreadsheetApp.getUi() throws
 * immediately — "Cannot call SpreadsheetApp.getUi() from this context."
 * Worse, the original error-handling in runGmailMonitor() tried to report
 * that same failure via ANOTHER getUi().alert() call inside the catch
 * block, which threw too, uncaught — that second crash is what actually
 * showed up in Executions. The real work (search/parse/save) likely
 * completed fine before hitting the first alert; only the user-facing
 * notification (meaningless with no one watching anyway) crashed.
 * safeAlert()/safeToast() degrade to Logger.log() when there's no UI,
 * instead of throwing — used everywhere in the monitor pipeline the
 * trigger can reach, since a menu click always has a UI and doesn't need
 * the fallback, but a triggered run never does.
 */
function safeAlert(message, afterRun) {
  if (RUN_LOCK_ALERTS) { RUN_LOCK_ALERTS.push(message); return; }   // v1.1.77: shown once the run lock is released
  try {
    const ui = SpreadsheetApp.getUi();
    // v1.1.77: so a window closed late explains the "Exceeded maximum execution time" that follows in Executions
    if (afterRun) Logger.log("Run finished; waiting for its window to be closed (left open 6 minutes, Executions shows \"Timed Out\" — nothing was lost).");
    ui.alert(message);
  } catch (e) {
    Logger.log("[No UI available — trigger-based run] " + message);
  }
}

// v1.1.33: a progress toast shown with no timeout (-1) stays on screen until another toast replaces it —
// "Refreshing investments..." did, and so did every progress toast on an error path. withRunLock() now
// closes whichever is still open when its action ends.
let PROGRESS_TOAST_OPEN = false;
function safeToast(message, title, timeout) {
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(message, title, timeout);
    PROGRESS_TOAST_OPEN = timeout === -1;
  } catch (e) {
    Logger.log("[Toast unavailable] " + title + ": " + message);
  }
}
/**
 * Core pipeline shared by "Monitor Gmail Now", the 6 AM trigger and
 * "Monitor by Date Range": parse → save → mark processed, then (always)
 * sort → recategorize (+ rebuild derived sheets) → sheet order → Dashboard.
 * History: v1.1.12 auto-recategorize at the end and UI-safe alerts;
 * v1.1.13 try/finally so cleanup still runs after a catchable error (a hard
 * timeout still can't be caught — keep each run's range small).
 * v1.1.19:
 *  - takes the search result { threads, range, capped } so messages outside
 *    the range are skipped (M6) and a capped search is reported;
 *  - each cleanup step in `finally` has its own try/catch (M10) — an error
 *    in recategorize used to escape the finally block with no alert at all;
 *  - threads that failed to parse stay unread (M4);
 *  - the summary reports every filter/failure counter (E7).
 */
function runGmailMonitorCore(search, config, opts) {
  opts = opts || {};
  const threads = search.threads || [];
  Logger.log("Found " + threads.length + " threads to process");
  safeToast("Parsing " + threads.length + " email thread(s)... this can take a minute for a large batch.",
    "📊 Financial Tracker", -1);

  const rawCustomRules = getUserCustomRules(config.email);
  let transactions = [];
  let stats = newParseStats();
  let results = { success: 0, failed: 0, duplicates: 0 };
  let marked = null;
  let recatChanged = 0;
  let investments = null;   // v1.1.29
  let unrecognizedOpen = null;   // v1.1.35
  let stopped = null;            // v1.1.36
  let rides = null;              // v1.1.67
  const deferred = [];           // v1.1.43
  const errors = [];

  try {
    // v1.1.36: emails already saved are not read again, and reading stops in time (see RUN_READ_BUDGET_MS)
    const extraction = extractTransactionsFromThreads(threads, rawCustomRules, search.range, {
      skipIds: alreadyReadIds(), deadline: (RUN_STARTED_AT || runClock()) + RUN_READ_BUDGET_MS, clock: runClock,
      statementsRead: opts.skipReadStatements ? readLogIds() : null });   // v1.1.87: only the daily run
    transactions = extraction.transactions;
    stats = extraction.stats;
    stopped = extraction.stopped;
    Logger.log("Parsed " + transactions.length + " transactions");
    safeToast("Saving " + transactions.length + " transaction(s)...", "📊 Financial Tracker", -1);
    const timed = (label, fn) => { const t0 = Date.now(); const out = fn(); Logger.log('⏱ ' + label + ': ' + Math.round((Date.now() - t0) / 1000) + ' s'); return out; };
    results = timed('save', () => saveTransactions(transactions));
    if (!results.failed) noteStatements(stats.statements, results.rows);   // v1.1.167
    marked = timed('mark', () => markEmailsAsProcessed(extraction.processedThreads, extraction.failedThreadIds,   // unread ones stay for the next run
      { query: search.query, deadline: (RUN_STARTED_AT || runClock()) + RUN_STEPS_DEADLINE_MS, clock: runClock }));
    // v1.1.43: statements, promotions, declined… aren't read again. v1.1.49: ONLY those — saved emails are recognized by
    // Transactions itself, so a row you delete is read again (logging them too meant it never came back)
    // v1.1.87: and statements read with every row saved or already there (a row that failed to save: read again)
    timed('read log', () => logReadEmails(stats.filteredIds.concat(results.failed ? [] : stats.statementIds)));
  } catch (error) {
    errors.push("parse/save — " + error);
    Logger.log("❌ Error during parse/save: " + error);
  } finally {
    const steps = [
      ["sort", () => sortAllDataSheets()],
      // v1.1.67: Uber ride alerts checked against Uber's trip receipts — before Recategorize rebuilds the sheets
      ["uber receipts", () => { rides = reconcileRideReceipts(new Date(), search.range ? search.range.start : null, opts && opts.skipReadStatements); }],
      // v1.1.29: broker emails → Investment Ledger, bank deposits → ledger, Holdings rebuilt.
      // Isolated like every step here: an investments problem never affects the bank side.
      // v1.1.129; v1.1.132 (reported: Holdings said "RD$ at 59.50" with the Dashboard at 61.93): before investments, which
      // converts with the Dashboard's rate — after it, Holdings always had the rate of the day before
      ["rates", () => { Logger.log('Dashboard rates: ' + refreshDashboardRates()); }],
      // v1.1.76: before recategorize — the day's Portfolio History snapshot can only be taken that day, while
      // recategorize redoes everything on the next run. Reported: the 6 AM run hit the 6-minute limit inside
      // recategorize, the snapshot was never taken, and the next email had no daily change.
      ["investments", () => {
        safeToast("Updating investments...", "📊 Financial Tracker", -1);
        // v1.1.80: IBKR's report was requested as the run started; here it waits a little more at most
        investments = runInvestmentsStep(search.range, { ibkrWaits: IBKR_RUN_WAITS_MS });
        const timeLap = lapTimer('investments');
        styleInvestmentSheets();   // v1.1.43: only these — the full styling runs with recategorize
        timeLap('styles');   // v1.1.87
      }],
      ["recategorize", () => {
        safeToast("Recategorizing...", "📊 Financial Tracker", -1);
        recatChanged = recategorizeAllTransactions(config.email);
        Logger.log("Auto-recategorize: " + recatChanged + " cell(s) updated");
      }],
      // v1.1.35: emails that couldn't be read (bank and broker) → Unrecognized; ones read cleanly now drop off it
      ["unrecognized", () => {
        unrecognizedOpen = recordUnrecognized(stats.unrecognized.concat(investments ? investments.unrecognized : []),
          stats.readIds.concat(investments ? investments.readIds : []), new Date());
        const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(UNRECOGNIZED_SHEET);
        if (sheet) styleUnrecognizedIfChanged(sheet);   // v1.1.173
      }],
      ["promotions", () => { Logger.log('Dashboard promotions: ' + refreshDashboardPromotions() + ' row(s)'); }],   // v1.1.104
      ["cards", () => { Logger.log('Dashboard cards: ' + refreshDashboardCards() + ' row(s)'); }],   // v1.1.109
      ["sheet order", () => ensureSheetOrder()],
      ["open Dashboard", () => {
        const dashboardSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Dashboard");
        if (dashboardSheet) SpreadsheetApp.setActiveSheet(dashboardSheet);
      }]
    ];
    // v1.1.76: Apps Script kills a run at 6 minutes with no finally, so the outcome below is never written and the
    // summary showed the previous day's update as if it were today's. Recorded as unfinished first, with the step it
    // is on: a run cut off stays recorded as cut off, and where.
    const inProgress = { at: new Date().toISOString(), saved: results.success, duplicates: results.duplicates,
      failed: results.failed, unfinished: true, step: '' };
    steps.forEach(([name, fn]) => {
      // v1.1.43: a stopped run leaves the heavy steps to the run that completes the range; and no step starts late
      if (stopped && DEFERRABLE_STEPS.indexOf(name) !== -1) { deferred.push(name); return; }
      // v1.1.80: "open Dashboard" only selects a sheet (instant) — left for later it made the summary of a complete
      // run say "run it again" (reported: the 6 AM run of Nov 4 ended at 5 min 7 s with every sheet up to date)
      const elapsed = runClock() - (RUN_STARTED_AT || runClock());
      if (name !== 'open Dashboard' && elapsed > RUN_STEPS_DEADLINE_MS) { deferred.push(name); return; }
      // v1.1.87: a step that needs more time than is left is not started (the 6 AM run of Nov 16 started recategorize at
      // ~5 min and Apps Script cut it off at 6: nothing after it ran, and the summary was never shown)
      const needs = STEP_NEEDS_MS[name] || 0;
      if (needs && elapsed > RUN_LIMIT_MS - needs) {
        Logger.log('⏭ ' + name + ' left for the next run: ' + Math.round((RUN_LIMIT_MS - elapsed) / 1000) + ' s left, it needs about ' +
          Math.round(needs / 1000) + ' s');
        deferred.push(name);
        return;
      }
      inProgress.step = name;
      recordLastRun(inProgress);
      const started = Date.now();
      try { fn(); Logger.log('⏱ ' + name + ': ' + Math.round((Date.now() - started) / 1000) + ' s'); } catch (error) {   // v1.1.44: timings
        errors.push(name + " — " + error);
        Logger.log("❌ Error during " + name + ": " + error);
      }
    });
  }

  // v1.1.26: the summary emails report whether the morning update ran and how it went
  const unread = unreadEmailCounts(stats.unrecognized, investments ? investments.unreadIds : []);   // v1.1.148: without the ignored ones
  recordLastRun({ at: new Date().toISOString(), saved: results.success, duplicates: results.duplicates,
    failed: results.failed, unparsed: unread.bank + unread.broker,
    errors: errors.length, unrecognized: unrecognizedOpen || 0, partial: !!stopped, deferred: deferred });   // v1.1.76: deferred
  safeToast("Done.", "📊 Financial Tracker", 3);
  safeAlert(buildRunSummary({ search: search, threads: threads, transactions: transactions, stats: stats,
                              results: results, marked: marked, recatChanged: recatChanged, errors: errors,
                              investments: investments, unrecognizedOpen: unrecognizedOpen, stopped: stopped, deferred: deferred,
                              rides: rides, unread: unread }));
}

/** v1.1.19 (E7): run summary text — pure, so tests/ can check it. */
function buildRunSummary(r) {
  const s = r.stats;
  const lines = [];
  if (r.stopped) {   // v1.1.36
    lines.push("⏸ Stopped reading early to stay within Google's 6-minute limit — " + r.stopped.remaining +
      " of " + r.threads.length + " thread(s) left. Run it again (same range) to continue; emails already read are skipped.", "");
  }
  if (r.deferred && r.deferred.length) {   // v1.1.43
    lines.push("⏭ Left for the next run: " + r.deferred.join(", ") + " — run it again (same range) until this line is gone.", "");
  }
  lines.push(
    "✅ Email threads found: " + r.threads.length + " (" + s.messagesSeen + " message(s) in range)",
    "📄 Transactions parsed: " + r.transactions.length,
    "💾 Saved: " + r.results.success + " | Duplicates: " + r.results.duplicates + " | Failed: " + r.results.failed,
    "🔁 Recategorized: " + r.recatChanged + " cell(s)"
  );
  if (s.alreadySaved) lines.push("⏭ Read before, skipped: " + s.alreadySaved + " email(s)");   // v1.1.36; v1.1.43: saved or read-only
  const skipped = [];
  if (s.promotional) skipped.push("promotional " + s.promotional);
  if (s.nonTransactional) skipped.push("non-transactional " + s.nonTransactional);
  if (s.declined) skipped.push("declined " + s.declined);
  if (s.notOwnBank) skipped.push("other senders " + s.notOwnBank);
  if (skipped.length) lines.push("🧹 Skipped on purpose: " + skipped.join(" · "));
  const unparsed = r.unread ? r.unread.bank : s.amountNotFound + s.parseErrors;   // v1.1.148: without the ignored ones
  if (unparsed) {
    lines.push("⚠️ Could not parse: " + unparsed + " email(s) — left UNREAD in Gmail; details in View > Executions");
  }
  if (s.placeholders) lines.push("⚠️ Saved with placeholder merchant: " + s.placeholders);
  if (r.unrecognizedOpen) {   // v1.1.35
    lines.push("🔎 Unrecognized: " + r.unrecognizedOpen + " email(s) need a look — see the Unrecognized sheet");
  }
  const inv = r.investments;   // v1.1.29
  if (inv && (inv.parsed || inv.deposits || inv.unparsed || inv.saved)) {
    lines.push("📈 Investments: " + inv.saved + " new ledger row(s) (" + inv.parsed + " from broker emails, " +
      inv.deposits + " deposit(s) from bank transfers" + (inv.ibkr ? ", " + inv.ibkr.saved + " from IBKR" : "") + ") · duplicates " + inv.duplicates);
    const brokerUnread = r.unread ? r.unread.broker : inv.unparsed;   // v1.1.148
    if (brokerUnread) lines.push("⚠️ Broker emails not read: " + brokerUnread + " — left UNREAD; details in View > Executions");
  }
  if (inv && inv.ibkr) ibkrRunLine(inv.ibkr).forEach(l => lines.push(l));   // v1.1.80
  if (inv && inv.warnings && inv.warnings.length) lines.push("⚠️ Holdings: " + inv.warnings.join(" · "));
  const rd = r.rides;   // v1.1.67
  if (rd && (rd.holds || rd.adjusted || rd.charged || rd.unmatched)) {
    const parts = [rd.receipts + " trip receipt(s) checked"];
    if (rd.holds) parts.push(rd.holds + " authorization(s) never charged left out (" + rd.currency + " " + rd.holdsTotal.toFixed(2) + ")");
    if (rd.adjusted) parts.push(rd.adjusted + " amount(s) corrected");
    if (rd.unmatched) parts.push(rd.unmatched + " ride alert(s) without a receipt kept");
    lines.push("🚕 Uber: " + parts.join(" · "));
  }
  if (s.reversals) lines.push("↩️ Reversals: " + s.reversals + " — saved as negative rows that cancel the original purchase");
  if (r.results.reversalsUnmatched) {
    lines.push("⚠️ Reversal without its original purchase: " + r.results.reversalsUnmatched +
      " — look for \"" + REVERSAL_UNMATCHED + "\" in Transactions");
  }
  if (r.search && r.search.capped) {
    lines.push("⚠️ Hit the " + MAX_THREADS_PER_RUN + "-thread cap — split this date range into smaller pieces.");
  }
  if (r.search && r.search.untracked && r.search.untracked.length) {   // v1.1.61
    lines.push("⚠️ Emails found from banks NOT ticked in the Setup Wizard: " + r.search.untracked.join(", ") +
      ". They were not read: tick them in 🔧 Setup Wizard and run this range again.");
  }
  const byBank = {};   // v1.1.61: what each bank gave, so a bank that gives nothing is easy to spot
  (r.transactions || []).forEach(t => { byBank[t.bank] = (byBank[t.bank] || 0) + 1; });
  if (Object.keys(byBank).length) {
    lines.push("🏦 Parsed by bank: " + BANK_ORDER.filter(b => byBank[b]).map(b => b + " " + byBank[b]).join(" · "));
  }
  if (r.threads.length === 0) {
    lines.push("", "⚠️ 0 emails found — check that the selected banks match your real emails. " +
      "Run debugBankEmailSample() from the Apps Script editor (View > Logs) to see them.");
  }
  if (r.errors.length) {
    lines.push("", "❌ Errors (whatever was saved before them is still there):", ...r.errors.map(e => "  • " + e));
  }
  return lines.join("\n");
}

/**
 * v1.1.19 (C1): window for the daily run — from the 1st of YESTERDAY's
 * month through today, both included. On the 1st of a month that still
 * covers the whole previous month, so its last day (and anything that
 * arrived after the 6 AM run on that day) can't fall through the gap
 * between months. Re-reading already-saved emails is safe (dedup).
 */
function computeDailyWindow(today) {
  const tz = Session.getScriptTimeZone();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 12);
  return {
    startStr: Utilities.formatDate(new Date(yesterday.getFullYear(), yesterday.getMonth(), 1, 12), tz, 'yyyy-MM-dd'),
    endStr: Utilities.formatDate(today, tz, 'yyyy-MM-dd')
  };
}

/**
 * "🔄 Monitor Gmail Now" and the 6 AM trigger.
 * v1.1.12: narrowed to the current month (a backlog is what the date-range
 * run is for). v1.1.19: window from computeDailyWindow() (C1) and the run
 * lock (C2).
 */
function runGmailMonitor() {
  withRunLock(() => {
    try {
      const config = requireConfig();
      if (!config) return;
      Logger.log("🔄 Starting Gmail Monitor... (" + SCRIPT_VERSION + ")");
      Logger.log("Tracking banks: " + JSON.stringify(config.banksToTrack));
      // v1.1.80: IBKR builds its report while the emails are searched and read; the investments step collects it
      requestIbkrReport();
      safeToast("Searching Gmail...", "📊 Financial Tracker", -1);
      const win = computeDailyWindow(new Date());
      const search = searchTransactionEmailsByDateRange(win.startStr, win.endStr, config.banksToTrack);
      runGmailMonitorCore(search, config, { skipReadStatements: true });   // v1.1.87
    } catch (error) {
      Logger.log("❌ Error in Gmail Monitor: " + error);
      safeAlert("❌ Error: " + error.toString());
    }
  }, { protect: true });   // v1.1.80: the sheets it rewrites warn before an edit
}


/**
 * v1.1.2: prompts for a start/end date and runs the same pipeline scoped to
 * that window (via searchTransactionEmailsByDateRange, 03_gmailMonitor.gs)
 * instead of the rolling `daysBack` default. Useful for a backlog bigger
 * than the search's per-run cap (500 threads, paginated) — split the whole
 * year into a few date-range runs (e.g. one per quarter or month) instead of
 * one huge run. isDuplicate() (04_sheetsWriter.gs) still guards every save,
 * so overlapping ranges across runs are always safe — nothing gets
 * double-counted.
 * v1.1.3: replaces the old two-sequential-ui.prompt() version with a proper
 * HTML dialog — both dates are entered together, each as a native
 * <input type="date"> (renders as the browser's own calendar picker; no
 * custom calendar widget needed). Pre-fills with last calendar month as a
 * convenient default (covers the common "catch up on last month" case in
 * one click) while staying fully editable for any custom range — e.g. one
 * quarter at a time to work through a large backlog without hitting Apps
 * Script's 6-minute execution ceiling.
 */
function openDateRangeDialog() {
  const config = getConfig();
  if (!config) {
    SpreadsheetApp.getUi().alert("❌ Setup not completed. Please run Setup Wizard first.");
    return;
  }

  const today = new Date();
  const firstOfThisMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const lastMonthEnd = new Date(firstOfThisMonth.getTime() - 1);
  const lastMonthStart = new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1);
  const fmt = d => Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');

  const html = HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px; }
        h2 { font-size: 16px; margin-bottom: 16px; }
        label { display: block; font-size: 13px; font-weight: 600; margin: 12px 0 4px; }
        input[type="date"] { width: 100%; padding: 8px; font-size: 14px; border: 1px solid #ccc; border-radius: 6px; }
        .hint { font-size: 11px; color: #888; margin-top: 4px; }
        .buttons { margin-top: 20px; display: flex; gap: 8px; justify-content: flex-end; }
        button { padding: 8px 16px; border-radius: 6px; border: none; font-size: 13px; cursor: pointer; }
        .btn-primary { background: #1F3864; color: white; }
        .btn-secondary { background: #eee; color: #333; }
        .status { margin-top: 12px; font-size: 13px; }
        .status.error { color: #c00; }
      </style>
    </head>
    <body>
      <h2>📅 Monitor by Date Range</h2>
      <label for="startDate">Start date</label>
      <input type="date" id="startDate" value="${fmt(lastMonthStart)}">
      <label for="endDate">End date</label>
      <input type="date" id="endDate" value="${fmt(lastMonthEnd)}">
      <div class="hint">Defaults to all of last month. Change it to any range — for example, one quarter at a time to work through a full year of emails without hitting the 6-minute execution limit.</div>
      <div id="status" class="status"></div>
      <div class="buttons">
        <button class="btn-secondary" onclick="google.script.host.close()">Cancel</button>
        <button class="btn-primary" id="runBtn" onclick="run()">Run</button>
      </div>
      <script>
        function run() {
          const startDate = document.getElementById('startDate').value;
          const endDate = document.getElementById('endDate').value;
          const status = document.getElementById('status');
          if (!startDate || !endDate) {
            status.className = 'status error';
            status.textContent = 'Select both dates.';
            return;
          }
          // v1.1.19 (M10): 'yyyy-mm-dd' strings compare correctly as text.
          if (startDate > endDate) {
            status.className = 'status error';
            status.textContent = 'The start date must be on or before the end date.';
            return;
          }
          document.getElementById('runBtn').disabled = true;
          status.className = 'status';
          status.textContent = '⏳ Processing in the background — progress shows at the bottom-right of the ' +
            'sheet and a summary pops up when it finishes. This window will close.';
          // v1.1.18 closed the window immediately, per request. v1.1.19
          // (M10): the close now waits 1.5 s so the server call is surely
          // dispatched first, and the failure handler is back for anything
          // that fails fast. Errors after the window closes are shown by
          // the server itself (safeAlert).
          google.script.run
            .withFailureHandler(function(error) {
              status.className = 'status error';
              status.textContent = '❌ Error: ' + error;
              document.getElementById('runBtn').disabled = false;
            })
            .runGmailMonitorForDateRange(startDate, endDate);
          setTimeout(function() { google.script.host.close(); }, 1500);
        }
      </script>
    </body>
    </html>
  `);
  html.setWidth(420).setHeight(360);
  SpreadsheetApp.getUi().showModalDialog(html, "Monitor by Date Range");
}
/**
 * Server side of the date-range dialog. v1.1.19: run lock (C2), end date
 * actually included (C1), and every error reported (M10) — the dialog may
 * already be closed, so the server shows it.
 */
function runGmailMonitorForDateRange(startDate, endDate) {
  withRunLock(() => {
    try {
      const config = requireConfig();
      if (!config) return;
      Logger.log("🔄 Starting Gmail Monitor for range " + startDate + " to " + endDate + "... (" + SCRIPT_VERSION + ")");
      requestIbkrReport();   // v1.1.80: as in runGmailMonitor
      safeToast("Searching Gmail for " + startDate + " to " + endDate + "...", "📊 Financial Tracker", -1);
      const search = searchTransactionEmailsByDateRange(startDate, endDate, config.banksToTrack);
      runGmailMonitorCore(search, config);
    } catch (error) {
      Logger.log("❌ Error in date-range monitor: " + error);
      safeAlert("❌ Error: " + error.toString());
    }
  }, { protect: true });   // v1.1.80: the sheets it rewrites warn before an edit
}


/**
 * v1.1.3: confirmation wrapper for recategorizeAllTransactions()
 * (04_sheetsWriter.gs) — menu item "🔁 Recategorize Saved Transactions".
 * v1.1.4: recategorizeAllTransactions() now also corrects Type (not just
 * Category) — updated the confirmation copy to say so.
 */
function recategorizeAllTransactionsPrompt() {
  const ui = SpreadsheetApp.getUi();
  const config = getConfig();
  if (!config) {
    ui.alert("❌ Setup not completed. Please run Setup Wizard first.");
    return;
  }
  Logger.log("🔁 Starting manual recategorize... (" + SCRIPT_VERSION + ")");
  const response = ui.alert(
    "This will review every already-saved transaction (Transactions + each Raw_<BANK> sheet) " +
    "and update its Type and Category using the current rules (including your Custom Rules). " +
    "It doesn't change amounts, dates, or merchants. Continue?",
    ui.ButtonSet.YES_NO);
  if (response !== ui.Button.YES) return;

  withRunLock(() => { // v1.1.19 (C2)
    try {
      SpreadsheetApp.getActiveSpreadsheet().toast("Recategorizing...", "📊 Financial Tracker", -1);
      const changed = recategorizeAllTransactions(config.email, { restyle: true });   // v1.1.173
      ensureSheetOrder();   // v1.1.38: this menu item didn't reorder tabs
      SpreadsheetApp.getActiveSpreadsheet().toast("Done.", "📊 Financial Tracker", 3);
      safeAlert("✅ Done — " + changed + " cell(s) updated.");   // v1.1.77: after the run lock is released
    } catch (error) {
      safeAlert("❌ Error: " + error.toString());
    }
  }, { protect: true });   // v1.1.80: the sheets it rewrites warn before an edit
}

function viewConfig() {
  const config = getConfig();
  if (!config) {
    SpreadsheetApp.getUi().alert("❌ No configuration found. Please run Setup Wizard first.");
    return;
  }
  if (!config.banksToTrack) {
    SpreadsheetApp.getUi().alert("❌ " + (config.configError || "banksToTrack is missing."));
    return;
  }
  
  const configText = `
📊 Current Configuration
═══════════════════════
Email: ${config.email}
Your name: ${config.holderName || '(not given)'}
Income currency: ${config.incomeCurrency}
Monthly Income: ${config.monthlyIncome} ${config.incomeCurrency}

📉 Deductions (${config.deductionMode === 'auto' ? 'automatic — DR payroll rules' : 'entered manually'}):
  ARS: ${config.deductions.ARS} ${config.incomeCurrency}
  AFP: ${config.deductions.AFP} ${config.incomeCurrency}
  ${config.incomeCurrency === 'DOP' ? 'ISR: ' + config.deductions.ISR + ' DOP' : 'Tax rate: ' + config.deductions.taxRate + '%'}

➕ Other income: ${describeMoneyLines(config.otherIncomes)} (no deductions)
➖ Other deductions: ${describeMoneyLines(config.otherDeductions)}
💳 Cards: ${resolveCards(config.cards).map(c => c.bank + (c.name ? ' ' + c.name : '') + (c.closeDay ? ' · closes day ' + c.closeDay : '') + (c.dueDay ? ' · due day ' + c.dueDay : '')).join('; ') || 'none set'}

📬 Daily summary: ${config.notifyEnabled ? 'on — around ' + config.notifyHour + ':00 to ' + (config.notifyEmail || config.email) : 'off'}
🗓️ Monthly summary: ${config.notifyMonthly ? 'on — the 1st, around ' + config.notifyHour + ':00' : 'off'}
🎆 Yearly summary: ${config.notifyYearly ? 'on — January ' + YEARLY_SEND_DAY + ', around ' + config.notifyHour + ':00' : 'off'}
📈 Usual month: ${config.usualPerYear ? 'starts over each January' : 'January to March also count the last months of the year before'}

🏦 Banks Tracked:
${BANK_ORDER.map(b => '  ' + b + ': ' + (config.banksToTrack[b] ? '✅' : '❌')).join('\n')}

Version: ${SCRIPT_VERSION}
  `;
  
  SpreadsheetApp.getUi().alert(configText);
}

/**
 * v1.1.3: BUG FIX — used to only delete Config and Transactions, leaving
 * every Raw_<BANK> sheet, Bank Transfers, Dashboard, the Pivot sheet, any
 * monthly Summary sheets, Custom Rules, and the daily trigger all in place.
 * Now discovers and removes everything the system creates.
 * v1.1.4: updated sheet names (Configuration, Custom Rules, Bank Transfers)
 * to match the v1.1.4 rename.
 */
function resetSystem() {
  const ui = SpreadsheetApp.getUi();
  const response = ui.alert(
    '⚠️ This will delete everything the system created: Configuration, Transactions, every ' +
    'Raw_<BANK> sheet, Bank Transfers, Incoming Transfers, Dashboard, Year, Cards, Categories, Pivot, monthly summaries, Custom Rules and ' +
    'Promotions (with what you typed in them), Unrecognized, the record of emails already read, the statements\' password, the IBKR ' +
    'connection (its token) and the triggers (daily update, summary emails and live prices). It cannot be undone.\n\n' +
    'Kept: the investment tabs (Investment Ledger, Holdings, Investment Years, Year-end Positions, Portfolio History, Investment Accounts) — ' +
    'they hold what you typed, which no email can bring back. Continue?',
    ui.ButtonSet.YES_NO);
  if (response !== ui.Button.YES) return;
  withRunLock(() => {   // v1.1.188: a run in progress would make the sheets again
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const fixedNames = new Set([
        CONFIG_SHEET, TRANSACTIONS_SHEET, "Bank Transfers", INCOMING_SHEET, DASH_SHEET,   // v1.1.53: Incoming
        YEAR_SHEET, CARDS_SHEET, "Categories", PROMOTIONS_SHEET,   // v1.1.188
        "Pivot - Category x Bank", CUSTOM_RULES_SHEET,
        UNRECOGNIZED_SHEET, READ_LOG_SHEET   // v1.1.49: without these, re-reading after a reset skipped every email
      ]);
      const toDelete = ss.getSheets().filter(s => {
        const name = s.getName();
        return fixedNames.has(name) || name.startsWith("Raw_") || name.startsWith("Summary-");
      });
      const gone = toDelete.map(s => s.getName());
      toDelete.forEach(s => {
        // Apps Script requires at least one sheet to remain in the workbook.
        if (ss.getSheets().length > 1) ss.deleteSheet(s);
      });
      deleteSystemTriggers(); // v1.1.19 (M12) / v1.1.24: only this system's triggers
      savePdfPassword({ remove: true });   // v1.1.97
      forgetIbkrConnection();   // v1.1.188, with the rest of what the script kept (v1.1.49: only the "last update").
      // Not DISPLAY_SIZE (your screen) nor SAVINGS_BALANCES (on their way to the Investment Ledger, which stays)
      const props = PropertiesService.getScriptProperties();
      [LAST_RUN_PROPERTY, SUMMARY_RUN_PROPERTY, STATEMENT_LOG_PROPERTY, CARD_DUE_PROPERTY, PUBLISHED_SEEN_PROPERTY, DASH_EDITS_PROPERTY,
        LIVE_PRICES_PROPERTY, LIVE_PRICES_BUSY_PROPERTY, SNAPSHOT_RATES_PROPERTY].forEach(p => props.deleteProperty(p));
      forgetSheets(gone);
      safeAlert("✅ System reset (" + gone.length + " sheet(s) deleted). Run Setup Wizard to start again.");
    } catch (error) {
      safeAlert("❌ Error: " + error);
    }
  });
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/** v1.1.192: your name as typed, with single spaces, and never something Sheets takes for a formula. */
function cleanHolderName(name) { return String(cellText(String(name || '').replace(/\s+/g, ' ').trim())).substring(0, 80); }

/** v1.1.192: your name as your banks write it (Setup Wizard), or ''. Read once per execution: it is asked for email by email. */
let HOLDER_NAME = null;
function holderName() {
  if (HOLDER_NAME === null) HOLDER_NAME = (getConfig() || {}).holderName || '';
  return HOLDER_NAME;
}

function getConfig() {
  // v1.1.19 (M11): a malformed banksToTrack sets `configError` (shown by
  // requireConfig()) instead of pretending setup never ran.
  // v1.1.24: deductionMode, ISR and the daily summary settings; defaults keep
  // a Configuration saved by an older version working unchanged.
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_SHEET);
    if (!sheet) return null;

    const data = sheet.getDataRange().getValues();
    const config = { deductions: { ARS: 0, AFP: 0, taxRate: 0, ISR: 0 } };
    const asBool = v => v === true || String(v).trim().toUpperCase() === 'TRUE';

    for (let i = 1; i < data.length; i++) {
      const key = String(data[i][0]).trim();
      const value = data[i][1];
      if (key === 'banksToTrack') {
        try {
          config.banksToTrack = JSON.parse(value);
        } catch (parseError) {
          config.banksToTrack = null;
          config.configError = "Configuration → banksToTrack is not valid (" + value +
            "). Run the Setup Wizard again to fix it.";
        }
      } else if (['ARS', 'AFP', 'taxRate', 'ISR'].includes(key)) {
        config.deductions[key] = parseFloat(value) || 0;
      } else if (key === 'monthlyIncome') {
        const n = parseFloat(value);
        config.monthlyIncome = isNaN(n) ? 0 : n;
      } else if (key === 'otherIncome') {
        config.otherIncome = parseFloat(value) || 0;
      } else if (key === 'otherIncomes' || key === 'otherDeductions') {   // v1.1.59
        try { config[key] = JSON.parse(value); } catch (e) { config[key] = []; }
      } else if (key === 'cards') {
        try { config.cards = JSON.parse(value); } catch (e) { config.cards = []; }
        if (!Array.isArray(config.cards)) config.cards = [];
      } else if (key === 'notifyEnabled') {
        config.notifyEnabled = asBool(value);
      } else if (key === 'notifyMonthly') {
        config.notifyMonthly = asBool(value);
      } else if (key === 'notifyYearly') {   // v1.1.202
        config.notifyYearly = asBool(value);
      } else if (key === 'usualPerYear') {   // v1.1.201
        config.usualPerYear = asBool(value);
      } else if (key === 'notifyHour') {
        config.notifyHour = parseInt(value, 10);
      } else if (key === 'notifySections') {
        try { config.notifySections = JSON.parse(value); } catch (e) { config.notifySections = null; }
      } else if (key) {
        config[key] = value;
      }
    }
    if (!config.incomeCurrency) config.incomeCurrency = 'USD';
    // v1.1.188: a card of a bank you unticked is kept for the Setup Wizard and shown nowhere else
    if (config.cards && config.banksToTrack) {
      const unticked = c => !!c && config.banksToTrack[c.bank] === false;
      config.untickedCards = config.cards.filter(unticked);
      config.cards = config.cards.filter(c => !unticked(c));
    }
    config.otherIncome = Number(config.otherIncome) || 0;                  // v1.1.27
    if (config.otherIncomeCurrency !== 'USD') config.otherIncomeCurrency = 'DOP';
    // v1.1.59: one "other income" became a list — an older setup's single one becomes its first line
    if (!Array.isArray(config.otherIncomes)) {
      config.otherIncomes = config.otherIncome > 0 ? [{ label: '', amount: config.otherIncome, currency: config.otherIncomeCurrency }] : [];
    }
    config.otherIncomes = normalizeMoneyLines(config.otherIncomes);
    config.otherDeductions = normalizeMoneyLines(config.otherDeductions);
    if (config.deductionMode !== 'auto') config.deductionMode = 'manual';
    config.notifyEnabled = !!config.notifyEnabled;
    config.notifyMonthly = !!config.notifyMonthly;
    config.notifyYearly = !!config.notifyYearly;
    config.usualPerYear = !!config.usualPerYear;   // v1.1.201: a setup from before it has none
    if (!(config.notifyHour >= 0 && config.notifyHour <= 23)) config.notifyHour = 8;
    config.notifySections = Object.assign({}, SUMMARY_SECTIONS_DEFAULT, config.notifySections || {});
    config.notifyEmail = String(config.notifyEmail || '').trim();
    config.holderName = cleanHolderName(config.holderName);   // v1.1.192
    return config.email ? config : null;
  } catch (error) {
    Logger.log("Error reading config: " + error);
    return null;
  }
}

// NOTE: parseTransaction/extractMerchant/categorizeTransaction/saveTransaction
// used to be duplicated here with older, incompatible signatures. The real
// implementations now live in:
//   - parseEmailMessage(), extractAllAmounts(), extractMerchantFromContext() -> 03_gmailMonitor.gs
//   - categorizeTransaction(text, customRules) -> 02_categorizer.gs
//   - saveTransaction(transaction), saveTransactions(transactions) -> 04_sheetsWriter.gs
// Keeping a single definition per function avoids Apps Script's global
// namespace silently overwriting one file's function with another's.

function getOrCreateSheet(sheetName) {
  let sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) {
    sheet = SpreadsheetApp.getActiveSpreadsheet().insertSheet(sheetName);
  }
  return sheet;
}

/**
 * v1.1.2: BUG FIX — this used to just show a "coming in Phase 2" alert and
 * never built anything, which is why the dashboard "wasn't updating": there
 * was no dashboard. Now builds (or refreshes/re-links) a real Dashboard
 * sheet with live SUMIFS formulas (see buildOrRefreshDashboard(),
 * 04_sheetsWriter.gs) and activates it so the user lands on it directly.
 */
function openDashboard() {
  const sheet = buildOrRefreshDashboard({ currentYear: true });   // v1.1.179
  SpreadsheetApp.setActiveSheet(sheet);
}

// Trigger to run Gmail Monitor daily
// v1.1.5: changed from 8:00 AM to 6:00 AM, per request. If you set up your
// system before this change, the trigger created back then still fires at
// 8:00 AM — run Setup Wizard again (or just createTrigger() from the Apps
// Script editor's function dropdown) to pick up the new time; saveSetupConfig()
// always deletes and recreates the trigger, so this is safe to repeat.
function createTrigger() {
  deleteSystemTriggers();
  ScriptApp.newTrigger("runGmailMonitor").timeBased().atHour(6).everyDays(1).create();
  Logger.log("✅ Daily trigger created for 6:00 AM");
  // v1.1.24: the daily summary gets its own trigger, only when it's enabled
  const config = getConfig();
  if (config && config.notifyEnabled) {
    ScriptApp.newTrigger("sendDailySummary").timeBased().atHour(config.notifyHour).everyDays(1).create();
    Logger.log("✅ Daily summary trigger created for " + config.notifyHour + ":00");
  }
  // v1.1.26: monthly summary on the 1st, same hour (after that morning's update)
  if (config && config.notifyMonthly) {
    ScriptApp.newTrigger("sendMonthlySummary").timeBased().onMonthDay(1).atHour(config.notifyHour).create();
    Logger.log("✅ Monthly summary trigger created for the 1st at " + config.notifyHour + ":00");
  }
  // v1.1.202: every month, the 17th; only January's sends (sendYearlySummary): Apps Script has no yearly trigger
  if (config && config.notifyYearly) {
    ScriptApp.newTrigger("sendYearlySummary").timeBased().onMonthDay(YEARLY_SEND_DAY).atHour(config.notifyHour).create();
    Logger.log("✅ Yearly summary trigger created for January " + YEARLY_SEND_DAY + " at " + config.notifyHour + ":00");
  }
  ensureLivePricesTrigger();   // v1.1.196
}

const SYSTEM_TRIGGER_HANDLERS = ["runGmailMonitor", "sendDailySummary", "sendMonthlySummary", "sendYearlySummary", "updateLivePrices"];

/** v1.1.19 (M12) / v1.1.24: removes only this system's triggers (monitor, summaries and, v1.1.196, live prices). */
function deleteSystemTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(t => SYSTEM_TRIGGER_HANDLERS.indexOf(t.getHandlerFunction()) !== -1)
    .forEach(t => ScriptApp.deleteTrigger(t));
}

/* ======================================================================
 * OTHER INCOMES AND DEDUCTIONS — v1.1.59
 * Lines of { label, amount, currency }, as many as needed (up to MONEY_LINES_MAX), in DOP, USD or EUR — the currencies
 * the Dashboard has live rates for. Configuration keeps the lines and their totals per currency; the Dashboard and the
 * summaries convert those totals at their rates.
 * ====================================================================== */
const OTHER_MONEY_CURRENCIES = ['DOP', 'USD', 'EUR'];
const MONEY_LINES_MAX = 10;

function normalizeMoneyLines(list) {
  return (Array.isArray(list) ? list : []).filter(x => x && Number(x.amount) > 0)
    .map(x => ({ label: String(x.label || '').trim().slice(0, 40), amount: +Number(x.amount).toFixed(2),
      currency: OTHER_MONEY_CURRENCIES.indexOf(x.currency) !== -1 ? x.currency : 'DOP' }))
    .slice(0, MONEY_LINES_MAX);
}

function moneyLineTotals(list) {
  const t = { DOP: 0, USD: 0, EUR: 0 };
  normalizeMoneyLines(list).forEach(x => { t[x.currency] += x.amount; });
  Object.keys(t).forEach(c => { t[c] = +t[c].toFixed(2); });
  return t;
}

/** DOP-equivalent of a list, at the given rates ({ USD, EUR } in DOP). */
function moneyLinesDop(list, rates) {
  const t = moneyLineTotals(list);
  return t.DOP + t.USD * (Number(rates && rates.USD) || 0) + t.EUR * (Number(rates && rates.EUR) || 0);
}

/** Configuration rows with each list's totals per currency (the Dashboard's named ranges). */
function moneyTotalsRows(config) {
  const inc = moneyLineTotals(config.otherIncomes), ded = moneyLineTotals(config.otherDeductions);
  return OTHER_MONEY_CURRENCIES.map(c => ['otherIncome' + c, inc[c]]).concat(OTHER_MONEY_CURRENCIES.map(c => ['otherDeduction' + c, ded[c]]));
}

function describeMoneyLines(list) {
  const lines = normalizeMoneyLines(list);
  return lines.length ? lines.map(x => (x.label ? x.label + ' ' : '') + x.amount + ' ' + x.currency).join('; ') : 'none';
}
