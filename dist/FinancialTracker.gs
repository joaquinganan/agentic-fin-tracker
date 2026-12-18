/**
 * Financial Tracker v1.1.177 — https://github.com/joaquinganan/agentic-fin-tracker
 *
 * ONE file: in Extensions › Apps Script, this is the only code file of the project.
 * To update: select everything in this file (Ctrl+A), paste the new version, save (Ctrl+S).
 *
 * Generated from src/ by `npm run bundle` — edit src/, not this file.
 */

// ====================================================================================================
// 01_main.gs
// ====================================================================================================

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
const SCRIPT_VERSION = "1.1.177"; // bump on every release (v1.1.19 fixed it being stuck at 1.1.12)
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
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    Logger.log("Another run is in progress — skipped.");
    safeAlert("⏳ Another run is already in progress. Wait for its summary before starting a new one.");
    return undefined;
  }
  RUN_STARTED_AT = runClock();   // v1.1.36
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
function runProtectedSheets() { return [TRANSACTIONS_SHEET, 'Bank Transfers', INCOMING_SHEET, INVESTMENT_LEDGER_SHEET]; }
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
    banksToTrack: existing.banksToTrack || {},
    notifyEnabled: existing.notifyEnabled, notifyMonthly: existing.notifyMonthly, notifyEmail: existing.notifyEmail,
    notifyHour: existing.notifyHour, notifySections: existing.notifySections,
    otherIncomes: existing.otherIncomes, otherDeductions: existing.otherDeductions, cards: existing.cards   // v1.1.59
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

          <div class="section-title">💳 Credit Cards</div>
          <div class="hint" style="margin:-4px 0 10px">The credit cards you have with each bank (if any), and the day each statement
            closes and the day payment is due. They feed the Dashboard's card table and the cashback tips.
            More than one card from a bank: "+ Another card". To remove one, pick "No credit card".</div>
          <div id="cardsBox"></div>

          <div class="section-title">🔐 PDF Statements</div>
          <div class="form-group">
            <label for="pdfPassword">Password of your PDF statements (optional)</label>
            <input type="password" id="pdfPassword" maxlength="100" autocomplete="new-password" placeholder="${hasPdfPassword ? 'A password is saved — leave empty to keep it' : 'Your cédula, digits only'}">
            <div class="hint">Some banks (BDI, BHD, Popular) send statements locked with your cédula. Kept in your own private
              script properties, never in a sheet or an email: only your Google account can read it.</div>
            ${hasPdfPassword ? '<div class="checkbox-item" style="margin-top:8px"><input type="checkbox" id="pdfPasswordRemove"><label for="pdfPasswordRemove">Delete the saved password</label></div>' : ''}
          </div>

          <div class="section-title">📬 Summary Emails</div>
          <div class="checkbox-item" style="margin-bottom:8px">
            <input type="checkbox" id="notifyEnabled" onchange="refresh()">
            <label for="notifyEnabled">Daily — a summary of the previous day, every morning</label>
          </div>
          <div class="checkbox-item" style="margin-bottom:12px">
            <input type="checkbox" id="notifyMonthly" onchange="refresh()">
            <label for="notifyMonthly">Monthly — the previous month, on the 1st</label>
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
              The monthly email covers the whole previous calendar month.</div>
          </div>

          <div class="buttons">
            <button type="submit" class="btn-primary" id="saveBtn">✅ Save Configuration</button>
            <button type="button" class="btn-secondary" onclick="google.script.host.close()">Cancel</button>
          </div>
          <div id="status" class="status"></div>
        </form>
      </div>
      <script>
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
          show('notifyBox', el('notifyEnabled').checked || el('notifyMonthly').checked);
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
        function renderCards() {
          const keep = readCards();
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
          if (EXISTING.notifyEmail && EXISTING.notifyEmail !== EXISTING.email) setVal('notifyEmail', EXISTING.notifyEmail);
          setVal('notifyHour', EXISTING.notifyHour);
          if (EXISTING.notifySections) {
            SECTIONS.forEach(function(k) { if (k in EXISTING.notifySections) el('sec_' + k).checked = !!EXISTING.notifySections[k]; });
          }
          renderCards();
          applyCards(EXISTING.cards);
          refresh();
        })();

        el('setupForm').addEventListener('submit', function(e) {
          e.preventDefault();
          const statusEl = el('status');
          const fail = function(msg) { statusEl.className = 'status error'; statusEl.textContent = '❌ ' + msg; };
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
            notify: {
              enabled: el('notifyEnabled').checked, monthly: el('notifyMonthly').checked, email: el('notifyEmail').value.trim(),
              hour: parseInt(el('notifyHour').value, 10), sections: sections
            },
            timestamp: new Date().toISOString()
          };
          // v1.1.27: like the other long actions, the window closes right away and the
          // sheet shows the progress (toasts) and a summary when it finishes.
          el('saveBtn').disabled = true;
          statusEl.className = 'status info';
          statusEl.textContent = '⏳ Saving and rebuilding the Dashboard in the background — follow the progress at ' +
            'the bottom-right of the sheet; a summary pops up when it finishes. This window will close.';
          google.script.run
            .withFailureHandler(function(error) { fail('Error: ' + error); el('saveBtn').disabled = false; })
            .saveSetupConfig(config);
          setTimeout(function() { google.script.host.close(); }, 1500);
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
    refreshHoldings();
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

function saveSetupConfig(config) {
  // v1.1.27: the wizard window closes right away (like Monitor by Date Range), so
  // everything the user needs to know is reported here: toasts while it works, and
  // a summary alert (or the error) at the end. Runs under the run lock and rebuilds
  // the Dashboard so new income, deductions and cards show at once.
  const problem = validateSetupInput(config);
  if (problem) {
    safeAlert("❌ Setup not saved: " + problem);
    return false;
  }
  return withRunLock(() => {
    try {
      safeToast("Saving your configuration...", "📊 Financial Tracker", -1);
      getOrCreateSheet(CONFIG_SHEET);
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sheet = ss.getSheetByName(CONFIG_SHEET);
      sheet.clear();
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
        ["cards", JSON.stringify((config.cards || []).filter(c => c && c.product && c.product !== 'none').map(c => ({ bank: c.bank, product: c.product,
          closeDay: Number(c.closeDay) || null, dueDay: Number(c.dueDay) || null,
          name: c.product === 'other' ? String(c.name || '').trim() : '', cashback: c.product === 'other' ? Number(c.cashback) || 0 : null })))],
        ["setupDate", config.timestamp || new Date().toISOString()],
        ["notifyEnabled", !!n.enabled],
        ["notifyMonthly", !!n.monthly],
        ["notifyEmail", String(n.email || '').trim()],
        ["notifyHour", Number(n.hour) || 8],
        ["notifySections", JSON.stringify(Object.assign({}, SUMMARY_SECTIONS_DEFAULT, n.sections || {}))]
      ]);
      sheet.getRange(1, 1, rows.length, 2).setValues(rows);
      ensureConfigNamedRanges();
      savePdfPassword(config.pdfPassword);   // v1.1.97: to the user properties — it is not one of the rows above
      Logger.log("✅ Config saved successfully");

      safeToast("Preparing sheets and daily triggers...", "📊 Financial Tracker", -1);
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
      createTrigger();
      ensureSheetOrder();

      safeToast("Rebuilding the Dashboard...", "📊 Financial Tracker", -1);
      buildOrRefreshDashboard();          // also lands on the Dashboard
      safeToast("Done.", "📊 Financial Tracker", 3);
      safeAlert(setupSavedMessage(getConfig(), ss));
      return true;
    } catch (error) {
      Logger.log("❌ Error saving config: " + error);
      safeAlert("❌ Setup could not finish: " + error + "\nWhatever was saved before the error is kept — run the Setup Wizard again.");
      return false;
    }
  });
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
    'Raw_<BANK> sheet, Bank Transfers, Incoming Transfers, Dashboard, Pivot, monthly summaries, Custom Rules, Unrecognized, the ' +
    'record of emails already read, and the daily triggers (update and summary email). It cannot be undone.\n\n' +
    'Kept: the investment tabs (Investment Ledger, Holdings, Portfolio History, Investment Accounts) — ' +
    'they hold what you typed, which no email can bring back. Continue?',
    ui.ButtonSet.YES_NO);
  
  if (response === ui.Button.YES) {
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const fixedNames = new Set([
        CONFIG_SHEET, TRANSACTIONS_SHEET, "Bank Transfers", INCOMING_SHEET, "Dashboard",   // v1.1.53: Incoming
        "Pivot - Category x Bank", CUSTOM_RULES_SHEET,
        UNRECOGNIZED_SHEET, READ_LOG_SHEET   // v1.1.49: without these, re-reading after a reset skipped every email
      ]);
      const toDelete = ss.getSheets().filter(s => {
        const name = s.getName();
        return fixedNames.has(name) || name.startsWith("Raw_") || name.startsWith("Summary-");
      });
      toDelete.forEach(s => {
        // Apps Script requires at least one sheet to remain in the workbook.
        if (ss.getSheets().length > 1) ss.deleteSheet(s);
      });
      deleteSystemTriggers(); // v1.1.19 (M12) / v1.1.24: only this system's triggers
      PropertiesService.getScriptProperties().deleteProperty(LAST_RUN_PROPERTY);   // v1.1.49: no "last update" from before the reset
      savePdfPassword({ remove: true });   // v1.1.97
      ui.alert("✅ System reset (" + toDelete.length + " sheet(s) deleted). Run Setup Wizard to start again.");
    } catch (error) {
      ui.alert("❌ Error: " + error);
    }
  }
}

// ============================================
// HELPER FUNCTIONS
// ============================================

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
      } else if (key === 'notifyHour') {
        config.notifyHour = parseInt(value, 10);
      } else if (key === 'notifySections') {
        try { config.notifySections = JSON.parse(value); } catch (e) { config.notifySections = null; }
      } else if (key) {
        config[key] = value;
      }
    }
    if (!config.incomeCurrency) config.incomeCurrency = 'USD';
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
    if (!(config.notifyHour >= 0 && config.notifyHour <= 23)) config.notifyHour = 8;
    config.notifySections = Object.assign({}, SUMMARY_SECTIONS_DEFAULT, config.notifySections || {});
    config.notifyEmail = String(config.notifyEmail || '').trim();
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
  const sheet = buildOrRefreshDashboard();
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
}

const SYSTEM_TRIGGER_HANDLERS = ["runGmailMonitor", "sendDailySummary", "sendMonthlySummary"];

/** v1.1.19 (M12) / v1.1.24: removes only this system's triggers (monitor + daily summary). */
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

// ====================================================================================================
// 02_categorizer.gs
// ====================================================================================================

/**
 * CATEGORIZER MODULE
 * Handles transaction categorization with extensible rules
 */

/**
 * v1.1.70: the categories were rebuilt — 25 categories in 8 groups (CATEGORY_GROUPS), agreed by both users after
 * looking at a year of real rows. Why:
 *  - 'Dining/Delivery + Entertainment + Other' was the fallback (v1.1.5), so every merchant the tracker didn't know
 *    landed there, next to restaurants: in one user's file it held half of all spending (shopping, a whole trip,
 *    delivery, bars…). The fallback is now 'Unclassified', so what isn't recognized stays visible.
 *  - the combined categories are split where they hid different decisions: food (groceries · restaurants · delivery),
 *    mobility (ride apps · public transport · fuel), care (health · personal care · pets · gym) and lifestyle.
 *  - each category says whether it is FIXED (a bill that comes every month) — the Dashboard, the daily and the monthly
 *    summary read it from here instead of two lists of their own that had drifted apart (Electricity was fixed in the
 *    summaries but not on the Dashboard).
 *  - 'Payments to people' has no keywords: it is chosen by hand or with a Custom Rule ('Travel' too, until v1.1.71
 *    gave it airlines, airports and lodging sites).
 * The keywords of each old category moved to the new one they belong to; categories saved with an old name are moved
 * by Recategorize (LEGACY_CATEGORIES below). Categories from before (v1.1.4 → v1.1.69): Rent, Gym + Calisthenics,
 * Telecommunications, Streaming & Subscriptions, Electricity, Groceries + Barbershop,
 * Dining/Delivery + Entertainment + Other, Vehicle Gas, Health + Vet + Pharmacy, Transportation.
 *
 * Names are in English (v1.1.4); keywords stay in Spanish — they match Spanish bank-email text.
 * Each category: group, fixed, keywords, icon, color = chip [background, text] in the data sheets (v1.1.28).
 * DEFAULT_CATEGORIES is in DISPLAY order (by group); the order keywords are tried in is CATEGORY_MATCH_ORDER.
 */
const CATEGORY_GROUPS = ['Housing', 'Food', 'Mobility', 'Health & care', 'Lifestyle', 'Travel', 'Bank & debt', 'Other'];

const DEFAULT_CATEGORIES = {
  // ---- Housing
  'Rent & housing': {
    // v1.1.19: removed bare 'RENT' and 'RENTA' — substring matches sent
    // "AUTO RENT A CAR" (verified) and similar to Rent, a FIXED category.
    // A landlord is matched by a Custom Rule (e.g. the landlord's name),
    // which is how real rent payments have been categorized all along.
    // v1.1.70: repairs are NOT here (a one-off in a fixed category inflates the month-end pace) — Shopping & home.
    // v1.1.71: cooking gas for the home (Lusergas).
    group: 'Housing', fixed: true,
    keywords: ['ALQUILER', 'ARRENDAMIENTO', 'CONDOMINIO',
               'LUSERGAS'],
    icon: '🏠', color: ['#EDE9E4', '#57534E']
  },
  'Utilities': {
    // v1.1.19: removed bare 'LUZ' — "LUZ DE LUNA CAFE" landed here
    // (verified). The three distributors below cover every real bill.
    // v1.1.70: water too (CAASD, CORAASAN, INAPA — public utilities). Laundry is not a bill: Shopping & home.
    group: 'Housing', fixed: true,
    keywords: ['EDESUR', 'EDENORTE', 'EDEESTE', 'ELECTRICIDAD', 'CAASD', 'CORAASAN', 'INAPA'],
    icon: '💡', color: ['#FEF9C3', '#854D0E']
  },
  'Phone & internet': {
    // v1.1.5: merged Internet + Mobile Data. 'CLARO' bare (not just
    // 'CLARO MOVIL') so "CLARO P REC" (Claro Prepago Recarga, a real
    // merchant descriptor) matches too.
    group: 'Housing', fixed: true,
    keywords: ['INTERNET', 'WIFI', 'BANDA ANCHA', 'CLARO INTERNET',
               'DATOS MOVILES', 'RECARGA', 'PLAN MOVIL', 'CLARO MOVIL', 'CLARO', 'PREPAGO', 'ALTICE'],
    icon: '📶', color: ['#F3E8FF', '#7E22CE']
  },
  // ---- Food
  'Groceries': {
    // v1.1.23: 'POLA' — Supermercados Pola ("SM POLA INDEPENDENCIA"); whole word
    group: 'Food', fixed: false,
    keywords: ['SUPER', 'CARREFOUR', 'JUMBO', 'BRAVO', 'MERCADO', 'FRUTAS',
               'SUPERMERCADOS NACIONAL', 'SM NACIONAL', 'LA SIRENA', 'PLAZA LAMA', 'IBERIA',
               'APREZIO', 'LA FUENTE', 'PRICESMART', 'HIPER OLE', '365 EL CACIQUE', 'HOLA PLAZA', 'POLA',
               'COLMADO', 'PANADERIA', 'MINIMARKET', 'MINI MARKET',
               'SURTIDORA', 'ALMACENES', 'ALM UNIDOS', 'EXITO JUNIN', 'MARKET PASTEUR'],
    icon: '🛒', color: ['#FFF4E5', '#B45309']
  },
  'Restaurants & cafés': {
    // v1.1.15: 'BONJOUR' is matched before Fuel & vehicle (see CATEGORY_MATCH_ORDER) so "BONJOUR TOTAL ARENOSO" (the
    // convenience store) never reaches Fuel's bare 'TOTAL'.
    // v1.1.5: Krispy Kreme and IKEA Restaurant from real data ('IKEA REST' before Shopping's 'IKEA').
    // v1.1.71: chains and cafés from reviewed Unclassified rows; 'TST' (whole word) is Toast, a restaurant-only
    // payment system ("TST*<restaurant>"); 'PIZZER' — banks cut "PIZZERIA" short.
    group: 'Food', fixed: false,
    keywords: ['RESTAURANTE', 'RESTAURANT', 'PIZZERIA', 'BURGER', 'COMIDA', 'FOOD', 'CAFE', 'SUSHI', 'POLLO',
               'HELADOS BON', 'BONJOUR', 'MCDONALD', 'BURGER KING', 'KFC', 'PIZZA HUT', 'PIZZARELLI', 'SUBWAY', 'POLLOS VICTORINA',
               'COMEDOR', 'WENDYS', 'JADE TERIYAKI', 'SWEETFROG', 'SWEET FROG', 'KRISPY KREME', 'IKEA REST',
               'CAFETERIA', 'HELADERIA', 'STARBUCKS',
               'MC DONALD', "WENDY'S", 'IN&OUT', 'TST', 'COFFEE', 'CAFFE', 'PIZZER', 'PARRILLA', 'CARNES PARR',
               'EMPANADA', 'AREPA', 'PASTELITO', 'DESSERT', 'WAFFLE', 'HAAGEN', 'BASKIN', 'PRALINE', 'GRANIER',
               'CACHAREPA', 'COLAITO', 'GOYURT', 'TRUFA', 'CALCALI', 'BARRA PAYAN', 'DEQUESON', 'PANCHOCHA',
               'TODO FRESA', 'SABOR LLANERO', 'GO FRESH'],
    icon: '🍽️', color: ['#FFE4E6', '#BE123C']
  },
  'Delivery': {
    // v1.1.17: bare 'UBER EATS' (space, no asterisk) — "UBER EATS-W*UBER EATS- SANTO DOMINGO DOM" matched neither
    // 'UBER*EATS' nor 'UBEREATS' and fell through to the rides' bare 'UBER'. Delivery is matched before the rides.
    // v1.1.5: every PedidosYa* order is food. v1.1.70: 'DIDI FOOD' here (it went to Dining through 'FOOD' before).
    group: 'Food', fixed: false,
    keywords: ['UBER*EATS', 'UBEREATS', 'UBER EATS', 'PEDIDOSYA', 'DIDI FOOD', 'GLOVO', 'DELIVERY'],
    icon: '🛵', color: ['#FFEDD5', '#9A3412']
  },
  // ---- Mobility
  'Ride apps & taxis': {
    // v1.1.20: 'DIDI' — real POPULAR rows in COP ("DiDi CO Ride", "DL*DIDI RIDES", "DLO*Didi"). Whole word (4 letters).
    // v1.1.23: Uber rides billed through PayPal ("PAYPAL *UBERBV", "PAYPAL *UBER BV")
    group: 'Mobility', fixed: false,
    keywords: ['UBER', 'UBER*RIDES', 'UBER*TRIP', 'DIDI', 'TAXI', 'MOTOCONCHO', 'UBERBV', 'UBER BV', 'CABIFY', 'INDRIVE',
               'APTPRA'],
    icon: '🚕', color: ['#EAF1FE', '#1D4ED8']
  },
  'Public transport & parking': {
    // v1.1.23: 'METRO' alone is transit; the Metro Plaza mall ("ALISS METRO PZA") is matched first by Shopping & home
    // v1.1.71: 'PARKIN' — banks cut "PARKING" short; RD Vial (tolls); 'LASA' whole word (an airport parking operator)
    group: 'Mobility', fixed: false,
    keywords: ['BUS', 'METRO', 'PARKING', 'PARQUEO', 'GUAGUA', 'TELEFERICO', 'OMSA',
               'PARKIN', 'RDVIAL', 'LASA'],
    icon: '🚇', color: ['#E0F2FE', '#075985']
  },
  'Fuel & vehicle': {
    // v1.1.15: bare 'TOTAL' and 'NEXT LINCOLN' (a gas-station brand, "NEXT LINCOLN GASOPOLIS" from LAFISE, bare "NEXT
    // LINCOLN" from POPULAR). 'TOTAL' is safe because Restaurants & cafés ('BONJOUR') is matched first.
    group: 'Mobility', fixed: false,
    keywords: ['SHELL', 'HESS', 'PUMA', 'TEXACO', 'GASOLINA', 'COMBUSTIBLE', 'FUEL',
               'TOTALENERGIES', 'TOTAL', 'NEXT LINCOLN', 'GASOLINERA', 'PEAJE', 'PASO RAPIDO',
               'GRUPO COMETA'],
    icon: '⛽', color: ['#E2E8F0', '#334155']
  },
  // ---- Health & care
  'Health & pharmacy': {
    // v1.1.23: 'FARMA' (FARMA VALUE…), 'FARM' whole word (FARM CAROL…), labs and clinics (ANALISA, CTRO ESPEC MED)
    // v1.1.71: 'DROGUERIA' (a pharmacy in Colombia); 'POPULAR CAROL' — Farmacia Carol through Banco Popular's
    // terminal ("BANCO POPULAR CAROL AV. I"); 'CAROL' alone is still not a pharmacy.
    group: 'Health & care', fixed: false,
    keywords: ['FARMACIA', 'FCIA', 'DOCTOR', 'MEDICO', 'HOSPITAL', 'CLINICA', 'SALUD',
               'MEDICINAS', 'MEDICAR', 'GBC', 'LOS HIDALGOS',
               'FARMAX', 'FARMAXTRA', 'CRUZ VERDE', 'FARMATODO', 'FARMAVALUE', 'FARMA', 'FARM', 'ANALISA', 'LABORATORIO',
               'ESPEC MED', 'ODONTO', 'DENTAL', 'OPTICA',
               'DROGUERIA', 'CLINICORP', 'POPULAR CAROL'],
    icon: '🏥', color: ['#E8F5E9', '#2E7D32']
  },
  'Personal care': {
    group: 'Health & care', fixed: false,
    keywords: ['BARBERIA', 'BARBER', 'SALON', 'PELUQUERIA', 'SPA'],
    icon: '💈', color: ['#FDF4FF', '#86198F']
  },
  'Pets': {
    // v1.1.18: 'LA CASITA DE' (a vet clinic) — POPULAR cuts the name short, so the shorter keyword covers every bank.
    // Matched before Health & pharmacy, so "CLINICA VETERINARIA" is a vet, not a clinic.
    group: 'Health & care', fixed: false,
    keywords: ['VETERINARIA', 'VET', 'LA CASITA DE', 'PET SHOP', 'PETSHOP', 'MASCOTA',
               'ARENA DE GATOS'],
    icon: '🐾', color: ['#ECFCCB', '#3F6212']
  },
  'Gym': {
    // v1.1.70: the membership and the trainer only — sports gear is Shopping & home (a one-off in a fixed category
    // inflates the month-end pace of the daily summary)
    group: 'Health & care', fixed: true,
    keywords: ['GYM', 'GIMNASIO', 'CALISTENIA', 'FITNESS', 'CROSSFIT', 'PILATES', 'YOGA', 'ENTRENADOR',
               'FITNES'],
    icon: '💪', color: ['#CCFBF1', '#0F766E']
  },
  // ---- Lifestyle
  'Subscriptions': {
    // v1.1.15: 'AMAZON PRIME' only — bare 'AMAZON' is a purchase (Shopping & home), matched after this.
    // v1.1.23: 'GOOGLE' — real POPULAR USD rows "Google" / "GOOGLE *Google" (Google One/Play)
    group: 'Lifestyle', fixed: true,
    keywords: ['NETFLIX', 'SPOTIFY', 'DISNEY', 'HBO', 'AMAZON PRIME', 'PRIME VIDEO', 'SUSCRIPCION',
               'YOUTUBE PREMIUM', 'OPENAI', 'ANTHROPIC', 'CLAUDE.AI', 'GOOGLE', 'ICLOUD', 'APPLE.COM/BILL', 'PARAMOUNT',
               'LINKEDIN', 'PORKBUN', 'VOCAL STAR'],
    icon: '🎬', color: ['#E0E7FF', '#3730A3']
  },
  'Shopping & home': {
    // v1.1.5 (Clothing's keywords), v1.1.15 (bare 'AMAZON'), v1.1.23 (ALISS and the Metro Plaza mall — matched before
    // Public transport's 'METRO'). v1.1.70: home and hardware stores too; repairs and sports gear belong here.
    group: 'Lifestyle', fixed: false,
    keywords: ['AMAZON', 'ROPA', 'ZAPATOS', 'ADIDAS', 'NIKE', 'PUMA STORE', 'ZARA', 'FASHION', 'BOUTIQUE', 'TIENDA',
               'ALISS', 'METRO PZA', 'METRO PLZA', 'METRO PLAZA', 'IKEA', 'H&M', 'HYM', 'SHEIN', 'TEMU', 'ALIEXPRESS', 'EBAY',
               'FERRETERIA', 'CORRIPIO', 'LAVANDERIA', 'DEPORTES',
               'MINISO', 'DOLLARCITY', 'BERSHKA', 'NAPPA', 'CECOMSA', 'DOWNTOWN CENTER', 'INSTRUMENTOS', 'AMOROSSA',
               'PRINTERIA', 'PARTY FIESTA'],
    icon: '🛍️', color: ['#FDF2F8', '#9D174D']
  },
  'Leisure & going out': {
    // v1.1.71: game stores (ENEBA — also "PAYPAL *ENEBA" —, Driffle, Eldorado.gg) and Smart Ticket
    group: 'Lifestyle', fixed: false,
    keywords: ['CINE', 'CINEMA', 'PELICULAS', 'CONCIERTO', 'ENTRETENIMIENTO', 'BAR', 'PUB', 'TEATRO', 'DISCOTECA',
               'CERVECERIA', 'BREWERY', 'TICKETMASTER',
               'SMART TICKET', 'DAVE BUSTERS', 'DAVE & BUSTER', 'ENEBA', 'DRIFFLE', 'ELDORADO'],
    icon: '🎉', color: ['#EDE9FE', '#5B21B6']
  },
  'Education & books': {
    // v1.1.24 removed 'Education' (unused then); v1.1.70 brings it back as a default. A Custom Rule named "Education"
    // is moved to this name by Recategorize.
    group: 'Lifestyle', fixed: false,
    keywords: ['COURSERA', 'UDEMY', 'EDX', 'DUOLINGO', 'LIBRERIA', 'BOOKSTORE', 'UNIVERSIDAD', 'COLEGIO', 'ACADEMIA'],
    icon: '📚', color: ['#F0FDFA', '#115E59']
  },
  // ---- Travel
  'Travel': {
    // v1.1.70: chosen by hand or with a Custom Rule (agreed): a trip's purchases keep the category of what they are.
    // v1.1.71: what is only a trip — airlines, airports ('AIRPOR': cut short), lodging sites — is recognized. Tried
    // after Restaurants, Shopping and Public transport, so a meal or the parking at an airport keeps its own category.
    group: 'Travel', fixed: false,
    keywords: ['ARAJET', 'JETBLUE', 'AVIANCA', 'COPA AIR', 'AMERICAN AIR', 'DELTA AIR', 'UNITED AIR', 'SPIRIT AIR',
               'AIRBNB', 'BOOKING.COM', 'EXPEDIA', 'AIRPOR'],
    icon: '✈️', color: ['#ECFEFF', '#155E75']
  },
  // ---- Bank & debt
  'Bank fees & taxes': {
    // v1.1.70: a transfer's own tax-and-commission row ("BDI — impuesto y comisión de transferencia") lands here by
    // itself (autoTransferCategory); these keywords are for card charges
    group: 'Bank & debt', fixed: false,
    keywords: ['COMISION', 'IMPUESTO', 'CARGO POR', 'INTERESES', 'MEMBRESIA ANUAL', 'CARGO ANUAL'],
    icon: '🏦', color: ['#F1F5F9', '#475569']
  },
  'Loan payments': {
    // v1.1.70: "Pago de préstamo …" transfers (Scotiabank, Banreservas — v1.1.69) land here by themselves
    group: 'Bank & debt', fixed: true,
    keywords: [],
    icon: '📄', color: ['#FEE2E2', '#991B1B']
  },
  'Insurance': {
    group: 'Bank & debt', fixed: true,
    keywords: ['SEGURO', 'ASEGURADORA', 'POLIZA'],
    icon: '🛡️', color: ['#EEF2FF', '#4338CA']
  },
  // ---- Other
  'Cash': {
    // v1.1.70: its own category (agreed); a Custom Rule moves it for whoever prefers Leisure & going out
    group: 'Other', fixed: false,
    keywords: ['CASH WITHDRAWAL', 'CODIGO CASH', 'CÓDIGO CASH', 'CAJERO', 'ATM'],
    icon: '💵', color: ['#DCFCE7', '#166534']
  },
  'Government & procedures': {
    group: 'Other', fixed: false,
    keywords: ['DGII', 'JCE', 'PASAPORTE', 'INTRANT', 'MIGRACION', 'MINISTERIO', 'AYUNTAMIENTO', 'MARBETE', 'EMBAJADA',
               'PROCURADURIA'],
    icon: '🏛️', color: ['#F5F5F4', '#44403C']
  },
  'Payments to people': {
    // v1.1.70: a transfer to a person that fits no other category — chosen by hand or with a Custom Rule on the name.
    // Transfers are never put here by themselves: one without a category stays in "Transfers to review".
    group: 'Other', fixed: false,
    keywords: [],
    icon: '🤝', color: ['#F0FDF4', '#15803D']
  },
  'Unclassified': {
    // v1.1.70: the fallback — a merchant no keyword knows. Add a Custom Rule (or pick a category) to move it.
    group: 'Other', fixed: false,
    keywords: [],
    icon: '❓', color: ['#FEF2F2', '#B91C1C']
  }
};

/**
 * v1.1.70: the order keywords are tried in — first match wins. It is NOT the display order: several past fixes depend
 * on one category being tried before another, and those pairs now sit in different groups:
 *   Delivery ('UBER EATS', 'DIDI FOOD') before Ride apps ('UBER', 'DIDI');
 *   Restaurants ('BONJOUR' — a store inside a gas station) before Fuel ('TOTAL');
 *   Shopping ('METRO PLAZA' — a mall) before Public transport ('METRO');
 *   Subscriptions ('AMAZON PRIME') before Shopping ('AMAZON');  Restaurants ('IKEA REST') before Shopping ('IKEA');
 *   Pets ('VETERINARIA') before Health ('CLINICA');  Shopping ('PUMA STORE') before Fuel ('PUMA').
 * The rest keeps the relative order the old categories had. Every category with keywords is listed once (tested).
 */
const CATEGORY_MATCH_ORDER = ['Rent & housing', 'Gym', 'Phone & internet', 'Subscriptions', 'Utilities', 'Groceries',
  'Personal care', 'Delivery', 'Restaurants & cafés', 'Leisure & going out', 'Shopping & home', 'Fuel & vehicle', 'Pets',
  'Health & pharmacy', 'Ride apps & taxis', 'Public transport & parking', 'Travel', 'Education & books', 'Insurance',
  'Government & procedures', 'Cash', 'Bank fees & taxes'];

const FALLBACK_CATEGORY = 'Unclassified';
// v1.1.70: money that moves but isn't spent, apart from Exclude: deposits to a broker (Investment Accounts' deposit
// keyword). Like Exclude, it is never a spending row; the Dashboard shows it among the movements.
const INVESTMENT_CATEGORY = 'Investments & savings';

/**
 * v1.1.70: categories saved before this version → the new ones. A one-to-one name moves as it is. A name that merged
 * several kinds of spending moves to the new category the keywords find, when that is one of its own (`within`), or
 * else to its main one (`to`): a hand-set "Groceries + Barbershop" on a barbershop stays a barbershop.
 */
const LEGACY_CATEGORIES = {
  'Rent': { to: 'Rent & housing' },
  'Gym + Calisthenics': { to: 'Gym' },
  'Telecommunications': { to: 'Phone & internet' },
  'Streaming & Subscriptions': { to: 'Subscriptions' },
  'Electricity': { to: 'Utilities' },
  'Vehicle Gas': { to: 'Fuel & vehicle' },
  'Education': { to: 'Education & books' },
  'Groceries + Barbershop': { to: 'Groceries', within: ['Groceries', 'Personal care'] },
  'Health + Vet + Pharmacy': { to: 'Health & pharmacy', within: ['Health & pharmacy', 'Pets'] },
  'Transportation': { to: 'Ride apps & taxis', within: ['Ride apps & taxis', 'Public transport & parking', 'Fuel & vehicle'] },
  'Dining/Delivery + Entertainment + Other': { to: 'Unclassified',
    within: ['Restaurants & cafés', 'Delivery', 'Leisure & going out', 'Shopping & home'] }
};

/**
 * v1.1.19: SHARED KEYWORD ENGINE — used by categorization, Custom Rules,
 * type detection and the promotional/non-transactional/declined filters
 * (03_gmailMonitor.gs), so every keyword list follows one matching rule.
 *
 * Why: plain substring matching caused a whole class of bugs — 'ACH' matched
 * inside "CACHAREPA", 'RENT' inside "AUTO RENT A CAR", 'ROPA' inside
 * "EUROPA", 'BUS' inside "BUSINESS". Rule now:
 *   - keywords of 4 or fewer letters/digits (BAR, BUS, VET, ACH, OTP, UBER…)
 *     must match as a WHOLE WORD — the characters on each side must not be
 *     a letter or digit ('*', '-', space, start/end of text all count as
 *     boundaries, so "UBER*RIDES" still matches 'UBER');
 *   - longer keywords keep SUBSTRING matching, which several rely on on
 *     purpose ('SUPER' → SUPERMERCADO, 'FARMAX' → FARMAXTRA, 'TOTAL' →
 *     "TOTALENERGIES"-style descriptors).
 * Regexes are compiled once and cached per keyword.
 */
const KEYWORD_WORD_CHARS = 'A-Z0-9ÁÉÍÓÚÑÜ';
const KEYWORD_WHOLE_WORD_MAX_LEN = 4;
const _keywordRegexCache = {};

/**
 * Uppercase + v1.1.23 spacing rules, applied to BOTH the text and every
 * keyword: spaces around '*' are removed ("UBER * EATS" → "UBER*EATS" — real
 * LAFISE rows fell to Transportation because of the spaces) and runs of
 * whitespace collapse to one space.
 */
function normalizeKeyword(keyword) {
  return String(keyword === null || keyword === undefined ? '' : keyword)
    .toUpperCase().replace(/\s*\*\s*/g, '*').replace(/\s+/g, ' ').trim();
}

function keywordMatches(upperText, keyword) {
  const kw = normalizeKeyword(keyword);
  if (!kw || !upperText) return false;       // an empty keyword never matches (see C4 fix below)
  const coreLen = kw.replace(new RegExp('[^' + KEYWORD_WORD_CHARS + ']', 'g'), '').length;
  if (coreLen > KEYWORD_WHOLE_WORD_MAX_LEN) return upperText.includes(kw);
  let re = _keywordRegexCache[kw];
  if (!re) {
    const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp('(^|[^' + KEYWORD_WORD_CHARS + '])' + esc + '(?=$|[^' + KEYWORD_WORD_CHARS + '])');
    _keywordRegexCache[kw] = re;
  }
  return re.test(upperText);
}

/** Returns the first keyword in `keywords` that matches, or null. */
function findMatchingKeyword(upperText, keywords) {
  for (const kw of keywords || []) {
    if (keywordMatches(upperText, kw)) return kw;
  }
  return null;
}

/**
 * Main categorization function — DEFAULT_CATEGORIES only, evaluated in
 * CATEGORY_MATCH_ORDER (v1.1.70; declaration order before — order matters, see the notes above it).
 * v1.1.5: fallback changed from 'Other' to FALLBACK_CATEGORY ('Unclassified' since v1.1.70).
 * v1.1.19: the old `customRules` (merged defaults + Custom Rules) parameter
 * is gone. Every caller already runs findCustomRuleOverride() FIRST, so the
 * merged rules could only ever be reached when no custom rule matched — at
 * which point they were identical to the defaults. Also uses the shared
 * keyword engine above instead of raw substring matching.
 */
function categorizeTransaction(text) {
  if (!text) return FALLBACK_CATEGORY;
  const upperText = normalizeKeyword(text);
  for (const category of CATEGORY_MATCH_ORDER) {
    if (findMatchingKeyword(upperText, DEFAULT_CATEGORIES[category].keywords)) {
      return category;
    }
  }
  return FALLBACK_CATEGORY;
}

/**
 * v1.1.70: a category for a Transfer the tracker can name by itself (transfers otherwise only get one from a Custom
 * Rule or by hand): a bank's own tax-and-commission row, a loan installment, or a deposit to a broker listed in
 * Investment Accounts (`investmentKeywords`: their deposit keywords). '' when it is none of them.
 */
// v1.1.80: also BANESCO's statement rows — the 0.15% tax (Ley 288-04) and the interest withheld — so Recategorize keeps them
const TRANSFER_FEE_RE = /\bimpuestos?\s+y\s+comisi[óo]n|\bLey\s*288-?04\b|\bretenci[óo]n\s+de\s+intereses\b/i;
const LOAN_PAYMENT_RE = /^\s*pago de pr[ée]stamo\b/i;
function autoTransferCategory(text, investmentKeywords) {
  const t = String(text || '');
  const upper = t.toUpperCase();
  if ((investmentKeywords || []).some(k => k && upper.indexOf(String(k).toUpperCase()) !== -1)) return INVESTMENT_CATEGORY;
  if (TRANSFER_FEE_RE.test(t)) return 'Bank fees & taxes';
  if (LOAN_PAYMENT_RE.test(t)) return 'Loan payments';
  return '';
}

/**
 * v1.1.5: checks ONLY the user's Custom Rules (not the defaults) against
 * `text`, regardless of transaction Type. Used so a personal rule — e.g.
 * "<LANDLORD NAME>" → Rent for a landlord's transfer — can override the normal
 * "only Type=Transaction gets a category" rule (03_gmailMonitor.gs /
 * 04_sheetsWriter.gs both call this BEFORE deciding whether to categorize
 * at all). Returns the matched category, or '' if no custom rule matches.
 */
function findCustomRuleOverride(text, rawCustomRules) {
  // v1.1.19: String() + shared engine — a numeric keyword (e.g. 1111, an
  // account's last 4 digits, which Sheets stores as a number) used to throw
  // "toUpperCase is not a function" here.
  if (!text || !rawCustomRules) return '';
  const upperText = normalizeKeyword(text);
  for (let category in rawCustomRules) {
    if (findMatchingKeyword(upperText, rawCustomRules[category])) return category;
  }
  return '';
}

/**
 * Get all available categories
 */
function getCategories() {
  return Object.keys(DEFAULT_CATEGORIES);
}

/**
 * v1.1.144 (reported, the monthly email: "Loan Payments" and "Payments to People" — typed with other capitals — were
 * categories of their own, so a loan counted as variable spending; the Dashboard's SUMIFS ignores case and counted them
 * right): a name that is one of the categories but for case and spaces → that category's name; any other as typed. Pure.
 */
let CANONICAL_CATEGORY_INDEX = null;
function canonicalCategory(name) {
  const raw = String(name === null || name === undefined ? '' : name).trim();
  if (!raw || DEFAULT_CATEGORIES[raw]) return raw;
  if (!CANONICAL_CATEGORY_INDEX) {
    CANONICAL_CATEGORY_INDEX = {};
    getCategories().forEach(c => { CANONICAL_CATEGORY_INDEX[c.toUpperCase().replace(/\s+/g, ' ')] = c; });
  }
  return CANONICAL_CATEGORY_INDEX[raw.toUpperCase().replace(/\s+/g, ' ')] || raw;
}

/** v1.1.70: the group a category is shown under — a category of your own goes under 'Other'. */
function categoryGroup(category) {
  const c = DEFAULT_CATEGORIES[canonicalCategory(category)];
  return c ? c.group : 'Other';
}

/** v1.1.70: fixed categories (a bill every month), read by the Dashboard and both summaries — one list, from here. */
function fixedCategoryNames() {
  return getCategories().filter(c => DEFAULT_CATEGORIES[c].fixed);
}
function isFixedCategory(category) {
  const c = DEFAULT_CATEGORIES[canonicalCategory(category)];   // v1.1.144: "Loan Payments" is Loan payments
  return !!(c && c.fixed);
}

/** v1.1.70: categories that are never spending: Exclude and Investments & savings (case and spaces ignored).
 *  v1.1.80: and Split — a row shared among categories, whose parts below it count instead (11_split.gs). */
const SPLIT_CATEGORY = 'Split';
function isReservedCategory(category) {
  const c = String(category === null || category === undefined ? '' : category).trim().toUpperCase();
  return c === EXCLUDE_CATEGORY.toUpperCase() || c === INVESTMENT_CATEGORY.toUpperCase() || c === SPLIT_CATEGORY.toUpperCase();
}
/** v1.1.175: how the emails name the transfers that have no category yet. They went out, so they count in the totals (as in the
 *  Dashboard, whose TOTAL always had them); once each, never in the typical day nor times the days left of the month. */
const OPEN_TRANSFERS_LABEL = 'Transfers without a category';
/** v1.1.70: a row with this category counts as spending (given a spending Type): set, and not a reserved one. */
function isSpendingCategory(category) {
  return String(category === null || category === undefined ? '' : category).trim() !== '' && !isReservedCategory(category);
}

/**
 * v1.1.70: the category a saved row gets for a name from before v1.1.70 (LEGACY_CATEGORIES). `computed` is what the
 * keywords give the row now. Returns '' for a name that isn't an old one.
 */
function legacyCategoryFor(name, computed) {
  const old = LEGACY_CATEGORIES[String(name === null || name === undefined ? '' : name).trim()];
  if (!old) return '';
  return old.within && old.within.indexOf(computed) !== -1 ? computed : old.to;
}
/** v1.1.70: old names that merged several kinds of spending — a Custom Rule with one needs a decision (Start here). */
function isMergedLegacyCategory(name) {
  const old = LEGACY_CATEGORIES[String(name === null || name === undefined ? '' : name).trim()];
  return !!(old && old.within);
}

/**
 * Get category with icon
 */
function getCategoryWithIcon(category) {
  if (DEFAULT_CATEGORIES[category]) {
    return DEFAULT_CATEGORIES[category].icon + ' ' + category;
  }
  return '📌 ' + category;
}

/**
 * Get custom rules for user
 * v1.1.6: email comparison now trims whitespace and ignores case — a
 * mismatched email (extra space, different case) between what's typed into
 * the Custom Rules sheet and what Configuration stores would otherwise
 * silently return zero rules, which is one of the ways the landlord/Rent
 * override could fail to apply even with the right keyword.
 */
function getUserCustomRules(userEmail) {
  try {
    const sheet = getOrCreateSheet(CUSTOM_RULES_SHEET);
    const data = sheet.getDataRange().getValues();
    const customRules = {};
    const targetEmail = String(userEmail).trim().toLowerCase();
    
    for (let i = 1; i < data.length; i++) {
      const rowEmail = String(data[i][0] || '').trim().toLowerCase();
      if (rowEmail === targetEmail) {
        // v1.1.19: BUG FIX (C4) — values used to be pushed raw. A blank
        // keyword cell became '' and `text.includes('')` is ALWAYS true, so
        // that one rule captured every transaction; a numeric keyword (1111)
        // threw inside every parse and every recategorize, silently dropping
        // every email of the run. Incomplete rows are now skipped.
        let category = String(data[i][1] === null || data[i][1] === undefined ? '' : data[i][1]).trim();
        const keyword = normalizeKeyword(data[i][2]);
        if (!category || !keyword) continue;
        // v1.1.70: a rule still on an old one-to-one name (Rent, Electricity…) works with the new name. Recategorize
        // also renames it in the sheet; an old name that merged several categories is kept until you choose.
        const renamed = LEGACY_CATEGORIES[category] && !LEGACY_CATEGORIES[category].within ? LEGACY_CATEGORIES[category].to : '';
        if (renamed) category = renamed;
        category = canonicalCategory(category);   // v1.1.144: "Loan Payments" → Loan payments

        if (!customRules[category]) {
          customRules[category] = [];
        }
        customRules[category].push(keyword);
      }
    }
    
    return customRules;
  } catch (error) {
    Logger.log("Error reading custom rules: " + error);
    return {};
  }
}

/**
 * v1.1.70: Custom Rules whose category is an old one-to-one name (Rent → Rent & housing…) get the new name in the
 * sheet, so what you read there is what applies. An old name that merged several categories is left as it is: it
 * keeps working as a category of your own, and 📘 Start here asks you to choose its new one. Returns how many changed.
 */
function renameLegacyCustomRules() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CUSTOM_RULES_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return 0;
  const range = sheet.getRange(2, 2, sheet.getLastRow() - 1, 1);
  let changed = 0;
  const values = range.getValues().map(r => {
    const old = LEGACY_CATEGORIES[String(r[0] === null || r[0] === undefined ? '' : r[0]).trim()];
    if (!old || old.within) {
      const canonical = canonicalCategory(r[0]);   // v1.1.144: and the capitals of a category's name
      if (canonical && canonical !== r[0]) { changed++; return [canonical]; }
      return [r[0]];
    }
    changed++;
    return [old.to];
  });
  if (changed) {
    range.setValues(values);
    Logger.log('🏷️ Custom Rules moved to the category names: ' + changed);
  }
  return changed;
}

const EXCLUDE_CATEGORY = 'Exclude';

/**
 * v1.1.28: chip colours for categories that aren't in DEFAULT_CATEGORIES —
 * "Exclude" (muted: it's left out of every total) and your own Custom Rules
 * categories, which take the next colour of this rotation in order.
 */
const EXCLUDE_COLOR = ['#F3F4F6', '#4B5563'];   // #6B7280 was 4.39:1 — below WCAG AA (caught by v128 test)
const INVESTMENT_COLOR = ['#ECFDF5', '#065F46'];   // v1.1.70
// v1.1.80: the row a split leaves (its parts count) — dark, unlike every category chip. Only in the data sheets
// (dataSheetRules), never in categoryPalette: that also feeds the Custom Rules dropdown, and a rule can't split.
const SPLIT_COLOR = ['#475569', '#FFFFFF'];
const CUSTOM_CATEGORY_COLORS = [
  ['#CFFAFE', '#0E7490'], ['#FAE8FF', '#A21CAF'], ['#D1FAE5', '#047857'], ['#FEF3C7', '#92400E'], ['#FCE7F3', '#9D174D']
];

/** Every category with its chip colours, in display order: defaults, Exclude, Investments & savings, then custom ones. */
function categoryPalette(customNames) {
  const list = getCategories().map(name => ({ name: name, bg: DEFAULT_CATEGORIES[name].color[0], fg: DEFAULT_CATEGORIES[name].color[1] }));
  list.push({ name: EXCLUDE_CATEGORY, bg: EXCLUDE_COLOR[0], fg: EXCLUDE_COLOR[1] });
  list.push({ name: INVESTMENT_CATEGORY, bg: INVESTMENT_COLOR[0], fg: INVESTMENT_COLOR[1] });   // v1.1.70
  (customNames || []).filter(n => n && !DEFAULT_CATEGORIES[n] && !isReservedCategory(n))
    .forEach((name, i) => {
      const c = CUSTOM_CATEGORY_COLORS[i % CUSTOM_CATEGORY_COLORS.length];
      list.push({ name: name, bg: c[0], fg: c[1] });
    });
  return list;
}

/**
 * v1.1.19: categories that exist ONLY in Custom Rules (not in
 * DEFAULT_CATEGORIES, and not the reserved "Exclude"). The Dashboard grid
 * used to be built from the defaults alone, so spend in a custom category
 * (say "Kids") never reached any row or the TOTAL — see
 * buildOrRefreshDashboard(). getMergedCategoryRules() was removed in this
 * version (see categorizeTransaction()).
 */
function getCustomCategoryNames(userEmail) {
  const custom = getUserCustomRules(userEmail);
  return Object.keys(custom).filter(c => !DEFAULT_CATEGORIES[c] && !isReservedCategory(c));   // v1.1.70: reserved ones
}

// ====================================================================================================
// 03_gmailMonitor.gs
// ====================================================================================================

/**
 * GMAIL MONITOR MODULE
 * Searches and parses transaction emails from different banks
 */

/**
 * v1.1.0: senders, subjects, AND real body formats are now all confirmed —
 * the user shared actual .eml files for 6 real transaction emails
 * (Sept 23, 2026), so extraction below (see the bank-specific extractXxx()
 * functions further down) is written and tested directly against real text,
 * not guessed. Summary per bank:
 *   LAFISE   — notificaciones@bancolafise.com
 *              Consumo ("Servicio de Alerta - Nuevo Consumo"): labeled fields,
 *              "Comercio/Ciudad/País:" (merchant) BEFORE "Monto:" (amount,
 *              format "DOP 412.86" — no $ sign, uses the DOP code instead).
 *              Transferencia ("<Nombre>, ¡Transferencia exitosa!"): HTML only
 *              (empty plain part); real sample seen in v1.1.66, see
 *              extractLAFISETransferTransactions().
 *   BANESCO  — notificaciones@banesco.com.do; transfers also from canalesdigitales@banesco.com.do (v1.1.80)
 *              Consumo, approved ("Alerta de Consumo Banesco RD"): one
 *              sentence — "...consumo de RD$ 2,640.00, en MERCHANT y su
 *              estado es aprobada." Merchant comes AFTER the amount here,
 *              opposite of LAFISE. A declined variant exists with different
 *              wording ("...ha sido rechazada...") — skipped per-match via a
 *              status check, not by rejecting the whole email.
 *              Transferencia ("Notificación de Transferencia Realizada"):
 *              "Monto: DOP545.00" (no $, no space) ... later ... "Nombre del
 *              Beneficiario: X".
 *   BHD      — Alertas@bhd.com.do
 *              Consumo ("BHD Notificación de Transacciones"): an actual
 *              table — header row (Fecha/Moneda/Monto/Comercio/Estado/Tipo)
 *              then one repeating 6-line block per transaction. This is
 *              where same-day bundling is most likely to actually show up
 *              (multiple row-blocks) — the extractor uses a global regex so
 *              it naturally picks up as many rows as exist.
 *              Transferencia ("Transacciones entre mis productos"): labeled
 *              fields, "Monto:" then later "Beneficiario:".
 *   POPULAR  — notificaciones@popularenlinea.com
 *              Consumo ("Notificación de Consumo"): a compact table (Monto /
 *              Moneda / Fecha / Comercio / Estatus) on one visual row, amount
 *              format "US$14.27".
 *   BDI      — bdi.com.do confirmed, but still no consumption-specific
 *              sample — kept on the old generic extractor (extractAllAmounts)
 *              until a real one shows up.
 *
 * Currency formats actually observed across these 6 samples: "RD$ 2,640.00",
 * "RD 8,315.20" (no $), "DOP 412.86", "DOP545.00" (no space), "RD$ 91.37",
 * "RD" + "$118.40" split across a table cell/newline, "US$14.27". All of
 * every extractXxx() function (and the generic extractAllAmounts() fallback) use \b(?:RD|DOP|USD|US\$|EUR|COP) then an
 * independently-optional \$? — that's what makes both the attached
 * ("RD$91.37") and detached ("RD" ... "$118.40") cases match correctly.
 */
// v1.1.19 (E4): each bank declares its own extractors ({consumo, transfer}),
// so extractTransactionItems() is a lookup instead of an if/else chain and
// adding BDI later means filling in two functions here. The unused
// `amountPattern` field was removed (M13) — nothing had read it since the
// bank-specific extractors replaced it in v1.1.0. Extractor functions are
// plain function declarations further down (hoisted, so referencing them
// here is safe).
const BANK_PATTERNS = {
  LAFISE: {
    name: 'LAFISE',
    // v1.1.5: LAFISE actually sends from TWO different domains — consumption
    // alerts from bancolafise.com, but transfers ("<Name>, ¡Transferencia
    // exitosa!") from a separate digital@notificaciones.lafise.com address,
    // confirmed directly by the user. Neither domain is a substring of the
    // other, so fromDomain is broadened to the shared suffix 'lafise.com'
    // (matches both) and searchQuery now ORs both exact addresses. This is
    // why LAFISE transfers were invisible before — the old search only ever
    // looked for the consumption-alert sender.
    fromDomain: 'lafise.com',
    // v1.1.51: incoming "Pagos al Instante" transfers come from a third address
    // v1.1.61: two more, from real samples: card payments (bancanet@notificaciones.lafise.com) and a second card-alert
    // template (notificacioneslafisedo@lafise.com.do). Neither was searched, so neither ever reached the sheet.
    searchQuery: 'from:notificaciones@bancolafise.com OR from:digital@notificaciones.lafise.com OR from:PagosAlInstanteMT103@lafise.com' +
      ' OR from:bancanet@notificaciones.lafise.com OR from:notificacioneslafisedo@lafise.com.do' +
      ' OR (from:info@lafise.com.do subject:"Estado de Cuenta de Tarjeta")',   // v1.1.79: the card statement only (info@ also advertises)
    extractors: { consumo: extractLAFISEAnyConsumo, transfer: extractLAFISEAnyTransfer, incoming: extractLAFISEAnyIncoming,
      cardPayment: extractLAFISECardPaymentTransactions },
    // v1.1.79: the credit card statement (a PDF): purchases without an alert, the card payment, cashback, refunds
    statement: { subject: /Estado de Cuenta de Tarjeta BANCO LAFISE/i, parse: parseLAFISECardStatement },
    keywords: ['LAFISE', 'LAFISE BANCO'],
    merchantPattern: /(?:en|en el|en\s+)([^\n]{10,50})/i
  },
  BANESCO: {
    name: 'BANESCO',
    fromDomain: 'banesco.com.do',
    // v1.1.51: the monthly savings statement (a PDF) — Banesco doesn't notify most incoming transfers
    // v1.1.80: transfers also come from canalesdigitales@ ("Hola <name> - Transferencia enviada"); that address runs on a
    // mailing platform, so only its transfer emails are searched
    searchQuery: 'from:notificaciones@banesco.com.do OR from:estadodecuenta@banesco.com.do' +
      ' OR (from:canalesdigitales@banesco.com.do subject:transferencia)',
    extractors: { consumo: extractBANESCOConsumoTransactions, transfer: extractBANESCOTransferTransactions,
      incoming: extractBANESCOIncomingTransactions },   // v1.1.62: "Notificación de Transferencia Recibida"
    statement: { subject: /ESTADO DE CUENTA DE AHORROS/i, parse: parseBanescoSavingsStatement },
    // v1.1.85: the credit card statement ("Estado de Cuenta Tarjeta Banesco", same sender) — a second statement of the bank
    cardStatement: { subject: /Estado de Cuenta (?:de )?Tarjeta\b/i, parse: parseBanescoCardStatement },
    keywords: ['BANESCO', 'BANESCO RD'],
    merchantPattern: /realizada en el\s+([^\n]+?)\s+por\s/i
  },
  BHD: {
    name: 'BHD',
    fromDomain: 'bhd.com.do',
    // v1.1.150: the credit card statement (a PDF locked with the cédula) comes from another address, only that subject
    searchQuery: 'from:Alertas@bhd.com.do OR (from:servicios@bhd.com.do subject:"Estado de cuenta de tu cuenta tarjeta de credito")',
    statement: { subject: /Estado de cuenta de tu (?:cuenta )?tarjeta de cr[ée]dito/i, parse: parseBHDCardStatement },
    extractors: { consumo: extractBHDConsumoTransactions, transfer: extractBHDTransferTransactions },
    keywords: ['BHD', 'BANCO HOTELES DOMINICANA'],
    merchantPattern: /(?:en|en el)([^\n]{10,50})/i
  },
  POPULAR: {
    name: 'POPULAR',
    fromDomain: 'popularenlinea.com',
    // v1.1.97: the checking account's monthly statement (a PDF locked with the cédula), "Cuenta: XXXX-000 | Fecha: …"
    searchQuery: 'from:notificaciones@popularenlinea.com OR (from:estados@popularenlinea.com subject:"Cuenta: XXXX")',
    statement: { subject: /^\s*Cuenta:\s*X{4}-\d{3}\s*\|/i, parse: parsePopularAccountStatement },
    // the credit card's statement ("Cuenta: 5400-XXXX-XXXX-0000 | …") is not read: it has no totals to check it against
    ignore: [/^\s*Cuenta:\s*\d{4}-X{4}-X{4}-\d{4}\s*\|/i],
    extractors: { consumo: extractPOPULARTransactions, transfer: extractPOPULARTransactions },
    keywords: ['POPULAR', 'BANCO POPULAR'],
    merchantPattern: /(?:en|en el)([^\n]{10,50})/i
  },
  BDI: {
    name: 'BDI',
    fromDomain: 'bdi.com.do',
    searchQuery: 'from:bdi.com.do',
    // v1.1.60: real samples — card purchases ("Notificacion de Consumos") and interbank transfers sent
    // v1.1.61: interbank transfers RECEIVED (same subject as the ones sent; the body says "Recibida"), and strict: an
    // email none of these recognizes goes to Unrecognized instead of being guessed (see STRICT_BANK_NOTE)
    // v1.1.70: transfer = interbank, or to another BDI account ("Comprobante de Transacción", Tipo: Transferencias)
    extractors: { consumo: extractBDIConsumoTransactions, transfer: extractBDIAnyTransferTransactions, incoming: extractBDIIncomingTransactions,
      cardPayment: extractBDICardPaymentTransactions },
    // v1.1.69: "BDI Online" lays the receipt out in columns (all labels, then all values), so the card payment is
    // recognized anywhere in the text, not right after its label
    detectType: (subject, text) => /Interbancaria\s+Recibida/i.test(text) ? 'Incoming' :
      /Pago Tarjetas? de Cr[ée]dito/i.test(text) ? 'Card Payment' :   // v1.1.62
      /Tipo de Transacci[óo]n\s+Transferencias?\b/i.test(text) ? 'Transfer' : null,   // v1.1.70
    // v1.1.62: "… Interbancaria - Completada" confirms a transfer already read from its "Comprobante" (same time)
    ignore: [/Transacci[óo]n Interbancaria\s*-\s*Completada/i],
    // v1.1.97: the credit card statement (a PDF locked with the cédula): "Estado de Cuenta BDI VISA CLASICA BDI al corte …"
    cardStatement: { subject: /Estado de Cuenta BDI\b.*\bal corte\b/i, parse: parseBDICardStatement },
    // and the accounts': "Estado de Cuenta Digital BDI DOP - Octubre 2026." (or USD)
    statement: { subject: /Estado de Cuenta Digital BDI\b/i, parse: parseBDIAccountStatement },
    strict: true,
    keywords: ['BDI', 'BDI DIGITAL', 'BANCO BDI'],
    merchantPattern: /(?:en|en el|hacia|a)([^\n]{10,50})/i
  },
  // v1.1.60: two more banks, from real samples
  SCOTIABANK: {
    name: 'SCOTIABANK',
    fromDomain: 'scotiabank.com',                        // alertas@scotiabank.com, and *.scotiabank.com.do
    searchQuery: 'from:alertas@scotiabank.com OR from:scotiabank.com.do',
    extractors: { consumo: extractSCOTIABANKConsumoTransactions, incoming: extractSCOTIABANKIncomingTransactions,   // v1.1.61: incoming
      transfer: extractSCOTIABANKTransferTransactions, cardPayment: extractSCOTIABANKTransferTransactions },          // v1.1.69
    // v1.1.69: transfers ("Transferencias a terceros" / "a cuentas propias") by the body, not the subject: one to your
    // own credit card is a Card Payment, and Recategorize keeps it only because no subject rule says Transfer
    detectType: (subject, text) => /recibido un cr[ée]dito a su cuenta/i.test(text) ? 'Incoming' :
      /Se realiz[óo] una transferencia\b.*?\bhasta Tarjeta de Cr[ée]dito/i.test(text) ? 'Card Payment' :
      /Se realiz[óo] una transferencia\b/i.test(text) ? 'Transfer' : null,
    strict: true,                                        // v1.1.61
    keywords: ['SCOTIABANK', 'SCOTIA'],
    merchantPattern: /\ben\s+(.{3,50}?)\s+con su/i
  },
  QIK: {
    name: 'QIK',
    fromDomain: '@qik.',                                 // notificaciones@qik.do, …@qik.com.do
    searchQuery: 'from:qik.do OR from:qik.com.do',
    extractors: { consumo: extractQIKConsumoTransactions },   // v1.1.61: also Código CASH withdrawals
    // v1.1.62: a Código CASH CREATED is not money out yet; the withdrawal comes in its own email ("… utilizado")
    ignore: [/C[óo]digo CASH para ti creado|C[óo]digo CASH para ti ha sido creado/i],
    // v1.1.72: the credit card statement (a PDF): purchases without an alert, the card payment, cashback, refunds
    statement: { subject: /Estado de cuenta de tu Tarjeta de Cr[ée]dito/i, parse: parseQIKCardStatement },
    strict: true,                                        // v1.1.61
    keywords: ['QIK'],
    merchantPattern: /\ben\s+(.{3,50}?)\s+con tu tarjeta/i
  },
  // v1.1.61: from real samples. Two senders: the app's receipts ("Recibo de la transacción": transfers sent, loan
  // payments (v1.1.69) and TuEfectivo withdrawals) and notificaciones@ ("Notificaciones Banreservas": transfers received). Neither subject says
  // what happened, so the type is read from the body (detectType).
  BANRESERVAS: {
    name: 'BANRESERVAS',
    fromDomain: 'banreservas.com',
    searchQuery: 'from:notificaciones@banreservas.com OR from:NotificacionesTuBancoApp@banreservas.com',
    extractors: { consumo: extractBANRESERVASWithdrawalTransactions, transfer: extractBANRESERVASTransferTransactions,
      incoming: extractBANRESERVASIncomingTransactions },
    detectType: detectBANRESERVASType,
    strict: true,
    keywords: ['BANRESERVAS'],
    merchantPattern: /Destino:\s*([^,\n]{3,50})/i
  }
};

// v1.1.60: THE list of banks, in tab order (Raw_BDI before Raw_POPULAR, as asked in v1.1.5) — the Setup Wizard, View
// Config and the sheet order all come from it, so a bank is added in one place
const BANK_ORDER = ['LAFISE', 'BANESCO', 'BHD', 'BDI', 'POPULAR', 'SCOTIABANK', 'QIK', 'BANRESERVAS'];

/**
 * v1.1.61: a bank marked `strict` never goes to the generic amount guesser (extractAllAmounts). An email of its own that
 * none of its extractors recognizes (a welcome email, an account-opening notice, a template never seen) goes to
 * Unrecognized, where it can be looked at, instead of being saved as a purchase. Reported on BDI: transfers received
 * and a welcome email listing deposit limits were saved as spending.
 */
const STRICT_BANK_NOTE = 'Format not known yet: nothing guessed. Share its original email (.eml) to add it';

/**
 * v1.0.3: Emails to reject outright — marketing/promo sends from the bank,
 * never real consumption notifications. Checked against subject + body.
 * v1.0.8: removed the standalone 'GANA' entry — a real run showed it
 * matching randomly inside long tracking-parameter strings in HTML email
 * boilerplate (e.g. "z=1AvGy9akdi2..."), not real promotional text. Lesson:
 * keep entries here as full words/phrases of 6+ characters where possible;
 * short 4-letter fragments have real collision risk against URL noise.
 * 'PARTICIPA Y GANA' (the full phrase) is unaffected and stays.
 */
const PROMOTIONAL_KEYWORDS = [
  'PROMOCIÓN', 'PROMOCION', 'PROMO', 'OFERTA', 'DESCUENTO', 'NEWSLETTER',
  'BOLETÍN', 'BOLETIN', 'ENTÉRATE', 'ENTERATE', 'NUEVO BENEFICIO',
  'SORTEO', 'PARTICIPA Y GANA', 'DISFRUTA DE', 'CONOCE NUESTRO'
];

/**
 * v1.0.6: real bank notifications that aren't a single transaction — account
 * security (OTP, login, beneficiaries), periodic statements, and surveys/
 * service announcements. v1.0.8: widened past just "account notices" once
 * real samples showed "Estado de cuenta...", "Queremos conocer tu opinión",
 * and event-invite mail ("Acompáñanos en...") all needed the same treatment
 * — none of these represent one transaction, so none should reach
 * extractAmount(). Checked against subject + body, same as
 * PROMOTIONAL_KEYWORDS, for the same reason: a stray RD$ figure inside a
 * statement or survey email would otherwise create a phantom transaction.
 * v1.1.9: widened again — a real POPULAR credit-LIMIT-INCREASE notification
 * ("Actualización de Límite", subject confirmed from a live run) mentions
 * the new/old limit as a dollar figure and was getting parsed as if it were
 * a real purchase (saved rows showed amounts like 50,000/70,000 with
 * merchant "Unknown Merchant" or garbled limit-notice text) — same failure
 * shape as every other non-transactional email that slipped through before
 * its category was covered here.
 */
const NON_TRANSACTIONAL_KEYWORDS = [
  // Account / security
  'OTP', 'CÓDIGO DE VERIFICACIÓN', 'CODIGO DE VERIFICACION', 'CÓDIGO DE SEGURIDAD',
  'CODIGO DE SEGURIDAD', 'ALERTA DE ACCESO', 'ALERTA ACCESO', 'INICIO DE SESIÓN',
  'INICIO DE SESION', 'NUEVO DISPOSITIVO', 'BENEFICIARIO AGREGADO', 'BENEFICIARIO ELIMINADO',
  'CAMBIO DE CONTRASEÑA', 'CAMBIO DE CLAVE', 'RESTABLECER CONTRASEÑA', 'ACTUALIZACIÓN DE DATOS',
  'ACTUALIZACION DE DATOS', 'VERIFICACIÓN DE IDENTIDAD', 'VERIFICACION DE IDENTIDAD',
  'SOLICITUD OPCIONES DE MENÚ', 'SOLICITUD OPCIONES DE MENU',
  // v1.1.63: account notices with no money in them — LAFISE's Bancanet (user blocked or about to be, temporary password,
  // alias or password changed, duplicate session, unblocked) and BDI's online registration
  'USUARIO DE BANCANET', 'TU USUARIO SE BLOQUEE', 'CONTRASEÑA TEMPORAL', 'CONTRASENA TEMPORAL', 'CONTRASEÑA EN BANCANET',
  'ALIAS DEL USUARIO', 'SESIÓN DUPLICADA', 'SESION DUPLICADA', 'DESBLOQUEO DE USUARIO', 'HACE TIEMPO QUE NO TE VEMOS',
  'SOLICITUD DE REGISTRO', 'CÓDIGO DE ACTIVACIÓN', 'CODIGO DE ACTIVACION', 'FIRMA DE CONTRATO', 'CLICK & SIGN',
  // v1.1.69: a card cancelled (POPULAR), a contact form received (BDI), a service request received or completed
  // (Scotiabank) — they went to Unrecognized
  'CANCELACIÓN TARJETA', 'CANCELACION TARJETA', 'CANCELACIÓN DE SU TARJETA', 'CANCELACION DE SU TARJETA',
  'HEMOS RECIBIDO TU MENSAJE', 'SOLICITUD DE CONTÁCTANOS', 'SOLICITUD DE CONTACTANOS', 'SOLICITUD RECIBIDA', 'SOLICITUD COMPLETADA',
  // v1.1.92: a new card activated, and its optional services (BDI lists their monthly cost: "BDI Te Asiste (RD$120.00)")
  'SE ENCUENTRA ACTIVADA', 'HA SIDO ACTIVADA', 'TARJETA ACTIVADA', 'SERVICIOS OPCIONALES',
  // v1.1.52: bank announcements (LAFISE's Pagos al Instante schedule comes from the incoming-transfers sender)
  'HORARIO TRANSFERENCIAS', 'HORARIOS TRANSFERENCIAS', 'HORARIO DE TRANSFERENCIAS', 'NOTA INFORMATIVA',
  // v1.1.23: incoming payroll deposit notices (POPULAR "Notificación Depósito de
  // Nómina") are income, not spending — they were reported as "Could not parse".
  'DEPÓSITO DE NÓMINA', 'DEPOSITO DE NOMINA',
  // v1.1.62: Banreservas' payroll notice (the salary is set in the Setup Wizard, as with POPULAR's above), its loan
  // reminder, and BHD's purchase-validation code
  'PAGO NÓMINA', 'PAGO NOMINA', 'PAGO DE NÓMINA', 'PAGO DE NOMINA', 'NOTIFICACIÓN DE BALANCES', 'NOTIFICACION DE BALANCES',
  'CÓDIGO DE VALIDACIÓN', 'CODIGO DE VALIDACION',
  // Statements / periodic summaries — not a single transaction
  'ESTADO DE CUENTA', 'FONDO DE INVERSIÓN', 'FONDO DE INVERSION',
  // Surveys / service announcements / events
  'QUEREMOS CONOCER TU OPINIÓN', 'QUEREMOS CONOCER TU OPINION', 'ENCUESTA',
  'ACOMPÁÑANOS', 'ACOMPAÑANOS', 'FORMA MÁS CONVENIENTE', 'FORMA MAS CONVENIENTE',
  // v1.1.61: welcome / account-opening emails (BDI's lists the first deposit and the account's limits as amounts). A real
  // transaction that happens to say "bienvenido" is still read: its bank's extractor finds it (see parseEmailMessage)
  'BIENVENIDO', 'BIENVENIDA', 'PRIMER DEPÓSITO', 'PRIMER DEPOSITO', 'APERTURA DE CUENTA', 'APERTURA DE TU CUENTA',
  // Credit limit change notices — mention a dollar figure, but it's a limit, not a purchase
  'ACTUALIZACIÓN DE LÍMITE', 'ACTUALIZACION DE LIMITE', 'AUMENTO DE LÍMITE', 'AUMENTO DE LIMITE',
  'INCREMENTO DE LÍMITE', 'INCREMENTO DE LIMITE', 'NUEVO LÍMITE', 'NUEVO LIMITE',
  'LÍMITE ANTERIOR', 'LIMITE ANTERIOR', 'LÍMITE DE TU TARJETA', 'LIMITE DE TU TARJETA'
];

/**
 * v1.0.8: a real transaction alert can still describe a DECLINED charge —
 * confirmed from a real Banesco sample ("...ha sido rechazada. Motivo de la
 * declinación: TARJETA VENCIDA"). No money moved, so this must not be logged
 * as an expense even though it has a real RD$ amount and a real merchant.
 */
const DECLINED_KEYWORDS = [
  'HA SIDO RECHAZADA', 'FUE RECHAZADA', 'FUE RECHAZADO', 'DECLINADA', 'DECLINACIÓN',
  'DECLINACION', 'TRANSACCIÓN FALLIDA', 'TRANSACCION FALLIDA', 'NO APROBADA', 'NO FUE APROBADA'
];

/**
 * v1.1.4: Type values translated to English throughout the system (sheet
 * names, headers, category names, and these values were a mix of English UI
 * with Spanish data — now consistently English end to end).
 * Also fixes a real bug: bare 'CASHBACK' matched inside "VISA CLASICA
 * SUPERCASHBACK" — a real Banesco CARD PRODUCT NAME (confirmed from a live
 * email), not an actual cashback credit — which mistyped every purchase made
 * with that card as Type=Cashback instead of Transaction, and since Category
 * is only assigned when Type=Transaction, those rows silently got no
 * category at all (and stayed that way even after recategorizing, since
 * recategorization also respects the — wrong — stored Type). Removed the
 * bare keyword; kept only the more specific reward-language ones. No real
 * "you received cashback" sample has been seen yet, so this Type is
 * best-effort until one surfaces — it errs toward under-detecting Cashback
 * rather than risk another silent false-positive like this one.
 */
const TYPE_KEYWORDS = {
  'Card Payment': ['PAGO DE TARJETA', 'PAGO TC', 'PAGO REALIZADO A SU TARJETA', 'PAGO A TARJETA DE CREDITO'],
  'Cashback': ['DEVOLUCION', 'REEMBOLSO', 'REBATE', 'CASHBACK ACREDITADO', 'CASHBACK RECIBIDO'],
  'Transfer': ['TRANSFERENCIA ENVIADA', 'TRANSFERENCIA RECIBIDA', 'PAGOS AL INSTANTE', 'ACH', 'SWIFT'],
};

/**
 * v1.0.9: confirmed real subject lines, checked first (subject alone, exact
 * substring) since they're a much stronger signal than guessing body
 * phrasing. LAFISE's transfer subject includes the customer's name as a
 * prefix ("<Nombre>, ¡Transferencia exitosa!") so this matches on the fixed
 * suffix only. Keys are the English Type values (v1.1.4) — the keywords
 * themselves stay in Spanish since that's the actual language of the bank
 * emails being matched.
 */
const TYPE_SUBJECT_KEYWORDS = {
  // v1.1.51: money received. First: its body says "TRANSFERENCIA ... RECIBIDA" and "PAGOS AL INSTANTE", which are
  // Transfer keywords — without this, a received transfer would be read as one sent.
  'Incoming': ['TRANSFERENCIA ENTRANTE', 'PAGO AL INSTANTE RECIBIDO',   // v1.1.61: Scotiabank
    'NOTIFICACIÓN DE TRANSFERENCIA RECIBIDA', 'NOTIFICACION DE TRANSFERENCIA RECIBIDA',   // v1.1.62: BANESCO
    '- TRANSFERENCIA RECIBIDA',   // v1.1.80: BANESCO's new template, "Hola <name> - Transferencia recibida" (no sample yet)
    '¡NUEVO DEPÓSITO!', '¡NUEVO DEPOSITO!'],   // v1.1.86: LAFISE app, "<Nombre>, ¡Nuevo depósito! 💰"
  'Transfer': [
    '¡TRANSFERENCIA EXITOSA!',              // LAFISE
    'NOTIFICACIÓN DE TRANSFERENCIA REALIZADA', 'NOTIFICACION DE TRANSFERENCIA REALIZADA', // BANESCO
    '- TRANSFERENCIA ENVIADA',                // BANESCO's new template, "Hola <name> - Transferencia enviada" (v1.1.80)
    'TRANSACCIONES ENTRE MIS PRODUCTOS',    // BHD
    'TRANSACCIÓN INTERBANCARIA', 'TRANSACCION INTERBANCARIA',   // BDI (v1.1.60)
    'AVISO DE TRANSFERENCIA',                 // LAFISE online banking, to another bank (v1.1.63)
  ],
  // v1.1.17: BUG FIX — real confirmed LAFISE subject is "¡Realizaste un
  // pago a tu tarjeta LAFISE!" (active/informal phrasing — "you made a
  // payment"), which the old TYPE_KEYWORDS body-guesses ('PAGO REALIZADO A
  // SU TARJETA', passive/formal — "was made to your card") never matched.
  // These rows were getting Type=Transaction with Category defaulting to
  // Dining (the fallback), so paying off the LAFISE card bill was being
  // double-counted as a new expense in the Dashboard on top of the
  // original purchases that made up the balance.
  'Card Payment': [
    '¡REALIZASTE UN PAGO A TU TARJETA',     // LAFISE
    'NOTIFICACIÓN DE PAGO DE TARJETA', 'NOTIFICACION DE PAGO DE TARJETA',   // LAFISE, from bancanet@ (v1.1.61)
  ],
  // v1.1.19 (C3): confirmed CONSUMO subjects. Matching one of these pins the
  // email to Transaction (only a Cashback refinement from the body is still
  // allowed — see detectTransactionType()), so body-keyword guesses like
  // 'ACH' can never re-type a purchase again. This is also what lets
  // "🔁 Recategorize" repair rows that were already mis-typed (the real
  // CACHAREPA CHURCHILL row) — recategorize has the subject, not the body.
  'Transaction': [
    'SERVICIO DE ALERTA - NUEVO CONSUMO',                                   // LAFISE
    'ALERTA DE CONSUMO BANESCO',                                            // BANESCO
    'BHD NOTIFICACIÓN DE TRANSACCIONES', 'BHD NOTIFICACION DE TRANSACCIONES', // BHD
    'NOTIFICACIÓN DE CONSUMO', 'NOTIFICACION DE CONSUMO',                   // POPULAR
    'DETALLE DE TRANSACCION TARJETA', 'DETALLE DE TRANSACCIÓN TARJETA',     // LAFISE, second card template (v1.1.61)
    'VOUCHER DIGITAL POR CONSUMO',                                          // LAFISE, third card template (v1.1.83)
    'RETIRO CON CÓDIGO CASH', 'RETIRO CON CODIGO CASH',                     // QIK (v1.1.61)
  ]
};

/**
 * Returns true if this email looks promotional rather than a real
 * consumption/transaction notification.
 */
function isPromotionalEmail(subject, bodyText) {
  const upper = (subject + ' ' + bodyText).toUpperCase();
  const matched = findMatchingKeyword(upper, PROMOTIONAL_KEYWORDS); // v1.1.19: shared engine (02_categorizer.gs)
  if (matched) {
    Logger.log("  ↳ matched promotional keyword: \"" + matched + "\"");
    return true;
  }
  return false;
}

/**
 * v1.0.8: renamed from isAccountNoticeEmail — scope widened past just
 * account/security notices (see NON_TRANSACTIONAL_KEYWORDS above).
 */
function isNonTransactionalEmail(subject, bodyText) {
  // v1.1.63: a reply or a forward is a conversation (with the bank's staff, or your own), never an alert
  if (/^\s*(RE|RV|FW|FWD|TR)\s*:/i.test(String(subject || ''))) {
    Logger.log('  ↳ a reply or forward — a conversation, not an alert');
    return true;
  }
  const upper = (subject + ' ' + bodyText).toUpperCase();
  const matched = findMatchingKeyword(upper, NON_TRANSACTIONAL_KEYWORDS); // v1.1.19: shared engine (02_categorizer.gs)
  if (matched) {
    Logger.log("  ↳ matched non-transactional keyword: \"" + matched + "\"");
    return true;
  }
  return false;
}

/**
 * v1.0.8: true if this is a real transaction alert describing a DECLINED /
 * failed charge — no money moved, so it must not be logged as an expense.
 */
function isDeclinedTransactionEmail(subject, bodyText) {
  // v1.1.63: LAFISE's "Aviso de transferencia" reports its result — "Estado: Error" means no money moved (reported: two
  // failed rent payments would have been saved as transfers)
  const failed = flatText(bodyText).match(/\bEstado:\s*(Error|Rechazad[ao]|Fallid[ao]|Cancelad[ao]|Denegad[ao])\b/i);
  if (failed) {
    Logger.log('  ↳ the transfer failed: "Estado: ' + failed[1] + '"');
    return true;
  }
  const upper = (subject + ' ' + bodyText).toUpperCase();
  const matched = findMatchingKeyword(upper, DECLINED_KEYWORDS); // v1.1.19: shared engine (02_categorizer.gs)
  if (matched) {
    Logger.log("  ↳ matched declined-transaction keyword: \"" + matched + "\"");
    return true;
  }
  return false;
}

/**
 * Classifies a transaction email into Transaction / Transfer / Card Payment / Cashback.
 * v1.0.9: checks confirmed subject lines first (TYPE_SUBJECT_KEYWORDS), then
 * falls back to body-keyword guessing (TYPE_KEYWORDS). Defaults to
 * "Transaction" (a card consumption) when nothing else matches.
 */
/**
 * v1.1.19 (C3): subject-only type detection. Returns null when the subject
 * isn't one of the confirmed ones. Used on its own by
 * recategorizeAllTransactions() (04_sheetsWriter.gs), which only has the
 * subject — it used to call detectTransactionType(subject, MERCHANT), i.e.
 * it fed the merchant name in as if it were the email body, so 'ACH' inside
 * "CACHAREPA" re-typed a real purchase as Transfer on every run (verified),
 * and any type that had been decided from the real body got reverted.
 */
function detectTypeFromSubject(subject) {
  const upper = String(subject || '').toUpperCase();
  for (let type in TYPE_SUBJECT_KEYWORDS) {
    if (findMatchingKeyword(upper, TYPE_SUBJECT_KEYWORDS[type])) return type;
  }
  return null;
}

function detectTransactionType(subject, bodyText) {
  const bySubject = detectTypeFromSubject(subject);
  if (bySubject === 'Transfer' || bySubject === 'Card Payment' || bySubject === 'Incoming') return bySubject;
  const upper = (String(subject || '') + ' ' + String(bodyText || '')).toUpperCase();
  if (bySubject === 'Transaction') {
    // Confirmed consumo template: the body may only refine it to Cashback
    // (a refund row in the same template) — never to Transfer/Card Payment.
    return findMatchingKeyword(upper, TYPE_KEYWORDS['Cashback']) ? 'Cashback' : 'Transaction';
  }
  // Unknown subject (BDI, new templates): body keywords, whole-word for
  // short ones like 'ACH' (see keywordMatches(), 02_categorizer.gs).
  for (let type in TYPE_KEYWORDS) {
    if (findMatchingKeyword(upper, TYPE_KEYWORDS[type])) return type;
  }
  return 'Transaction';
}


/**
 * v1.1.19 (C1): turns a user-facing inclusive date range into exact
 * [start, endExclusive) bounds in the script's time zone.
 * Why: Gmail's `before:` operator EXCLUDES the date it's given (Google's own
 * example `after:2004/04/16 before:2004/04/18` returns the 16th and 17th).
 * The old query used `before:<end date>`, so "Monitor Gmail Now" never saw
 * today's emails, every date-range run silently dropped its own end date,
 * and the 6 AM run lost the LAST DAY OF EVERY MONTH (the run on the 30th
 * stopped at the 29th; the run on the 1st searched `after:X before:X`, an
 * empty window). Bounds are sent to Gmail as epoch seconds, which Gmail
 * accepts and which also removes any ambiguity about which time zone Gmail
 * uses for plain yyyy/MM/dd dates. Accepts 'yyyy-MM-dd' or 'yyyy/MM/dd'.
 */
function buildRangeBounds(startStr, endStr) {
  const tz = Session.getScriptTimeZone();
  const norm = v => String(v).trim().replace(/\//g, '-');
  const start = Utilities.parseDate(norm(startStr), tz, 'yyyy-MM-dd');
  const endExclusive = Utilities.parseDate(norm(endStr), tz, 'yyyy-MM-dd');
  if (isNaN(start.getTime()) || isNaN(endExclusive.getTime())) {
    throw new Error('Invalid date range: ' + startStr + ' – ' + endStr);
  }
  if (start.getTime() > endExclusive.getTime()) {
    throw new Error('Start date (' + startStr + ') is after end date (' + endStr + ').');
  }
  endExclusive.setDate(endExclusive.getDate() + 1); // include the whole end day
  return { start: start, endExclusive: endExclusive };
}

function toEpochSeconds(date) {
  return Math.floor(date.getTime() / 1000);
}

/**
 * v1.1.19 (M5): paginated Gmail search. The date-range search used to make
 * ONE GmailApp.search(query, 0, 500) call, so a big quarterly backlog lost
 * everything past thread 500 without a word. Pages through results up to
 * `limit` and reports whether the cap was reached so the run summary can say
 * so. (The old rolling-window searchTransactionEmails() was removed here —
 * nothing had called it since v1.1.12.)
 */
const MAX_THREADS_PER_RUN = 2000;

function gmailSearchAll(query, limit) {
  const PAGE = 100;
  let threads = [];
  let start = 0;
  while (threads.length < limit) {
    const want = Math.min(PAGE, limit - threads.length);
    const batch = GmailApp.search(query, start, want);
    threads = threads.concat(batch);
    start += batch.length;
    if (batch.length < want) return { threads: threads, capped: false };
  }
  return { threads: threads, capped: true };
}

/**
 * Diagnostic helper (added v1.0.4, sender logging added v1.0.5). Run this
 * directly from the Apps Script editor — pick debugBankEmailSample in the
 * function dropdown, run it, then View > Logs — any time the monitor comes
 * back with 0 results, or to confirm BHD's/POPULAR's real sender (still
 * unconfirmed as of v1.0.5 — see the BANK_PATTERNS comment above). It
 * searches by bank name ONLY, no domain/keyword restriction, so you see
 * everything, including false positives.
 */
function debugBankEmailSample(daysBack = 30, perBank = 5) {
  const afterDate = Utilities.formatDate(
    new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000), Session.getScriptTimeZone(), 'yyyy/MM/dd');
  for (let bankName in BANK_PATTERNS) {
    const keyword = BANK_PATTERNS[bankName].keywords[0];
    const query = `${keyword} after:${afterDate}`;
    const threads = GmailApp.search(query, 0, perBank);
    Logger.log(`--- ${bankName} (query: "${query}") — ${threads.length} thread(s) ---`);
    threads.forEach(t => {
      const msg = t.getMessages()[0];
      Logger.log(`  [${msg.getDate()}] isUnread=${msg.isUnread()} | From: ${msg.getFrom()} | ${msg.getSubject()}`);
    });
  }
  Logger.log("Done. All 5 banks now have a confirmed sender (see BANK_PATTERNS above); " +
             "re-run this if a new promotional/marketing address starts showing up " +
             "under a bank you track.");
}

/**
 * v1.1.19 (E7): per-run counters, surfaced in the final summary alert —
 * before this, a filtered or unparseable email only ever showed up in the
 * execution log.
 */
function newParseStats() {
  return {
    messagesSeen: 0, outOfRange: 0, notOwnBank: 0, promotional: 0,
    nonTransactional: 0, declined: 0, amountNotFound: 0, parseErrors: 0, placeholders: 0, reversals: 0,
    unrecognized: [], readIds: [],  // v1.1.35: emails for the Unrecognized sheet, and emails read cleanly
    alreadySaved: 0,                 // v1.1.36: skipped without reading — already in Transactions
    filteredIds: [],                 // v1.1.49: read, nothing to save (statements, promotions…) — for the read log
    statements: [],                  // v1.1.167: the statements that added up — for the daily email (noteStatements)
    statementIds: []                 // v1.1.87: statements read with their rows — for the read log (the daily run skips them)
  };
}

/**
 * Extract transactions from email threads.
 * History: v1.0.4 stopped skipping read messages (dedup is the real guard);
 * v1.0.9 made parseEmailMessage() return several items per email; v1.1.5
 * added rawCustomRules so a personal rule can categorize any Type.
 * v1.1.19:
 *  - (M6) takes the run's `range` and skips messages outside it. Gmail
 *    matches THREADS, and it groups every BHD alert with the same subject
 *    into one thread, so one thread can hold months of messages — all of
 *    them were re-parsed on every run, eating into the 6-minute limit.
 *  - returns { transactions, stats, failedThreadIds } — failedThreadIds are
 *    threads with a message that couldn't be parsed, which
 *    markEmailsAsProcessed() now leaves UNREAD so they stay visible (M4).
 *  - the merged `customRules` argument is gone (see categorizeTransaction()).
 */
function extractTransactionsFromThreads(threads, rawCustomRules, range, opts) {
  opts = opts || {};
  const transactions = [];
  const stats = newParseStats();
  const failedThreadIds = new Set();
  // v1.1.36: an email already in Transactions isn't read again (reading is what takes time), and reading stops at
  // opts.deadline — the threads not reached stay unread and are picked up by the next run.
  const skipIds = opts.skipIds || new Set();
  const clock = opts.clock || (() => Date.now());
  const processedThreads = [];
  let stopped = null;

  for (let t = 0; t < threads.length; t++) {
    const thread = threads[t];
    if (opts.deadline && clock() > opts.deadline) {
      stopped = { remaining: threads.length - t, processed: t };
      Logger.log("⏸ Stopped reading at the time budget: " + stopped.remaining + " thread(s) left for the next run");
      break;
    }
    for (let message of thread.getMessages()) {
      if (range) {
        const d = message.getDate();
        if (d < range.start || d >= range.endExclusive) { stats.outOfRange++; continue; }
      }
      stats.messagesSeen++;
      // v1.1.55: statements are read again — each row is recognized by its reference, and a newer version may take more rows.
      // v1.1.87: but not on every daily run: the window starts on the 1st, so by mid-month the run re-read three PDFs
      // and checked 114 rows already saved, for nothing (~90 s of the 6 AM run of Nov 16, cut off at 6 minutes). The
      // daily run skips a statement this version already read (opts.statementsRead, from the read log); a new
      // statement is another email, read when it arrives; after an update, or by date range, it is read again.
      const statement = isStatementEmail(message);
      if (statement ? !!(opts.statementsRead && opts.statementsRead.has(message.getId())) : skipIds.has(message.getId())) {
        stats.alreadySaved++;
        continue;
      }
      const result = parseEmailMessage(message, rawCustomRules, stats);
      if (statement && result.status === 'ok') stats.statementIds.push(message.getId());
      if (result.status === 'failed') failedThreadIds.add(thread.getId());
      transactions.push(...result.items);
      // v1.1.35: what the Unrecognized sheet lists — not saved, or saved with an unreadable merchant
      const unreadable = result.status === 'ok' && result.items.some(it => it.merchant === GARBLED_PLACEHOLDER);
      if (result.status === 'failed' || unreadable) {
        stats.unrecognized.push({ id: message.getId(), date: message.getDate(), bank: result.bank || (result.items[0] || {}).bank || '',
          subject: message.getSubject() || '', reason: unreadable ? 'Saved — merchant unreadable (red row in Transactions)' : result.reason,
          snippet: result.snippet || (unreadable ? (result.items[0].description || '') : '') });
      } else if (result.status === 'ok' || result.status === 'filtered') {
        stats.readIds.push(message.getId());
        if (result.status === 'filtered') stats.filteredIds.push(message.getId());
      }
    }
    processedThreads.push(thread);
  }
  return { transactions: transactions, stats: stats, failedThreadIds: failedThreadIds, processedThreads: processedThreads, stopped: stopped };
}

/**
 * v1.1.19 (M1): true if the email has at least one APPROVED row. The
 * whole-email "declined" filter used to discard a multi-row BHD table
 * entirely if ANY row said "Declinada" — including the approved rows, which
 * the extractor already knows how to keep. Now the email-level filter only
 * fires when nothing in it was approved; row-level status is handled by the
 * extractors (they flag declined rows with `declined: true`).
 * ("NO FUE APROBADA"/"NO APROBADA" are removed first so they don't count.)
 */
function hasApprovedRow(text) {
  const cleaned = String(text || '').toUpperCase().replace(/\bNO\s+(FUE\s+)?APROBAD[AO]\b/g, '');
  return /\bAPROBAD[AO]\b/.test(cleaned);
}

/**
 * v1.1.19 (M3): IsCredit = money coming IN (an abono). It used to be YES
 * whenever the WHOLE email body mentioned "crédito" or "depósito" anywhere,
 * including boilerplate like "tu tarjeta de crédito". Now: Card Payment and
 * Cashback are credits by definition; otherwise only an explicit CRÉDITO /
 * DEPÓSITO inside THIS item's own context counts, and the product name
 * "TARJETA DE CRÉDITO" never does.
 */
function computeIsCredit(type, context) {
  if (type === 'Card Payment' || type === 'Cashback') return true;
  const upper = String(context || '').toUpperCase().replace(/TARJETA\s+DE\s+CR[ÉE]DITO/g, '');
  return /\b(CR[ÉE]DITO|DEP[ÓO]SITO)\b/.test(upper);
}

/**
 * v1.1.66: the email's text. Some emails carry an EMPTY plain-text part and everything in the HTML (LAFISE's
 * "¡Transferencia exitosa!", seen in a real .eml): getPlainBody() alone gave nothing and the email went to
 * Unrecognized as "Amount not found". Then the HTML is read as text. A plain part with any text is used as before.
 */
function emailPlainText(message) {
  let text = '';
  try { text = String(message.getPlainBody() || ''); } catch (e) { text = ''; }
  if (/\S/.test(text) || typeof message.getBody !== 'function') return text;
  try { return htmlToPlainText(message.getBody()) || text; } catch (e) { return text; }
}

const HTML_ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", aacute: 'á', eacute: 'é', iacute: 'í',
  oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ',
  Uuml: 'Ü', iexcl: '¡', iquest: '¿', ordm: 'º', ordf: 'ª', deg: '°', copy: '©', reg: '®', euro: '€', middot: '·', ndash: '–',
  mdash: '—', hellip: '…', laquo: '«', raquo: '»' };

/**
 * v1.1.66: HTML → text the way the extractors expect it from Gmail: one line per block or table cell, bold as *text*
 * (as getPlainBody() writes it), entities decoded; styles, scripts and comments dropped; no empty lines. Pure.
 */
function htmlToPlainText(html) {
  const code = n => (n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : '');
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(b|strong)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (m, tag, inner) => {
      const x = inner.replace(/<[^>]*>/g, '').trim();
      return x ? '*' + x + '*' : '';
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|tr|td|th|li|ul|ol|table|tbody|thead|tfoot|h[1-6]|blockquote|center)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (m, n) => code(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => code(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => (HTML_ENTITIES[n] !== undefined ? HTML_ENTITIES[n] : m))
    .split('\n').map(line => line.replace(/[ \t\r\f\v ]+/g, ' ').trim()).filter(Boolean).join('\n');
}

/**
 * Parse one email into zero or more transaction items.
 * History: v1.0.5 bank by sender domain; v1.0.3/v1.0.8 promotional,
 * non-transactional and declined filters; v1.0.9 array of items; v1.1.0
 * bank+type-specific extractors with the generic fallback; v1.1.5 Custom
 * Rules checked first for every Type; v1.1.13 messageId = Gmail id + index.
 * v1.1.19:
 *  - returns { items, status } — status is 'ok', 'filtered', 'skipped' or
 *    'failed', and `stats` (see newParseStats()) is updated in place.
 *  - (E2) categorizes on the MERCHANT, the same text "🔁 Recategorize" uses.
 *    It used to categorize on the raw match context here and on the
 *    Description there, so the two could disagree and every run rewrote
 *    categories back and forth.
 *  - (M1) declined rows flagged by an extractor are dropped individually;
 *    if every row was declined, the email is skipped WITHOUT falling back to
 *    extractAllAmounts() — that fallback used to save a declined BANESCO
 *    charge anyway, plus its "Dispones de RD$ …" balance as a second row.
 *  - (M3) IsCredit via computeIsCredit().
 */
function parseEmailMessage(message, rawCustomRules, stats) {
  stats = stats || newParseStats();
  try {
    const subject = message.getSubject() || '';
    const plainText = emailPlainText(message);   // v1.1.66: the HTML when the plain-text part is empty
    const fromAddress = message.getFrom() || ''; // e.g. "LAFISE CF <notificaciones@bancolafise.com>"

    // v1.0.5: bank by the sender's DOMAIN, not by the bank name appearing in
    // the text (Uber receipts mention "LAFISE" as the payment method).
    let bank = null;
    let bankPattern = null;
    for (let bankName in BANK_PATTERNS) {
      const pattern = BANK_PATTERNS[bankName];
      if (pattern.fromDomain && fromAddress.toLowerCase().includes(pattern.fromDomain.toLowerCase())) {
        bank = bankName;
        bankPattern = pattern;
        break;
      }
    }
    if (!bank) {
      stats.notOwnBank++;
      Logger.log("Bank not detected (sender domain not recognized): " + fromAddress + " | " + subject);
      return { items: [], status: 'skipped' };
    }

    // v1.1.51: a bank statement (PDF): the incoming transfers the bank didn't notify
    const statement = bankStatementFor(bankPattern, subject);   // v1.1.85: a bank can have two (BANESCO: savings and card)
    if (statement) {
      return parseStatementEmail(message, bank, statement, rawCustomRules, stats);
    }

    // v1.1.62: emails a bank sends that are not a movement of their own (a confirmation of one already notified, a
    // code created but not yet used). Declared per bank; filtered before anything else, so a rescue can't revive them.
    const ignored = (bankPattern.ignore || []).find(rule => rule.test(subject + ' ' + flatText(plainText)));
    if (ignored) {
      stats.nonTransactional++;
      Logger.log("Skipped (" + bank + ": not a movement of its own): " + subject);
      return { items: [], status: 'filtered' };
    }

    if (isPromotionalEmail(subject, plainText)) {
      stats.promotional++;
      Logger.log("Skipped promotional email: " + subject);
      return { items: [], status: 'filtered' };
    }
    if (isNonTransactionalEmail(subject, plainText)) {
      // v1.1.60: a footer like "we'll never ask for your card's security code" isn't a security-code email. When the
      // bank's own extractor finds a real transaction (an amount), the email is read; otherwise it's filtered.
      const bankType = bankTransactionType(bankPattern, subject, plainText);   // v1.1.61: the bank's own reading first
      const real = bankPattern.extractors && Object.keys(bankPattern.extractors).length &&
        extractTransactionItems(bank, bankType, plainText).some(x => x && (x.amount > 0 || x.unknown));   // v1.1.83: unknown → Unrecognized
      if (!real) {
        stats.nonTransactional++;
        Logger.log("Skipped non-transactional email: " + subject);
        return { items: [], status: 'filtered' };
      }
      Logger.log("Kept: a real transaction whose footer only mentions a non-transactional phrase — " + subject);
    }
    if (isDeclinedTransactionEmail(subject, plainText) && !hasApprovedRow(plainText)) {
      stats.declined++;
      Logger.log("Skipped declined/failed transaction: " + subject);
      return { items: [], status: 'filtered' };
    }

    const date = formatDate(message.getDate());
    const type = bankTransactionType(bankPattern, subject, plainText);   // v1.1.61
    const emailType = type;   // v1.1.62: items may override it, one by one

    let items = extractTransactionItems(bank, type, plainText);
    items.forEach(it => { it.merchant = fixStatusAsMerchant(it.merchant, subject, plainText); });   // v1.1.34
    const declinedRows = items.filter(it => it.declined).length;
    items = items.filter(it => !it.declined);
    // v1.1.83: an extractor that recognizes its template but not what it says (a type not seen yet) never guesses
    const unknown = items.find(it => it.unknown);
    if (unknown) {
      stats.amountNotFound++;
      const snippet = plainText.substring(0, 700).replace(/\s+/g, ' ').trim();
      Logger.log("Not read (" + unknown.unknown + ") | " + bank + " | " + subject);
      return { items: [], status: 'failed', bank: bank, reason: unknown.unknown, snippet: snippet };
    }
    if (items.length === 0 && declinedRows > 0) {
      stats.declined++;
      Logger.log("Skipped declined transaction (row-level status): " + subject);
      return { items: [], status: 'filtered' };
    }
    if (items.length === 0 && !bankPattern.strict) {   // v1.1.61: a strict bank's unknown email is never guessed
      items = extractAllAmounts(plainText, bankPattern);
    }
    if (items.length === 0) {
      stats.amountNotFound++;
      const snippet = plainText.substring(0, 700).replace(/\s+/g, ' ').trim();
      Logger.log("Amount not found | " + bank + " | " + subject + " | Body: \"" + snippet + "\"");
      return { items: [], status: 'failed', bank: bank, reason: bankPattern.strict ? STRICT_BANK_NOTE : 'Amount not found', snippet: snippet };
    }

    const results = [];
    const baseMessageId = message.getId(); // v1.1.13: unique per email
    let itemIndex = 0;
    for (let item of items) {
      // v1.0.3: skip zero-amount lines (v1.1.19: and NaN, which used to slip through)
      if (!(item.amount > 0)) {
        Logger.log("Skipped $0.00 line within: " + subject);
        continue;
      }
      // v1.1.23: a reversal is saved as a NEGATIVE amount; its merchant and
      // category are filled in from the original purchase at save time
      // (resolveReversals(), 04_sheetsWriter.gs), so the two net to zero.
      const isReversal = !!item.reversal;
      if (isReversal) stats.reversals++;
      const merchant = isReversal ? REVERSAL_UNMATCHED : (String(item.merchant || '').trim() || 'Unknown Merchant');
      // v1.1.62: an item can carry its own type (the tax row of a card payment is a Transfer, not the payment itself)
      const type = item.type || emailType;
      let category = findCustomRuleOverride(merchant, rawCustomRules);
      if (!category && type === 'Transaction' && !isReversal) {   // a reversal takes its original's category
        category = categorizeTransaction(merchant);
      }
      // v1.1.70: a bank's tax-and-commission row, a loan installment (broker deposits: at the run's Recategorize, which
      // reads Investment Accounts)
      if (!category && type === 'Transfer') category = autoTransferCategory(merchant, []);
      // v1.1.51: money received is saved NEGATIVE, like a reversal — given a category (a Custom Rule, or by hand) it
      // reduces what you spent there; money from your own account is Exclude
      const isIncoming = type === 'Incoming';
      if (item.own && (isIncoming || type === 'Transfer')) category = EXCLUDE_CATEGORY;   // v1.1.63: sent, too
      // v1.1.23: paying the card is never spending — explicit "Exclude"
      if (type === 'Card Payment') category = EXCLUDE_CATEGORY;
      if (merchant === GARBLED_PLACEHOLDER) stats.placeholders++;
      const currency = item.currency || 'DOP';

      Logger.log("Parsed OK | " + bank + " | " + type + " | " + (category || '-') + " | " + currency + " " +
                 item.amount + " | merchant=\"" + merchant + "\" | Context: \"" + (item.context || '') + "\"");

      results.push({
        date: date,
        bank: bank,
        merchant: merchant,
        amount: isReversal || isIncoming ? -item.amount : item.amount,
        currency: currency,
        category: category,
        type: type,
        description: item.own && (isIncoming || type === 'Transfer') ? merchant + OWN_ACCOUNT_SUFFIX : merchant,
        reversal: isReversal,
        timeKey: item.timeKey || '',
        txRef: item.ref ? bank + ':' + item.ref : '',
        subject: subject,
        timestamp: new Date().toISOString(),
        messageId: baseMessageId + '_' + (itemIndex++),
        isCredit: isReversal || isIncoming || computeIsCredit(type, item.context),
        isCashback: type === 'Cashback'
      });
    }
    return { items: results, status: 'ok' };
  } catch (error) {
    stats.parseErrors++;
    Logger.log("Error parsing email: " + error + (error && error.stack ? " | " + error.stack : ""));
    let snippet = '';
    try { snippet = String(emailPlainText(message)).substring(0, 700).replace(/\s+/g, ' ').trim(); } catch (e) { snippet = ''; }
    return { items: [], status: 'failed', bank: '', reason: 'Could not read: ' + error, snippet: snippet };
  }
}

/**
 * v1.1.0: routes to the right bank+type-specific extractor, all written and
 * tested against real .eml samples (Sept 23, 2026). Each returns an array of
 * {amount, merchant, context}. BDI has no real sample yet, so it goes
 * straight to the generic fallback (extractAllAmounts, further below).
 */
/**
 * v1.1.1: detects USD vs DOP from the matched text itself.
 * v1.1.5: broadened to any 2-3 letter code, to catch a real COP transaction
 * — but that was TOO broad: a live run showed it capturing garbage like
 * "FKR", "WEC", "QAH", "JDH", "UCO", "BGJ" as "currency" — random uppercase
 * fragments from authorization codes, reference numbers, and other noise in
 * the email body that happened to precede a digit somewhere in the matched
 * context window.
 * v1.1.6: BUG FIX — reverted to a fixed, explicit list of the 4 currencies
 * actually relevant here (DOP, USD, EUR, COP), per request, rather than a
 * generic [A-Z]{3} wildcard. Extend this list deliberately if a genuine new
 * currency shows up in real data — don't widen it back to a wildcard.
 */
function detectCurrencyFromMatch(matchText) {
  // v1.1.63: "US" is dollars only as "US$" (or USD) — a LAFISE authorization code like "US34K7" read as US 12 made a
  // DOP purchase USD (reported, Uber Eats DOP 390)
  const m = matchText.match(/\b(RD|US(?=\s*\$)|DOP|USD|EUR|COP)\s*\$?\s*[\d,]/);
  if (!m) return 'DOP';
  if (m[1] === 'RD') return 'DOP';
  if (m[1] === 'US') return 'USD';
  return m[1];
}

/**
 * Dispatches to the bank+type extractor declared in BANK_PATTERNS.
 * History: v1.1.10 fixed LAFISE transfers always using the consumo
 * extractor (they had no extractor of their own, so they fell through to the
 * generic fallback and produced garbled merchants).
 * v1.1.19 (E4): table lookup. Anything that isn't a Transfer (Transaction,
 * Card Payment, Cashback) uses the bank's consumo extractor, as before; a
 * bank with no extractor (BDI) returns [] and parseEmailMessage() falls back
 * to extractAllAmounts().
 */
function extractTransactionItems(bank, type, text) {
  const extractors = (BANK_PATTERNS[bank] && BANK_PATTERNS[bank].extractors) || {};
  const fn = type === 'Transfer' ? extractors.transfer : type === 'Incoming' ? extractors.incoming :
    (type === 'Card Payment' && extractors.cardPayment) || extractors.consumo;   // v1.1.61: a card payment's own template
  return fn ? fn(text) : [];
}

/**
 * v1.1.61: the type of an email, read by its bank first. Some banks use one subject for different things (Banreservas'
 * "Recibo de la transacción" is a transfer or a withdrawal; BDI's "Comprobante transacción Interbancaria" is sent or
 * received), so a bank can declare detectType(subject, text); when it returns nothing, the shared rules decide.
 */
function bankTransactionType(bankPattern, subject, text) {
  const own = bankPattern && bankPattern.detectType ? bankPattern.detectType(subject, flatText(text)) : null;
  return own || detectTransactionType(subject, text);
}

/**
 * LAFISE consumo ("Servicio de Alerta - Nuevo Consumo"). Real sample:
 *   Comercio/Ciudad/País:
 *   UBER*EATS SANTO DOMINGO DOM
 *   ...
 *   Monto:
 *   DOP 412.86
 * Merchant comes BEFORE the amount here — the opposite of every other bank.
 * `[\s\S]*?` (not `.*?`) bridges the Fecha/Marca/Tarjeta/Autorización/
 * Referencia/Tipo fields in between regardless of the newlines they contain.
 */
function extractLAFISETransactions(text) {
  const re = /Comercio\/Ciudad\/País:\s*([^\n]+?)\s*\n[\s\S]*?Monto:\s*\**\s*(RD|DOP|USD|US\$|EUR|COP)?\s*\$?\s*([\d,]+\.?\d*)/gi;
  const results = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    // v1.1.62: the currency written next to the amount wins; the whole context (every field between the merchant and
    // the amount) is only the fallback when the amount has none
    const currency = m[2] ? detectCurrencyFromMatch(m[2] + ' 0') : detectCurrencyFromMatch(m[0]);
    results.push({ merchant: m[1].replace(/^\*+|\*+$/g, '').trim().substring(0, 50), amount: parseFloat(m[3].replace(/,/g, '')), currency: currency, context: m[0].replace(/\s+/g, ' ').trim() });
  }
  return results;
}

/**
 * LAFISE transferencia ("<Nombre>, ¡Transferencia exitosa!").
 * v1.1.10: STOPGAP — no real LAFISE transfer .eml has been seen yet, only
 * the confirmed subject and sender (digital@notificaciones.lafise.com). A
 * live run showed the OLD behavior (silently falling through to the
 * generic backward-looking fallback, since this Type was never dispatched
 * to a dedicated extractor at all — see extractTransactionItems() above)
 * producing garbled mid-sentence merchant text. This deliberately extracts
 * the FIRST currency-prefixed amount in the body ONLY (not every one —
 * safer against accidentally grabbing an unrelated balance/limit figure
 * mentioned elsewhere) and labels the merchant generically rather than
 * guessing at a beneficiary field whose label hasn't been confirmed to
 * exist in this template. Known limitation: won't split a same-day bundle
 * of multiple LAFISE transfers into separate rows (unconfirmed whether
 * LAFISE even bundles transfers the way BHD does). Share a real LAFISE
 * transfer .eml to replace this with a proper extractor, the same way
 * BANESCO/BHD/POPULAR were built from real samples.
 * v1.1.12: tries a handful of common Spanish reference-number labels
 * (Referencia / No. Referencia / Número de confirmación / Confirmación) and
 * appends whatever it finds to the placeholder — "LAFISE Transfer (ref:
 * XXXXX)" instead of the fully generic label, per request, so the row is at
 * least traceable back to the real transfer even without a confirmed
 * beneficiary field. Silently keeps the plain placeholder if none of these
 * labels match (still a guess at the real template).
 * v1.1.66: a real .eml is in hand: "Acabas de realizar una transferencia de USD 75.50 entre tus cuentas. … De paso te
 * dejamos tu número de referencia: <n>", all in the HTML (the plain-text part is empty — see emailPlainText()). The
 * amount and reference rules above read it; "entre tus cuentas" makes it yours (Exclude). Only a transfer between
 * your own accounts has been seen: one to someone else is read the same way, without a beneficiary.
 */
function extractLAFISETransferTransactions(text) {
  // v1.1.19: first amount that is NOT an available-balance figure.
  const amtRe = /\b(?:RD|DOP|USD|US\$|EUR|COP)\s*\$?\s*([\d,]+\.?\d*)/gi;
  let m = null, cand;
  while ((cand = amtRe.exec(text)) !== null) {
    if (!isBalanceAmount(text, cand.index)) { m = cand; break; }
  }
  if (!m) return [];
  const amount = parseFloat(m[1].replace(/,/g, ''));
  if (amount === 0) return [];

  let merchant = 'LAFISE Transfer (details unconfirmed)';
  const refMatch = text.match(/(?:No\.?\s*Referencia|Referencia|Número de [Cc]onfirmaci[oó]n|Confirmaci[oó]n)\s*[:\-]?\s*([A-Za-z0-9\-\.]{4,30})/i);
  if (refMatch) {
    merchant = `LAFISE Transfer (ref: ${refMatch[1]})`;
  }

  return [{
    merchant: merchant,
    amount: amount,
    currency: detectCurrencyFromMatch(m[0]),
    context: text.substring(0, 400).replace(/\s+/g, ' ').trim(),
    ref: refMatch ? refMatch[1] : '',   // v1.1.23: bank's unique id → duplicate guard
    own: /\bentre tus cuentas\b/i.test(flatText(text))   // v1.1.66: "…una transferencia de USD 75.50 entre tus cuentas."
  }];
}

/**
 * BANESCO consumo, approved ("Alerta de Consumo Banesco RD"). Real sample:
 *   "...presenta un consumo de RD$ 2,640.00, en SM BRAVO LA ESPERILLA y su
 *    estado es aprobada."
 * Amount comes BEFORE the merchant here. A declined variant exists with
 * different wording ("...ha sido rechazada...") that this pattern doesn't
 * match at all (no "y su estado es APROBADA/status" phrase in that
 * template) — declined ones are also caught by the whole-email
 * isDeclinedTransactionEmail() check upstream, this is defense-in-depth.
 */
function extractBANESCOConsumoTransactions(text) {
  const re = /consumo de\s*(?:RD|DOP|USD|US\$|EUR|COP)?\s*\$?\s*([\d,]+\.?\d*),?\s*en\s+([^\n]+?)\s+y su estado es\s+(\w+)/gi;
  const results = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const declined = /RECHAZ|DECLIN/i.test(m[3]); // v1.1.19: flagged, not dropped (M1)
    results.push({ declined: declined, merchant: m[2].trim().substring(0, 50), amount: parseFloat(m[1].replace(/,/g, '')), currency: detectCurrencyFromMatch(m[0]), context: m[0].replace(/\s+/g, ' ').trim() });
  }
  return results;
}

/**
 * BANESCO transferencia ("Notificación de Transferencia Realizada"). Real
 * sample: "Monto: DOP545.00" ... later ... "Nombre del Beneficiario: AURORA
 * BEATRIZ PEREZ FERNANDEZ". Uses the beneficiary's name as "merchant" —
 * Category stays blank for Type=Transferencia regardless (Regla 3), this is
 * just for the description/record.
 */
function extractBANESCOTransferTransactions(text) {
  // v1.1.80: the new template (canalesdigitales@) writes the currency AFTER the amount ("Monto: 12,345.67DOP"), and a
  // field can be empty ("Banco Beneficiario:" ⏎), so a label's value never continues on the next line
  const re = /Monto:\s*(?:RD|DOP|USD|US\$|EUR|COP)?\s*\$?\s*([\d,]+\.?\d*)[ \t]*(RD\$|US\$|DOP|USD|EUR)?[\s\S]*?Nombre del Beneficiario:[ \t*]*([^\n]*)/gi;
  const results = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const after = text.substring(m.index, m.index + 800);
    // v1.1.23: the bank's own unique id ("No. Referencia: E000073.A1195451") — the same
    // transfer notice arrived twice in one thread, with identical content.
    const refM = after.match(/No\.?\s*Referencia:\s*([A-Za-z0-9.\-]{4,40})/i);
    let name = flatText(m[3]);
    if (!name) name = flatText((after.match(/Concepto:[ \t*]*LBTR[ \t]+([^\n]+)/i) || [])[1] || '');   // v1.1.80
    if (!name) name = 'Transferencia Banesco' + (refM ? ' (ref: ' + refM[1] + ')' : '');
    results.push({ merchant: name.substring(0, 50), amount: parseFloat(m[1].replace(/,/g, '')),
      currency: m[2] ? moneyCurrency(m[2]) : detectCurrencyFromMatch(m[0]), context: m[0].replace(/\s+/g, ' ').trim(), ref: refM ? refM[1] : '' });
  }
  return results;
}

/**
 * BHD consumo ("BHD Notificación de Transacciones") — a real table:
 *   Fecha | Moneda | Monto | Comercio | Estado | Tipo   (header, once)
 *   01/09/2026 08:38 am / RD / $118.40 / FCIA MEDICAR... / Aprobada / Compra  (one row per transaction)
 * The `g` flag naturally picks up every repeating 6-line row block, so this
 * is the one most likely to correctly handle the same-day-bundling case the
 * user described, once a real multi-row sample confirms the row layout
 * repeats the same way for row 2, 3, etc.
 */
/**
 * BHD consumo ("BHD Notificación de Transacciones") — a table (Fecha /
 * Moneda / Monto / Comercio / Estado / Tipo), one row per transaction.
 * v1.1.11: BUG FIX — required a literal `\n` between every field, which
 * broke on a real failing sample: "08/04/2026 10:20 am US $7.85 LIBERTARIO
 * COFFEE ROASTER Aprobada Compra" — fields separated by spaces, not
 * newlines (also the first confirmed sample with currency "US" rather than
 * "RD"). Switched every field separator from `\n` to `\s+` (matches either),
 * and anchored the boundary between the merchant and the following fields
 * to the known status words ("Aprobada"/"Rechazada"/"Declinada") instead of
 * a bare `\w+` — needed because a non-greedy merchant capture bordered by
 * `\s+` alone (ambiguous with the spaces INSIDE a multi-word merchant name
 * like "LIBERTARIO COFFEE ROASTER") would otherwise stop too early and
 * misattribute merchant words to Status/Type. Re-verified against both
 * previously-working real samples plus this new one — all three still
 * extract correctly.
 */
// v1.1.69: "Denegada- Confirme Banco" (real sample, another user's Unrecognized: three declined attempts in two minutes,
// "Amount not found" because the status wasn't known) — a declined row, with a note after a dash
const BHD_ROW_STATUSES = 'Aprobada|Rechazada|Declinada|Denegada|Denegado|Reversada|Reversado|Reverso';

/**
 * v1.1.23: a REVERSAL row (real .eml, 06/05/2026: the same table row a few
 * seconds later with Estado "Reversada" and an EMPTY Comercio cell) used to
 * match nothing here — the status list didn't include it and the merchant
 * was mandatory — so the generic fallback saved it as a brand-new RD$488
 * "Unknown Merchant" expense. Now: the merchant is optional (and can never
 * swallow a status word, so a one-line multi-row body can't merge rows), and
 * a reversed row comes back with `reversal: true` plus `timeKey` — the
 * table's own date+time, identical on the purchase and its reversal — so
 * saveTransactions() can pair them (see resolveReversals()).
 */
function extractBHDConsumoTransactions(text) {
  const merchant = `((?:(?!\\b(?:${BHD_ROW_STATUSES})\\b)[^\\n])+?)`;
  const re = new RegExp(`(\\d{2}\\/\\d{2}\\/\\d{4}[^\\n]*?)\\s+(RD|DOP|USD?|EUR|COP)\\s+\\$?\\s*([\\d,]+\\.?\\d*)` +
                        `(?:\\s+${merchant})?\\s+(${BHD_ROW_STATUSES})(?:\\s*-[^\\n]*?)?\\s+(\\w+)`, 'gi');
  const results = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const status = m[5];
    results.push({
      declined: /RECHAZ|DECLIN|DENEG/i.test(status), // v1.1.19: flagged, not dropped (M1)
      reversal: /REVERS/i.test(status),
      timeKey: m[1].replace(/\s+/g, ' ').trim(),
      merchant: (m[4] || '').trim().substring(0, 50),
      amount: parseFloat(m[3].replace(/,/g, '')),
      currency: detectCurrencyFromMatch(m[2] + ' ' + m[0]),
      context: m[0].replace(/\s+/g, ' ').trim()
    });
  }
  return results;
}

/**
 * BHD transferencia ("Transacciones entre mis productos"). Real single-
 * transaction sample:
 *   Monto:
 *   RD$ 91.37
 *   Beneficiario:
 *   <ACCOUNT HOLDER NAME>
 * v1.1.5: a real multi-transaction BHD transfer email (several transfers
 * bundled same-day, confirmed from a live screenshot) broke this — the
 * garbled merchant values saved (": *DO60BCBH0000...", "ta desde. EC:MQ...")
 * show the [\s\S]*? bridge jumping to the WRONG "Beneficiario:" across
 * transaction boundaries when "Producto origen/destino" fields repeat
 * between entries. Added a sanity check that rejects an obviously-broken
 * capture (looks like an account number / "Producto" label fragment rather
 * than a name) instead of saving garbage — this loses those rows rather
 * than mislabeling them, which is the safer failure mode until a real
 * multi-transaction sample is available to fix the pattern properly.
 */
/**
 * v1.1.10: shared detector for an obviously-broken merchant/beneficiary
 * capture — an account-number fragment, a field label like "Producto
 * destino:", or a stray mid-sentence continuation — rather than a real
 * name. Real merchant/beneficiary text from every bank seen so far is
 * always UPPERCASE (UBER*EATS, SM BRAVO, FCIA MEDICAR, AURORA BEATRIZ
 * PEREZ...), so a capture starting lowercase is itself a strong signal of
 * a broken capture, not just the bank-specific fragments already known.
 * Used both to reject a capture live (BHD/LAFISE transfer extractors) and
 * to clean up already-saved rows (see cleanGarbledMerchants() below).
 * v1.1.18: BUG FIX — removed the 'HOLA ' substring check. It was added to
 * catch the fragment "Hola <name>, Acabas de realiza..." (a greeting
 * leaking into a broken capture), but it was a false-positive magnet: a
 * real BANESCO merchant "HOLA PLAZA LAS AMERICAS" (a real business inside
 * Plaza Las Américas mall) was correctly extracted by
 * extractBANESCOConsumoTransactions(), then NUKED into the placeholder by
 * this check during the very next auto-recategorize pass — which runs at
 * the end of EVERY monitor run, so this silently corrupted the row
 * immediately after it was saved correctly, not just once. Confirmed the
 * original fragment this rule was for is still caught without it — it
 * starts lowercase (`^[a-z]`) AND contains a bracket, both independently
 * sufficient. 'ACABAS DE' alone was already redundant with those too but
 * is left as-is (harmless, no known false-positive risk).
 */
const GARBLED_PLACEHOLDER = '(unparsed — see Email Subject)'; // v1.1.19: moved here from 04_sheetsWriter.gs

const REVERSAL_UNMATCHED = 'Reversal (original purchase not found)'; // v1.1.23

/**
 * v1.1.34: a POPULAR "Código Cash" withdrawal has no merchant column (Monto | Moneda | Fecha | Estatus), so the
 * status word after the date — "Aprobada" — was saved as the merchant (seen in a live Raw_POPULAR). A status word is
 * never a merchant: a Código Cash email gets a clear label, anything else the unreadable-merchant placeholder.
 * The category was the fallback, Dining/Delivery + Entertainment + Other; since v1.1.70 it is Cash.
 */
const STATUS_WORD_MERCHANT = /^(APROBAD[AO]|RECHAZAD[AO]|DECLINAD[AO]|REVERSAD[AO]|REVERSO)$/i;
const CODIGO_CASH_MERCHANT = 'Código Cash (cash withdrawal)';
function fixStatusAsMerchant(merchant, subject, text) {
  if (!STATUS_WORD_MERCHANT.test(String(merchant || '').trim())) return merchant;
  return /C[OÓ]DIGO\s*CASH/i.test(String(subject || '') + ' ' + String(text || '')) ? CODIGO_CASH_MERCHANT : GARBLED_PLACEHOLDER;
}

function looksGarbled(text) {
  if (!text) return false;
  const t = String(text).trim();
  if (t.length === 0) return false;
  if (/^[a-z]/.test(t)) return true;       // real bank text is never lowercase-led
  if (/[\[\]]/.test(t)) return true;       // stray bracket from a truncated annotation
  if (/^[:*]/.test(t)) return true;
  const upper = t.toUpperCase();
  if (upper.includes('PRODUCTO') || upper.startsWith('TA DESDE') || /\*DO\d/.test(t) ||
      upper.includes('ACABAS DE')) return true;
  return false;
}

/**
 * BHD transferencia ("Transacciones entre mis productos"). Real confirmed
 * per-transaction field order:
 *   Producto origen: <acct> / Producto destino: <acct> / Descripción: /
 *   Monto: RD$ X / Beneficiario: <name> / Número de confirmación: ... /
 *   Fecha: ... / Tipo de transacción: ...
 * v1.1.15: BUG FIX — the garble rejection used `continue`, silently
 * dropping the item; if that was the only match, `results` came back
 * EMPTY, and parseEmailMessage() falls back to the generic
 * extractAllAmounts() (no garble protection), which re-extracted equally-
 * broken text. Fixed by never discarding — always keep the transaction.
 * v1.1.16: BUG FIX/CHANGE — a live log showed "Monto: *RD$ 2,950.00" with
 * an asterisk directly before the currency (Markdown-style bold from an
 * HTML→text conversion) that the amount regex didn't account for at all,
 * on top of the known multi-transaction-bundling issue. Also, garbled
 * captures strongly suggested some bundled transactions might be INTERNAL
 * transfers between the user's own BHD accounts, with no "Beneficiario:"
 * field at all. Rewritten to: (1) find every "Monto:" occurrence with its
 * own position, tolerating the asterisk; (2) for each, look FORWARD
 * (bounded to before the NEXT "Monto:") for its own "Beneficiario:"; (3) if
 * none is found there, look BACKWARD (bounded to after the PREVIOUS
 * "Monto:") for its own "Producto destino:" account — which structurally
 * comes before "Monto:", not after — and use its last 4 digits as a
 * traceable identifier instead of a name.
 * v1.1.18: CORRECTION from a real single-transaction .eml (self-transfer
 * between the user's own BHD accounts) — the v1.1.16 theory that an
 * internal/self transfer has NO "Beneficiario:" field was wrong. It DOES
 * have one; BHD just fills it with the account holder's own name
 * ("Beneficiario: <ACCOUNT HOLDER NAME>") rather than omitting the field. Verified
 * this real sample extracts correctly as-is (forward-look finds
 * "Beneficiario:" immediately, backward-look branch never triggers) — no
 * code change needed here, just correcting the inaccurate assumption in the
 * comment above so it doesn't mislead future debugging. The backward
 * "Producto destino:" fallback branch stays as defense-in-depth for
 * whatever templates it WAS built from, but its premise is unconfirmed —
 * still no real bundled multi-transaction .eml seen to verify that branch
 * or the field-order-repeats-per-row assumption against.
 */
function extractBHDTransferTransactions(text) {
  const results = [];
  const montoRe = /Monto:\s*\*?\s*(?:RD|DOP|USD|US\$|EUR|COP)?\s*\$?\s*([\d,]+\.?\d*)\*?/gi;
  let m;
  const matches = [];
  while ((m = montoRe.exec(text)) !== null) {
    matches.push({
      amount: parseFloat(m[1].replace(/,/g, '')),
      currency: detectCurrencyFromMatch(m[0]),
      index: m.index,
      end: m.index + m[0].length
    });
  }
  for (let i = 0; i < matches.length; i++) {
    const forwardEnd = (i + 1 < matches.length) ? matches[i + 1].index : text.length;
    const backwardStart = (i > 0) ? matches[i - 1].index : 0;
    const forwardBlock = text.substring(matches[i].end, forwardEnd);
    const backwardBlock = text.substring(backwardStart, matches[i].index);

    let merchant;
    const benefM = forwardBlock.match(/Beneficiario:\s*([^\n]+)/i);
    if (benefM && !looksGarbled(benefM[1].trim())) {
      merchant = benefM[1].trim().substring(0, 50);
    } else {
      // "Producto destino:" comes BEFORE "Monto:" for the same transaction
      // — take the LAST occurrence in the backward block (closest to this
      // transaction's own "Monto:"), not the first, so a bundle doesn't
      // pick up an earlier transaction's account instead of this one's.
      const destMatches = [...backwardBlock.matchAll(/Producto destino:\s*\*?[X\d]*?(\d{4})\D*?(?=\n|Descripci|Monto|$)/gi)];
      const destM = destMatches.length > 0 ? destMatches[destMatches.length - 1] : null;
      merchant = destM ? `BHD Transfer (to account ...${destM[1]})` : GARBLED_PLACEHOLDER;
    }
    const confM = forwardBlock.match(/N[úu]mero de confirmaci[óo]n:\s*([A-Za-z0-9\-]{4,40})/i); // v1.1.23
    results.push({
      merchant: merchant,
      amount: matches[i].amount,
      currency: matches[i].currency,
      context: text.substring(Math.max(0, matches[i].index - 100), Math.min(text.length, matches[i].end + 100)).replace(/\s+/g, ' ').trim(),
      ref: confM ? confM[1] : ''
    });
  }
  return results;
}

/**
 * POPULAR consumo ("Notificación de Consumo") — a compact table on one
 * visual row: Monto | Moneda | Fecha | Comercio | Estatus, e.g.
 *   US$14.27 [tab] Dólar estadounidense [tab] 22/05/2026 [tab] ELDORADO [tab] Aprobada
 * Lower confidence than the others — the real column separators (tabs vs.
 * spaces vs. newlines) may render slightly differently than in the one
 * sample seen; every parse is still logged with its context so this can be
 * tightened from a live run if needed.
 */
/**
 * POPULAR consumo ("Notificación de Consumo") — a compact table on one
 * visual row: Monto | Moneda | Fecha | Comercio | Estatus.
 * v1.1.9: BUG FIX — the currency prefix only accepted RD/DOP/USD/US$; a
 * real POPULAR sample in Colombian Pesos ("COP$33,000.00") never matched at
 * all, so the whole transaction silently disappeared (not just mis-tagged —
 * genuinely never extracted). This is what looked like "transactions within
 * a thread not being returned" — the COP-denominated messages in a thread
 * were failing outright while DOP/USD ones in the same thread succeeded.
 * Added EUR/COP to match the same 4-currency set used everywhere else.
 * v1.1.71: the merchant on the NEXT line. The real text part is cut at ~76 columns, so a row like
 * "RD$1,250.00 [tab] Peso dominicano [tab] 15/03/2026 [newline] PedidosYa*Comercio Sa [tab] Aprobada" never matched
 * (the merchant was searched on the date's line only): the email fell to the generic reader, whose merchant was the
 * text after "terminada en" ("1234. A continuación le informamos el detalle de"). Now the merchant is everything
 * between the date and a known status word, across lines and spaces (flattened text too); the one-line form is still
 * read when the status is a word not in that list.
 */
// (the email's HTML read as text — one cell per line, the status in bold, "*Aprobada*" — works the same way)
const POPULAR_ROW_BY_STATUS_RE = /(?:RD|DOP|USD|US\$|EUR|COP)\s*\$?\s*([\d,]+\.?\d*)[^\d]{0,40}?\d{2}\/\d{2}\/\d{4}\s+([^\s*][^\t]{1,80}?)\s+\*?(Aprobad[ao]|Rechazad[ao]|Declinad[ao]|Denegad[ao]|Reversad[ao]|Anulad[ao]|Pendiente)\b/gi;
// what the generic reader saved as merchant for those emails (📘 Start here asks to read them again)
const POPULAR_TEXT_AS_MERCHANT_RE = /^\d{4}\.?\s+A continuaci/i;
const POPULAR_ROW_ONE_LINE_RE = /(?:RD|DOP|USD|US\$|EUR|COP)\s*\$?\s*([\d,]+\.?\d*)[^\n]*?\d{2}\/\d{2}\/\d{4}[^\n]*?[\t ]([A-ZÁÉÍÓÚÑ][^\t\n]{2,40}?)\s*[\t\n]+\s*(\w+)/gi;
function extractPOPULARTransactions(text) {
  const matchAll = re => { const out = []; let m; re.lastIndex = 0; while ((m = re.exec(text)) !== null) out.push(m); return out; };
  let rows = matchAll(POPULAR_ROW_BY_STATUS_RE);
  if (!rows.length) rows = matchAll(POPULAR_ROW_ONE_LINE_RE);
  return rows.map(m => ({
    declined: /RECHAZ|DECLIN|DENEG/i.test(m[3]), // v1.1.19: flagged, not dropped (M1)
    merchant: m[2].replace(/\s+/g, ' ').trim().substring(0, 50), amount: parseFloat(m[1].replace(/,/g, '')),
    currency: detectCurrencyFromMatch(m[0]), context: m[0].replace(/\s+/g, ' ').trim() }));
}

/**
 * v1.0.9: generic fallback — finds EVERY currency amount in the body and
 * pairs each with its best-effort PRECEDING context for merchant extraction.
 * Used only for BDI (no real sample yet) and as a safety net when a
 * bank-specific extractor above finds nothing. Note this only looks
 * BACKWARD from each amount, which is wrong for BANESCO/BHD/POPULAR (where
 * merchant comes AFTER the amount) — that's exactly why those three now have
 * dedicated extractors instead of relying on this.
 */
function extractAllAmounts(text, bankPattern) {
  const amountRegex = /\b(?:RD|DOP|USD|US\$|EUR|COP)\s*\$?\s*([\d,]+\.?\d*)/gi;
  const rawMatches = [];
  let m;
  while ((m = amountRegex.exec(text)) !== null) {
    if (isBalanceAmount(text, m.index)) continue; // v1.1.19: "Dispones de RD$ …" is a balance, not a charge
    rawMatches.push({ amount: parseFloat(m[1].replace(/,/g, '')), start: m.index, end: amountRegex.lastIndex });
  }

  const items = [];
  for (let i = 0; i < rawMatches.length; i++) {
    const cur = rawMatches[i];
    const windowStart = i === 0 ? Math.max(0, cur.start - 150) : rawMatches[i - 1].end;
    const context = text.substring(windowStart, cur.end).replace(/\s+/g, ' ').trim();
    const merchant = extractMerchantFromContext(context, bankPattern);
    items.push({ amount: cur.amount, merchant: merchant, currency: detectCurrencyFromMatch(context), context: context });
  }
  return items;
}

/**
 * v1.0.9: merchant extraction scoped to a single transaction's context
 * window (see extractAllAmounts) instead of the whole email body — this
 * also fixes part of the merchant="<first name>" bug, since the customer's name
 * in the greeting is now outside most items' windows (still inside the
 * FIRST item's window if the amount appears early in the body; unconfirmed
 * until a real sample shows exactly where).
 */
function extractMerchantFromContext(context, bankPattern) {
  try {
    const match = context.match(bankPattern.merchantPattern);
    if (match) {
      return match[1].trim().substring(0, 50);
    }
    const words = context.match(/\b[A-Z]{3,}\b/g);
    if (words && words.length > 0) {
      return words[0];
    }
    return "Unknown Merchant";
  } catch (error) {
    Logger.log("Error extracting merchant: " + error);
    return "Unknown";
  }
}

/**
 * Format date consistently
 */
/**
 * v1.1.2: BUG FIX — used to return date.toLocaleDateString('es-DO'), a plain
 * TEXT string. Google Sheets sometimes auto-detects that as a date and
 * sometimes doesn't (depends on the exact string + sheet locale), which is
 * exactly the kind of inconsistency that breaks SUMIFS/QUERY date-range
 * formulas — the Dashboard sheet depends on Date being a real date value in
 * every row. Now returns an actual Date object.
 * v1.1.5: BUG FIX — that Date object was built at MIDNIGHT
 * (new Date(y,m,d)), which is timezone-fragile: the Apps Script PROJECT's
 * time zone (Project Settings) and the SPREADSHEET's own time zone (File >
 * Settings) are two separate settings, and if they don't match, midnight in
 * one can land on the PREVIOUS calendar day when displayed in the other —
 * exactly what caused the Dashboard's month headers to read Dec-25...Nov-26
 * instead of Jan-26...Dec-26 (every date effectively shifted back). Building
 * at NOON instead absorbs any reasonable timezone mismatch (safe up to a
 * 12-hour gap) without crossing a day boundary. The real, permanent fix is
 * aligning the two timezone settings so they match (Project Settings > Time
 * zone = the same zone as the spreadsheet, e.g. America/Santo_Domingo) —
 * this is just a defensive floor under that.
 * NOTE: rows saved before this fix may still have a text date or a
 * midnight-based date — isDuplicate() normalizes both sides through
 * Utilities.formatDate() specifically so old and new rows still compare
 * correctly for duplicate-checking, but a date-range SUMIFS on the
 * Dashboard may still misplace a pre-fix row by one day if the two
 * timezones actually disagree. Re-entering that row's Date cell (or running
 * "🔁 Recategorize Saved Transactions", which does not touch dates, so this
 * still requires manual correction) can fix a specific bad row if noticed.
 */
function formatDate(date) {
  if (typeof date === 'string') {
    date = new Date(date);
  }
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0);
}

/**
 * v1.1.19: true when the amount at `index` is an available balance or limit
 * ("Dispones de RD$ 25,410.08", "Balance disponible", "Límite …"), not a
 * charge. The generic fallback and the LAFISE transfer extractor used to
 * pick these up as transactions.
 */
function isBalanceAmount(text, index) {
  const before = String(text).substring(Math.max(0, index - 40), index).toUpperCase();
  return /(DISPON|SALDO|BALANCE|L[ÍI]MITE)[^\n]{0,25}$/.test(before);
}

/**
 * Mark processed threads as read and label them.
 * v1.1.19 (M4):
 *  - threads with a message that could NOT be parsed (failedThreadIds) are
 *    left UNREAD — marking them read used to hide exactly the emails that
 *    need a look;
 *  - the "Procesado" label is fetched once (it used to be looked up inside
 *    the loop) and created if missing (it was never created, so it was never
 *    applied);
 *  - batched: GmailApp.markThreadsRead() / label.addToThreads() take up to
 *    100 threads per call instead of 2 calls per thread.
 */
const PROCESSED_LABEL = "Procesado";

function markEmailsAsProcessed(threads, failedThreadIds, opts) {
  opts = opts || {};
  const failed = failedThreadIds || new Set();
  let done = threads.filter(t => !failed.has(t.getId()));
  // v1.1.44: every thread in the range used to be marked again — read and labelled — even those marked by earlier
  // runs; over a year-long range that was minutes of Gmail calls (reported: a run killed right after "Parsed 1
  // transactions"). Gmail lists the ones still unread or without the label; only those are marked.
  let alreadyMarked = 0;
  const queries = opts.queries || (opts.query ? [opts.query] : []);   // v1.1.173: several (one per broker, per fund)
  if (queries.length && done.length) {
    try {
      const pending = new Set();
      queries.forEach(q => gmailSearchAll(q + ' {is:unread -label:' + PROCESSED_LABEL + '}', MAX_THREADS_PER_RUN)
        .threads.forEach(t => pending.add(t.getId())));
      const before = done.length;
      done = done.filter(t => pending.has(t.getId()));
      alreadyMarked = before - done.length;
    } catch (error) {
      Logger.log("Could not list the threads still to mark (marking them all): " + error);
    }
  }
  const clock = opts.clock || (() => Date.now());
  let label = null;
  try {
    label = GmailApp.getUserLabelByName(PROCESSED_LABEL) || GmailApp.createLabel(PROCESSED_LABEL);
  } catch (error) {
    Logger.log("Could not get/create the \"" + PROCESSED_LABEL + "\" label: " + error);
  }
  let marked = 0;
  for (let i = 0; i < done.length; i += 100) {
    if (opts.deadline && clock() > opts.deadline) {   // v1.1.44: the rest stays for the next run
      Logger.log("⏸ Stopped marking at the time budget: " + (done.length - i) + " thread(s) left to mark");
      break;
    }
    const chunk = done.slice(i, i + 100);
    marked += chunk.length;
    try {
      GmailApp.markThreadsRead(chunk);
      if (label) label.addToThreads(chunk);
    } catch (error) {
      Logger.log("Error marking emails: " + error);
    }
  }
  const keptUnread = threads.filter(t => failed.has(t.getId())).length;
  Logger.log("Marked " + marked + " thread(s) as processed (" + alreadyMarked + " already were); left " + keptUnread +
             " unread because something in them failed to parse.");
  return { marked: marked, alreadyMarked: alreadyMarked, keptUnread: keptUnread };
}

/**
 * Search bank emails in an INCLUSIVE date range ('yyyy-MM-dd' or 'yyyy/MM/dd').
 * v1.1.19 (C1, M5): exact epoch bounds from buildRangeBounds() (the end date
 * is now actually included) and paginated via gmailSearchAll(). Returns
 * { threads, range, capped } — `range` is passed on so messages outside it
 * can be skipped (see extractTransactionsFromThreads()). Search errors are no
 * longer swallowed into an empty result — they propagate to the entry point,
 * which shows them.
 * getUnreadTransactionCount() was removed (M13 — never called).
 */
function searchTransactionEmailsByDateRange(startDate, endDate, banksToTrack) {
  const range = buildRangeBounds(startDate, endDate);
  const selectedBanks = Object.keys(banksToTrack || {}).filter(b => banksToTrack[b] && BANK_PATTERNS[b]);
  const fromClauses = selectedBanks.map(b => BANK_PATTERNS[b].searchQuery).filter(Boolean);
  if (fromClauses.length === 0) {
    Logger.log("No bank in banksToTrack has a confirmed searchQuery — nothing to search.");
    return { threads: [], range: range, capped: false };
  }
  const query = `(${fromClauses.join(" OR ")}) after:${toEpochSeconds(range.start)} before:${toEpochSeconds(range.endExclusive)}`;
  Logger.log("Search query: " + query + "  [" + startDate + " … " + endDate + ", both days included]");
  const result = gmailSearchAll(query, MAX_THREADS_PER_RUN);
  Logger.log("Found " + result.threads.length + " thread(s)" +
             (result.capped ? " — hit the " + MAX_THREADS_PER_RUN + "-thread cap, split the range" : ""));
  return { threads: result.threads, range: range, capped: result.capped, query: query,   // v1.1.44: query, to mark only what's pending
           untracked: findUntrackedBanks(selectedBanks, range) };                        // v1.1.61
}

/**
 * v1.1.61: banks NOT ticked in the Setup Wizard that do have emails in this range (one quick search each, one result
 * at most). Reported: Scotiabank purchases never showed up while the same email was read correctly in memory. A bank
 * added in a new version starts unticked in a setup saved before (v1.1.60), so its emails are never searched; the run
 * summary now says so instead of staying silent. Never stops the run.
 */
function findUntrackedBanks(selectedBanks, range) {
  const out = [];
  BANK_ORDER.filter(b => selectedBanks.indexOf(b) === -1 && BANK_PATTERNS[b] && BANK_PATTERNS[b].searchQuery).forEach(b => {
    try {
      const q = '(' + BANK_PATTERNS[b].searchQuery + ') after:' + toEpochSeconds(range.start) + ' before:' + toEpochSeconds(range.endExclusive);
      if (GmailApp.search(q, 0, 1).length) out.push(b);
    } catch (error) {
      Logger.log('Could not check ' + b + ' (not ticked): ' + error);
    }
  });
  if (out.length) Logger.log('⚠️ Emails found from banks not ticked in the Setup Wizard: ' + out.join(', '));
  return out;
}

/* ======================================================================
 * INCOMING TRANSFERS — v1.1.51
 * Money received: saved as NEGATIVE rows of Type "Incoming". With a category (a Custom Rule on the sender's name, or
 * typed in Incoming Transfers) it reduces what you spent in that category — a roommate's share of the rent lowers
 * Rent. Money from your own account is Exclude. Nothing else is decided for you.
 * ====================================================================== */
const OWN_ACCOUNT_SUFFIX = ' (own account)';

/** Two person names are the same holder when their first two names match (accents, case and signs aside — a
 *  statement writes "Ñ" as a space and cuts long names). Pure. */
function normalizedWords(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean);
}

function sameHolder(a, b) {
  const x = normalizedWords(a), y = normalizedWords(b);
  return x.length >= 2 && y.length >= 2 && x[0] === y[0] && x[1] === y[1];
}

/**
 * LAFISE "TRANSFERENCIA ENTRANTE APLICADA EXITOSAMENTE." (Pagos al Instante). Real sample (values changed):
 *   Nombre del cliente: / <HOLDER> / Número de cuenta: / … / Ordenante: / <SENDER> <cédula> / Monto total: / DOP 4500.00
 */
function extractLAFISEIncomingTransactions(text) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const m = flat.match(/Monto total:\s*(DOP|USD|RD\$|US\$)?\s*([\d,]+\.\d{2})/i);
  if (!m) return [];
  const sender = ((flat.match(/Ordenante:\s*(.+?)\s*(?:\d{6,}\s*)?Monto total:/i) || [])[1] || '').replace(/\s+\d+$/, '').trim();
  const holder = ((flat.match(/Nombre del cliente:\s*(.+?)\s*N[úu]mero de cuenta:/i) || [])[1] || '').trim();
  const currency = /USD|US\$/i.test(m[1] || '') ? 'USD' : 'DOP';
  return [{ amount: Number(m[2].replace(/,/g, '')), currency: currency, merchant: sender || 'Incoming transfer',
    own: !!(sender && holder && sameHolder(sender, holder)), context: 'incoming transfer' }];
}

/**
 * v1.1.86: LAFISE app deposit ("<Nombre>, ¡Nuevo depósito! 💰", digital@notificaciones.lafise.com), HTML only like
 * "¡Transferencia exitosa!". Real sample (values changed):
 *   Acabas de recibir / DOP 1,000.00 / a tu cuenta LAFISE <n>. El envío fue de parte de <Sender> y el motivo fue
 *   '<motivo>'. … De paso te dejamos tu número de referencia: <n>
 * Before this it fell to the generic reader and was saved as a purchase with the merchant "tu cuenta 😃 Hola …".
 * The sender is only a first name, so it is never taken as your own account (a Custom Rule does that).
 */
function extractLAFISEDepositTransactions(text) {
  const flat = flatText(text);
  const m = flat.match(/Acabas de recibir\s*(DOP|USD|RD\$|US\$)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:a tu cuenta|$|\.)/i);
  if (!m) return [];
  const sender = ((flat.match(/El env[ií]o fue de parte de\s+(.+?)\s+y el motivo fue\b/i) || [])[1] || '').trim();
  const motive = ((flat.match(/y el motivo fue\s+['‘’"“”]?(.*?)['‘’"“”]?\.?\s*(?:Ver m[aá]s|De paso|Si no reconoces|$)/i) || [])[1] || '').trim();
  const ref = (flat.match(/n[úu]mero de referencia:?\s*(\d{4,})/i) || [])[1] || '';
  const merchant = ((sender || 'LAFISE deposit') + (motive ? ' (' + motive + ')' : '')).substring(0, 80);
  return [{ amount: Number(m[2].replace(/,/g, '')), currency: /USD|US\$/i.test(m[1]) ? 'USD' : 'DOP', merchant: merchant,
    own: false, ref: ref ? 'IN:' + ref : '', context: 'deposit received' }];
}

/** LAFISE money received: Pagos al Instante (PagosAlInstanteMT103@), or the app's "¡Nuevo depósito!" (v1.1.86). */
function extractLAFISEAnyIncoming(text) {
  const instant = extractLAFISEIncomingTransactions(text);
  return instant.length ? instant : extractLAFISEDepositTransactions(text);
}

/** A statement PDF (an attachment's blob) as text — read by the tracker itself (09_pdfText.gs), no Drive API.
 *  Apps Script gives the bytes signed (-128…127). */
function statementPdfText(blob) {
  const raw = blob.getBytes(), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw[i] & 255;
  return pdfToText(bytes, pdfPassword());   // v1.1.97: used only when the PDF asks for one
}

/**
 * Banesco savings statement (text of its PDF) → { holder, currency, rows, incoming, problems }. Each row is
 * "dd/mm/yyyy <description> <amount> <balance>"; whether it's a debit or a credit is read from the balance (the column
 * isn't in the text). Everything must add up to the statement's own totals, or nothing is taken from it. Pure.
 */
function parseBanescoSavingsStatement(text) {
  const raw = String(text || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
  // v1.1.68: the September 2026 layout writes every amount with its currency ("RD$100.00 RD$253,675.36") and has a
  // "RD$… a RD$…" rate table, so the currency comes from "Moneda: DOP|USD" first and the signs go before reading.
  const moneda = raw.match(/Moneda:\s*(DOP|USD)\b/i);
  const currency = moneda ? moneda[1].toUpperCase() : (/US\$|D[óo]lares/i.test(raw) && !/RD\$/.test(raw) ? 'USD' : 'DOP');
  const flat = raw.replace(/(?:RD|US)\$\s?(?=-?\d)/g, '');
  const num = s => Number(String(s).replace(/,/g, ''));
  const total = re => { const m = flat.match(re); return m ? num(m[1]) : null; };
  const out = { holder: '', currency: currency, rows: [], incoming: [], outgoing: [], problems: [] };
  const opening = total(/Balance mes anterior:?\s*(-?[\d,]+\.\d{2})/i), closing = total(/Balance al corte:?\s*(-?[\d,]+\.\d{2})/i);
  const credits = total(/Cr[ée]ditos del mes:?\s*([\d,]+\.\d{2})/i), debits = total(/D[ée]bitos del mes:?\s*([\d,]+\.\d{2})/i);
  const holder = flat.match(/(?:Enero|Febrero|Marzo|Abril|Mayo|Junio|Julio|Agosto|Septiembre|Octubre|Noviembre|Diciembre)\s+\d{4}\s+([A-ZÁÉÍÓÚÑÜ][A-ZÁÉÍÓÚÑÜ .]{4,}?)\s+Cuenta/i)
    || flat.match(/Detalle de tus transacciones\s+([A-ZÁÉÍÓÚÑÜ][A-ZÁÉÍÓÚÑÜ .]{4,}?)\s+(?:Transacciones en|Moneda:)/i)
    || flat.match(/N° de cuenta:\s*\d+\s+([A-ZÁÉÍÓÚÑÜ][A-ZÁÉÍÓÚÑÜ .]{4,}?)\s+Estado:/i);
  out.holder = holder ? holder[1].trim() : '';
  if (opening === null || closing === null || credits === null || debits === null) {
    out.problems.push('the statement\'s totals (balances, credits, debits) were not found');
    return out;
  }
  const rowRe = /(\d{2})\/(\d{2})\/(\d{4}) (.+?) (-?[\d,]+\.\d{2}) (-?[\d,]+\.\d{2})(?= \d{2}\/\d{2}\/\d{4}| |$)/g;
  let prev = opening, sumC = 0, sumD = 0, m;
  while ((m = rowRe.exec(flat)) !== null) {
    const amount = num(m[5]), balance = num(m[6]), delta = +(balance - prev).toFixed(2);
    let direction = null;
    if (Math.abs(delta - amount) < 0.01) direction = 'credit';
    else if (Math.abs(delta + amount) < 0.01) direction = 'debit';
    if (!direction) { out.problems.push('row ' + m[1] + '/' + m[2] + ' "' + m[4] + '" does not follow the balance'); prev = balance; continue; }
    if (direction === 'credit') sumC += amount; else sumD += amount;
    out.rows.push({ day: m[3] + '-' + m[2] + '-' + m[1], description: m[4].trim(), amount: amount, balance: balance, direction: direction });
    prev = balance;
  }
  if (!out.rows.length) out.problems.push('no transactions found');
  if (Math.abs(sumC - credits) > 0.01) out.problems.push('credits add up to ' + sumC.toFixed(2) + ', the statement says ' + credits.toFixed(2));
  if (Math.abs(sumD - debits) > 0.01) out.problems.push('debits add up to ' + sumD.toFixed(2) + ', the statement says ' + debits.toFixed(2));
  if (out.rows.length && Math.abs(prev - closing) > 0.01) out.problems.push('the last balance is ' + prev.toFixed(2) + ', the statement says ' + closing.toFixed(2));
  if (out.problems.length) return out;
  // v1.1.55: EVERY credit is money received — descriptions vary ("Ach Ibanking", "Lbtr <name>", deposits, interest…);
  // what each one pays back is the user's call (a Custom Rule on its description, or typed in Incoming Transfers).
  // Yours when it's an LBTR from the holder or its description names the holder.
  const holderKey = out.holder ? normalizedWords(out.holder).slice(0, 2).join(' ') : '';
  out.rows.filter(r => r.direction === 'credit').forEach(r => {
    const lbtr = /^LBTR\b/i.test(r.description), ach = /^ACH\b/i.test(r.description);
    const name = lbtr ? r.description.replace(/^LBTR\s+/i, '').trim() : '';
    const own = !!out.holder && ((lbtr && sameHolder(name, out.holder)) || (holderKey.length > 3 && (' ' + normalizedWords(r.description).join(' ') + ' ').indexOf(' ' + holderKey + ' ') !== -1));
    out.incoming.push({ day: r.day, amount: r.amount, balance: r.balance, currency: out.currency, description: r.description,
      merchant: name || (ach ? 'ACH transfer (sender not in the statement)' : r.description), own: own });
  });
  out.outgoing = banescoStatementDebits(out, flat);
  return out;
}

/**
 * v1.1.80: the statement's DEBITS (reported: in October 2026 Banesco emailed 3 of ~15 transfers sent, and only credits
 * were read). Each is a Transfer — to the holder, Exclude; "Pago Tdc <card>" a Card Payment, the card shown by its last 4
 * only; interest withheld, Bank fees & taxes (TRANSFER_FEE_RE, which Recategorize reads too). The 0.15% tax (Ley 288-04: one row of cents after each
 * transfer) is ONE row per statement, at the cut date. A debit already notified — by email, or typed in Bank Transfers —
 * is recognized when saved (findStatementPair, 04_sheetsWriter.gs).
 */
const BANESCO_TAX_RE = /\bLey\s*288-?04\b/i;
const BANESCO_CARD_PAYMENT_RE = /^Pago\s+(?:TDC|TC|Tarjeta)\b/i;
const STATEMENT_MONTHS = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DIC: 12 };
function banescoStatementDebits(parsed, flat) {
  const debits = parsed.rows.filter(r => r.direction === 'debit');
  const holderKey = parsed.holder ? normalizedWords(parsed.holder).slice(0, 2).join(' ') : '';
  const out = [];
  let tax = 0;
  debits.forEach(r => {
    const d = r.description;
    if (BANESCO_TAX_RE.test(d)) { tax += r.amount; return; }
    const base = { day: r.day, amount: r.amount, balance: r.balance, currency: parsed.currency, description: d, own: false };
    if (BANESCO_CARD_PAYMENT_RE.test(d)) {
      const last4 = (d.replace(/\D/g, '').match(/(\d{4})$/) || [])[1];
      const masked = 'Pago TDC' + (last4 ? ' ****' + last4 : '');
      out.push(Object.assign(base, { type: 'Card Payment', merchant: masked, description: masked, category: EXCLUDE_CATEGORY }));
      return;
    }
    if (TRANSFER_FEE_RE.test(d)) { out.push(Object.assign(base, { type: 'Transfer', merchant: d, category: autoTransferCategory(d, []) })); return; }
    const lbtr = /^LBTR\b/i.test(d);
    const name = lbtr ? d.replace(/^LBTR\s+/i, '').trim() : '';
    const own = !!parsed.holder && ((lbtr && sameHolder(name, parsed.holder)) ||
      (holderKey.length > 3 && (' ' + normalizedWords(d).join(' ') + ' ').indexOf(' ' + holderKey + ' ') !== -1));
    out.push(Object.assign(base, { type: 'Transfer', merchant: name || d, category: own ? EXCLUDE_CATEGORY : '', own: own }));
  });
  if (tax > 0) {
    // "Fecha de Corte: 30/SEP/2026" in the real September 2026 statement; "Fecha al corte:" in the August layout
    const cut = flat.match(/Fecha (?:al|de) corte:?\s*(\d{1,2})\/([A-Za-z]{3,4}|\d{1,2})\/(\d{4})/i);
    const month = cut ? (STATEMENT_MONTHS[cut[2].toUpperCase()] || Number(cut[2]) || 0) : 0;
    const day = month ? cut[3] + '-' + String(month).padStart(2, '0') + '-' + cut[1].padStart(2, '0') : parsed.rows[parsed.rows.length - 1].day;
    out.push({ day: day, amount: Math.round(tax * 100) / 100, balance: 0, currency: parsed.currency, description: 'Imp. Art. 12 Ley 288-04',
      type: 'Transfer', merchant: 'Impuesto 0.15% (Ley 288-04)', category: autoTransferCategory('Ley 288-04', []), own: false, tax: true });
  }
  return out;
}

/**
 * v1.1.72: QIK credit card statement (text of its PDF) → { cut, rows, entries, problems }. Each row is
 * "dd/mm/yyyy dd/mm/yyyy <description> [-] RD$ <amount>" (purchase date, posting date; a "-" before the amount is a
 * credit), and a description can go on to the next line ("Recompensas Qik Rebate Modom"). The rows must follow the
 * balance (previous − credits + purchases = balance at the cut) and the statement's own totals, or nothing is taken.
 * Entries: every purchase (Transaction), the card payment (Card Payment), the cashback credited (Cashback) and any
 * other credit — a merchant's refund — as a negative Transaction in its merchant's category. A purchase already saved
 * from its alert is recognized when saved (findCardPair, 04_sheetsWriter.gs). Pure.
 */
const QIK_STMT_ROW_RE = /^(\d{2})\/(\d{2})\/(\d{4}) \d{2}\/\d{2}\/\d{4} (.+?) (-\s*)?(RD|US)\$\s?([\d,]+\.\d{2})$/;
const QIK_STMT_NOT_DESCRIPTION_RE = /^(?:Fecha Entrada|www\.|Qik Banco|Av\.|Informaci[óo]n Adicional|Balance|Monto|Tu tasa)|\$|\d{2}\/\d{2}\/\d{4}|:/i;
const SPANISH_MONTHS = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12 };

/** "Tienda Ejemplo Santo Domingododom" → "Tienda Ejemplo Santo Domingo": the card network glues the region and
 *  the country code ("do" + "dom", "sd" + "dom", "pa" + "pan") to the city; a last word that is only those goes. */
// v1.1.79: either case (LAFISE writes "SANTO DOMINGODODOM", "SEATTLE WAUSA"); Sweden and Lithuania added
const CARD_REGION_COUNTRY_RE = /^(.*?)[A-Za-z]{2}(?:dom|usa|pan|col|esp|mex|pri|can|gbr|irl|nld|fra|deu|ita|prt|che|chl|per|bra|arg|cri|gtm|ecu|swe|ltu)$/i;
function cleanCardStatementMerchant(description) {
  const words = String(description || '').replace(/(?:\s+-)+$/, '').trim().split(/\s+/);
  const m = words.length > 1 ? words[words.length - 1].match(CARD_REGION_COUNTRY_RE) : null;
  if (m && m[1]) words[words.length - 1] = m[1]; else if (m) words.pop();
  return words.join(' ');
}

function parseQIKCardStatement(text) {
  const lines = String(text || '').replace(/ /g, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const flat = lines.join(' ');
  const out = { holder: '', currency: 'DOP', cut: '', rows: [], incoming: [], entries: [], problems: [] };
  const amounts = s => (String(s || '').match(/(-\s*)?(?:RD\$\s?)?[\d,]+\.\d{2}/g) || [])
    .map(a => (/^-/.test(a) ? -1 : 1) * Number(a.replace(/[^\d.]/g, '')));
  const between = (from, to) => { const m = flat.match(new RegExp(from + '(.*?)' + to, 'i')); return m ? amounts(m[1]) : []; };
  const cut = flat.match(/Fecha de corte:\s*(\d{1,2}) ([a-z]{3})[a-z]* (\d{4})/i);
  if (cut && SPANISH_MONTHS[cut[2].toLowerCase()]) {
    out.cut = cut[3] + '-' + String(SPANISH_MONTHS[cut[2].toLowerCase()]).padStart(2, '0') + '-' + cut[1].padStart(2, '0');
  }
  const balances = between('Balance al corte anterior', 'Resumen de lo que pas');   // at the cut, minimum, previous
  const summary = between('Cashback ganado', '(?:El valor del cashback|Fecha Entrada)');   // purchases, payments, cashback
  if (!out.cut || balances.length < 3 || summary.length < 2) {
    out.problems.push('the statement\'s cut date or totals (balances, purchases, payments) were not found');
    return out;
  }
  const closing = balances[0], previous = balances[2], purchases = summary[0], payments = summary[1];
  lines.forEach(line => {
    const m = line.match(QIK_STMT_ROW_RE);
    if (m) {
      out.rows.push({ day: m[3] + '-' + m[2] + '-' + m[1], description: m[4].replace(/(?:\s+-)+$/, '').trim(),
        amount: Number(m[7].replace(/,/g, '')), currency: m[6].toUpperCase() === 'US' ? 'USD' : 'DOP', direction: m[5] ? 'credit' : 'debit' });
      return;
    }
    const last = out.rows[out.rows.length - 1];   // a description that goes on to the next line
    if (last && !last.closed && line && !QIK_STMT_NOT_DESCRIPTION_RE.test(line)) last.description += ' ' + line;
    if (last) last.closed = true;
  });
  out.rows.forEach(r => {
    delete r.closed;
    r.kind = r.direction === 'debit' ? 'purchase' : /^Pago\b/i.test(r.description) ? 'payment' :
      /\bRebate\b|^Payment Return\/prepaid/i.test(r.description) ? 'cashback' : 'refund';
  });
  const sum = kinds => +out.rows.filter(r => kinds.indexOf(r.kind) !== -1).reduce((s, r) => s + r.amount, 0).toFixed(2);
  const debits = sum(['purchase']), refunds = sum(['refund']), paid = sum(['payment', 'cashback']);
  const near = (a, b) => Math.abs(a - b) < 0.01;
  if (!out.rows.length) out.problems.push('no transactions found');
  if (out.rows.some(r => r.currency !== 'DOP')) out.problems.push('a row in another currency (only RD$ statements are known)');
  if (!near(previous - paid - refunds + debits, closing)) {
    out.problems.push('the rows go from ' + previous.toFixed(2) + ' to ' + (previous - paid - refunds + debits).toFixed(2) + ', the statement says ' + closing.toFixed(2));
  }
  // a refund is not known to be in "purchases" (net) or in "payments": either way adds up
  if (!(near(debits, purchases) && near(paid + refunds, payments)) && !(near(debits - refunds, purchases) && near(paid, payments))) {
    out.problems.push('purchases add up to ' + debits.toFixed(2) + ' and payments to ' + (paid + refunds).toFixed(2) +
      ', the statement says ' + purchases.toFixed(2) + ' and ' + payments.toFixed(2));
  }
  if (out.problems.length) return out;
  out.entries = cardStatementEntries(out.cut, out.rows, 'QIK cashback (statement)');
  return out;
}

/** A card statement's rows (each with its kind: purchase, payment, cashback, refund) → the entries saved: every
 *  purchase (Transaction), the card payment (Card Payment), the cashback (Cashback) and a refund as a negative
 *  Transaction. The reference: the cut, the day, the kind (and the currency when it's not pesos, v1.1.79), the amount. */
function cardStatementEntries(cut, rows, cashbackName, keepNames) {
  const seen = {};
  return rows.map(r => {
    const type = r.kind === 'payment' ? 'Card Payment' : r.kind === 'cashback' ? 'Cashback' : 'Transaction';
    // v1.1.85: keepNames — a statement without the region and country after the merchant (BANESCO): nothing to cut
    const merchant = r.kind === 'payment' || r.kind === 'fee' ? r.description : r.kind === 'cashback' ? cashbackName :
      keepNames ? r.description : cleanCardStatementMerchant(r.description);
    const sign = r.kind === 'refund' ? -1 : 1;
    const key = r.day + ':' + { purchase: 'P', payment: 'Y', cashback: 'C', refund: 'R', fee: 'F' }[r.kind] + (r.currency === 'DOP' ? '' : r.currency) +
      ':' + Math.round(r.amount * 100);
    seen[key] = (seen[key] || 0) + 1;   // two equal rows on one day (two metro rides) are two rows
    const entry = { day: r.day, amount: sign * r.amount, currency: r.currency, merchant: merchant || r.description, type: type,
      refund: r.kind === 'refund', ref: cut.replace(/-/g, '') + ':' + key + ':' + seen[key] };
    if (r.kind === 'fee') entry.category = 'Bank fees & taxes';   // v1.1.120: the card's interest and charges
    return entry;
  });
}

/**
 * v1.1.79: LAFISE credit card statement (text of its PDF) → { cut, rows, entries, problems }, the same entries as QIK's.
 * Two sections, "Transacciones de Dólares US$" and "Transacciones en Pesos RD$" (a page goes on with the section of the
 * page before), each row "dd/mm/yyyy d/m/yyyy <concepto> <débito> <crédito>" and each section closed by its
 * "Total transacciones en … <débitos> <créditos>". Each currency's rows must add up to that line and to the summary at
 * the top of every page ("RD$ <disponible> <balance anterior> <pagos/créditos> <compras/débito> <balance al corte>"),
 * or nothing is taken. The balance chain is not checked: in the real sample the pesos one doesn't close (balance
 * anterior 0.00) while the rows match both totals. Credits: "ABONO A SU CUENTA" is the card payment; "Reembolso en
 * efectivo - DESCUENTO CASHBACK …" and "Fondos Administrativos de Crédito" (a cashback the bank grants by hand) are
 * cashback; any other ("Purchase Returns - …") is a refund. Pure.
 */
const LAFISE_STMT_ROW_RE = /^(\d{2})\/(\d{2})\/(\d{4}) \d{1,2}\/\d{1,2}\/\d{4} (.+?) ([\d,]+\.\d{2}) ([\d,]+\.\d{2})$/;
const LAFISE_STMT_SUMMARY_RE = /^(RD|US)\$ [\d,]+\.\d{2} [\d,]+\.\d{2} ([\d,]+\.\d{2}) ([\d,]+\.\d{2}) [\d,]+\.\d{2}$/;
const LAFISE_STMT_TOTAL_RE = /^\W*Total transacciones (?:de|en) (D\S*lares|Pesos)\b\D*([\d,]+\.\d{2}) ([\d,]+\.\d{2})$/i;
function parseLAFISECardStatement(text) {
  const lines = String(text || '').replace(/ /g, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const out = { holder: '', currency: 'DOP', cut: '', rows: [], incoming: [], entries: [], problems: [] };
  const num = s => Number(String(s).replace(/,/g, ''));
  const cut = lines.join(' ').match(/Fecha de corte:\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  if (cut) out.cut = cut[3] + '-' + cut[2] + '-' + cut[1];
  const summary = {}, totals = {};
  let currency = null;
  lines.forEach(line => {
    let m = line.match(LAFISE_STMT_SUMMARY_RE);
    if (m) {   // repeated on every page: the first one counts
      const cur = m[1].toUpperCase() === 'US' ? 'USD' : 'DOP';
      if (!summary[cur]) summary[cur] = { credits: num(m[2]), debits: num(m[3]) };
      return;
    }
    if (/^Transacciones (?:de|en) D\S*lares\b/i.test(line)) { currency = 'USD'; return; }
    if (/^Transacciones (?:de|en) Pesos\b/i.test(line)) { currency = 'DOP'; return; }
    m = line.match(LAFISE_STMT_TOTAL_RE);
    if (m) { totals[/^P/i.test(m[1]) ? 'DOP' : 'USD'] = { debits: num(m[2]), credits: num(m[3]) }; return; }
    m = line.match(LAFISE_STMT_ROW_RE);
    if (!m) return;
    const debit = num(m[5]), credit = num(m[6]), description = m[4].trim();
    if (!currency || (debit > 0) === (credit > 0)) {
      out.problems.push('row ' + m[1] + '/' + m[2] + ' "' + description + '" ' + (currency ? 'is not one debit or one credit' : 'comes before any currency section'));
      return;
    }
    out.rows.push({ day: m[3] + '-' + m[2] + '-' + m[1], description: description, amount: debit || credit, currency: currency,
      direction: debit ? 'debit' : 'credit',
      kind: debit ? 'purchase' : /^ABONO A SU CUENTA\b|^PAGO\b/i.test(description) ? 'payment' :
        /^Reembolso en efectivo\b|^Fondos Administrativos\b/i.test(description) ? 'cashback' : 'refund' });
  });
  if (!out.cut) out.problems.push('the statement\'s cut date was not found');
  if (!out.rows.length) out.problems.push('no transactions found');
  const near = (a, b) => Math.abs(a - b) < 0.01;
  ['DOP', 'USD'].forEach(cur => {
    const rows = out.rows.filter(r => r.currency === cur);
    if (!rows.length && !totals[cur]) return;   // no movements in that currency: no section
    const debits = +rows.filter(r => r.direction === 'debit').reduce((s, r) => s + r.amount, 0).toFixed(2);
    const credits = +rows.filter(r => r.direction === 'credit').reduce((s, r) => s + r.amount, 0).toFixed(2);
    [['the section total', totals[cur]], ['the summary', summary[cur]]].forEach(([what, t]) => {
      if (!t) out.problems.push(cur + ': ' + what + ' was not found');
      else if (!near(debits, t.debits) || !near(credits, t.credits)) {
        out.problems.push(cur + ' rows add up to ' + debits.toFixed(2) + ' in debits and ' + credits.toFixed(2) + ' in credits, ' +
          what + ' says ' + t.debits.toFixed(2) + ' and ' + t.credits.toFixed(2));
      }
    });
  });
  if (out.problems.length) return out;
  out.entries = cardStatementEntries(out.cut, out.rows, 'LAFISE cashback (statement)');
  return out;
}

/**
 * v1.1.85: BANESCO credit card statement ("Tus Finanzas — Estado de Tarjeta de Crédito", text of its PDF) →
 * { cut, rows, entries, problems }, the same entries as QIK's and LAFISE's. Each row is
 * "dd/mm/yyyy dd/mm/yyyy <referencia> <descripción> RD$<monto>", a credit in parentheses ("RD$(1,234.56)"); a description
 * can go on to the next line ("Cashback Supermercado Y" / "Licor"). The section ends with "Total transacciones en RD$ …
 * RD$<débitos> RD$<créditos>". The rows must add up to that line, to the summary ("Consumos/Débitos", "Pagos/Créditos")
 * and to the balance chain (anterior + débitos − créditos = al corte), or nothing is taken. Credits: "Abono A Su Cuenta"
 * (or "Pago …") is the card payment, "Cashback …" the cashback, any other a refund. A row in dollars sends the statement
 * to Unrecognized. v1.1.120: interest and charges are debit rows ("Interes Mes Corriente", "Cargo De Seguro …"), saved in
 * Bank fees & taxes; they must match the summary's "Intereses del corte" and reach its "Comisiones". Pure.
 */
const BANESCO_CARD_ROW_RE = /^(\d{2})\/(\d{2})\/(\d{4}) \d{2}\/\d{2}\/\d{4} (?:\d{3,} )?(.+?) (RD|US)\$\s?(\()?([\d,]+\.\d{2})\)?$/;
// v1.1.110: the layout before October 2026 (January–September seen): the description on the line BEFORE its row, the
// amount without "RD$" ("29/08/2026 31/08/2026 109401 2,085.00", a credit "(14,462.80)"), and the total line's amounts
// without "RD$" either
const BANESCO_CARD_OLD_ROW_RE = /^(\d{2})\/(\d{2})\/(\d{4}) \d{2}\/\d{2}\/\d{4} \d{3,} (\()?([\d,]+\.\d{2})\)?$/;
// v1.1.120: interest ("Interes Mes Corriente", "Interes Mes Anterior") and charges ("Cargo Por Emision Tc Principal",
// "Cargo De Seguro De Robo Y Fraude") are rows of the list → Bank fees & taxes
const BANESCO_CARD_INTEREST_RE = /^Inter[eé]s(es)?\b/i;
const BANESCO_CARD_CHARGE_RE = /^(Cargos?|Comisi[oó]n(es)?)\b/i;
const BANESCO_CARD_TOTAL_RE =/^Total transacciones en\b.*?(?:(?:RD|US)\$\s?)?\(?([\d,]+\.\d{2})\)?\s+(?:(?:RD|US)\$\s?)?\(?([\d,]+\.\d{2})\)?$/i;
// a line that goes on with the description before it: a few words, no amount, not a heading or footer
const BANESCO_CARD_CONTINUATION_RE = /^(?!Total\b|Banesco\b|www\.|Fecha\b|Moneda\b|Detalle\b|Tus\b|Estado\b|P[áa]gina\b)[^\d$*:]{1,30}$/i;
function parseBanescoCardStatement(text) {
  const lines = String(text || '').replace(/ /g, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const flat = lines.join(' ');
  const out = { holder: '', currency: 'DOP', cut: '', rows: [], incoming: [], entries: [], problems: [] };
  const num = s => Number(String(s).replace(/,/g, ''));
  const field = label => { const m = flat.match(new RegExp(label + ':\\s*(?:RD\\$\\s?)?(-?[\\d,]+\\.\\d{2})', 'i')); return m ? num(m[1]) : null; };
  // v1.1.110: in the older layout the date comes a line later, after the holder's address
  // — but never past "Paga antes del:" (that date is the payment's)
  const cut = flat.match(/Fecha de Corte:(?:(?!Paga antes del).)*?(\d{1,2})\/([a-z]{3})[a-z]*\/(\d{4})/i);
  if (cut && SPANISH_MONTHS[cut[2].toLowerCase()]) {
    out.cut = cut[3] + '-' + String(SPANISH_MONTHS[cut[2].toLowerCase()]).padStart(2, '0') + '-' + cut[1].padStart(2, '0');
  }
  let total = null, last = null;
  lines.forEach((line, i) => {
    let m = line.match(BANESCO_CARD_TOTAL_RE);
    if (m) { total = { debits: num(m[1]), credits: num(m[2]) }; last = null; return; }
    m = line.match(BANESCO_CARD_OLD_ROW_RE);
    if (m) {   // v1.1.110: the older layout — its description is the line before
      out.rows.push({ day: m[3] + '-' + m[2] + '-' + m[1], description: (lines[i - 1] || '').trim(), amount: num(m[5]), currency: 'DOP',
        direction: m[4] ? 'credit' : 'debit' });
      return;
    }
    m = line.match(BANESCO_CARD_ROW_RE);
    if (m) {
      const credit = !!m[6], description = m[4].trim();
      last = { day: m[3] + '-' + m[2] + '-' + m[1], description: description, amount: num(m[7]), currency: m[5].toUpperCase() === 'US' ? 'USD' : 'DOP',
        direction: credit ? 'credit' : 'debit' };
      out.rows.push(last);
      return;
    }
    if (last && line && BANESCO_CARD_CONTINUATION_RE.test(line)) last.description += ' ' + line;
    last = null;   // only the line right after a row goes on with it
  });
  out.rows.forEach(r => {
    r.kind = r.direction === 'debit' ? (BANESCO_CARD_INTEREST_RE.test(r.description) || BANESCO_CARD_CHARGE_RE.test(r.description) ? 'fee' : 'purchase') :
      /^Abono A Su Cuenta\b|^Pago\b/i.test(r.description) ? 'payment' : /^Cashback\b/i.test(r.description) ? 'cashback' : 'refund';
  });
  // v1.1.98: either balance can be negative (in the card holder's favor)
  // v1.1.110: the older layout puts the card's number between "Balance al corte:" and its amount
  const closingMatch = flat.match(/Balance al corte:.*?(-?[\d,]+\.\d{2})/i);
  const previous = field('Balance anterior'), closing = closingMatch ? num(closingMatch[1]) : null, purchases = field('Consumos\\/D[ée]bitos'),
    payments = field('Pagos\\/Cr[ée]ditos'), fees = field('Comisiones'), interest = field('Intereses del corte');
  if (!out.cut) out.problems.push('the statement\'s cut date was not found');
  if ([previous, closing, purchases, payments].some(x => x === null)) out.problems.push('the summary (balances, debits, credits) was not found');
  if (!total) out.problems.push('the "Total transacciones" line was not found');
  if (!out.rows.length) out.problems.push('no transactions found');
  if (out.rows.some(r => r.currency !== 'DOP')) out.problems.push('a row in another currency (only RD$ statements are known)');
  // v1.1.120: interest and charges are debit rows like any other (already in "Consumos/Débitos"). "Intereses del corte" is
  // the sum of the interest rows; "Comisiones" counts only some charges (the insurance, not the card's issue charge), so the
  // charge rows must reach it. Either missing from the rows → the layout is not the one seen: nothing taken.
  const sumOf = re => +out.rows.filter(r => r.direction === 'debit' && re.test(r.description)).reduce((s, r) => s + r.amount, 0).toFixed(2);
  const interestRows = sumOf(BANESCO_CARD_INTEREST_RE), chargeRows = sumOf(BANESCO_CARD_CHARGE_RE);
  if (interest !== null && Math.abs(interestRows - interest) >= 0.01) {
    out.problems.push('interest rows add up to ' + interestRows.toFixed(2) + ', the summary says ' + interest.toFixed(2));
  }
  if (fees && chargeRows < fees - 0.005) {
    out.problems.push('charge rows add up to ' + chargeRows.toFixed(2) + ', less than the summary\'s fees (' + fees.toFixed(2) + ')');
  }
  if (out.problems.length) return out;
  const near = (a, b) => Math.abs(a - b) < 0.01;
  const debits = +out.rows.filter(r => r.direction === 'debit').reduce((s, r) => s + r.amount, 0).toFixed(2);
  const credits = +out.rows.filter(r => r.direction === 'credit').reduce((s, r) => s + r.amount, 0).toFixed(2);
  [['the total line', total], ['the summary', { debits: purchases, credits: payments }]].forEach(([what, t]) => {
    if (!near(debits, t.debits) || !near(credits, t.credits)) {
      out.problems.push('rows add up to ' + debits.toFixed(2) + ' in debits and ' + credits.toFixed(2) + ' in credits, ' +
        what + ' says ' + t.debits.toFixed(2) + ' and ' + t.credits.toFixed(2));
    }
  });
  if (!near(previous + debits - credits, closing)) {
    out.problems.push('the rows go from ' + previous.toFixed(2) + ' to ' + (previous + debits - credits).toFixed(2) + ', the statement says ' + closing.toFixed(2));
  }
  if (out.problems.length) return out;
  out.entries = cardStatementEntries(out.cut, out.rows, 'BANESCO cashback (statement)', true);
  // v1.1.104: what to pay and by when ("Paga antes del:" — the date may come a line later, after the card's name)
  const payBy = flat.match(/Paga antes del:.*?(\d{1,2})\/([a-z]{3})[a-z]*\/(\d{4})/i), minimum = field('Pago m[íi]nimo');
  if (payBy && SPANISH_MONTHS[payBy[2].toLowerCase()]) {
    out.due = { cut: out.cut, due: payBy[3] + '-' + String(SPANISH_MONTHS[payBy[2].toLowerCase()]).padStart(2, '0') + '-' + payBy[1].padStart(2, '0'),
      closing: closing, minimum: minimum };
  }
  return out;
}

/**
 * v1.1.97: BDI credit card statement (text of its PDF) → { cut, rows, entries, problems }, the same entries as QIK's. Each
 * row is "dd/mm/yyyy dd/mm/yyyy <card> ****<reference> <concept> <amount>" and the rows end with "**Total Transacciones en
 * RD$ Pesos** <amount>". Debits and credits are two columns, but the text has one amount per row: a credit is known by its
 * concept (a payment, a cashback, a refund), and the rows must add up to the total line — or nothing is taken. One
 * sample, with purchases only: the total line of a month with a payment is supposed to have both totals; if it has just one
 * and the rows are of both kinds, the statement goes to Unrecognized. A card without movements has no rows and is at 0. Pure.
 */
const BDI_CARD_ROW_RE = /^(\d{2})\/(\d{2})\/(\d{4}) \d{2}\/\d{2}\/\d{4} \d[\d*-]{10,} (?:\*{2,}\d+ )?(.+?) -?([\d,]+\.\d{2})-?$/;
const BDI_CARD_TOTAL_RE = /^\W*Total Transacciones en (RD|US)\$[^\d-]*-?([\d,]+\.\d{2})(?:\s+-?([\d,]+\.\d{2}))?$/i;
function parseBDICardStatement(text) {
  const lines = String(text || '').replace(/\u00a0/g, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const flat = lines.join(' ');
  const out = { holder: '', currency: 'DOP', cut: '', rows: [], incoming: [], entries: [], problems: [] };
  const num = s => Number(String(s).replace(/,/g, ''));
  const cut = flat.match(/Fecha de Corte:\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  if (cut) out.cut = cut[3] + '-' + cut[2] + '-' + cut[1];
  else out.problems.push('the statement\'s cut date was not found');
  let pending = [], totals = 0;
  lines.forEach(line => {
    let m = line.match(BDI_CARD_ROW_RE);
    if (m) {
      const description = m[4].trim();
      const kind = /^(?:Su )?(?:Pago|Abono)\b/i.test(description) ? 'payment' : /cash\s?back/i.test(description) ? 'cashback' :
        /devoluci[óo]n|reembolso|reverso|cr[ée]dito/i.test(description) ? 'refund' : 'purchase';
      pending.push({ day: m[3] + '-' + m[2] + '-' + m[1], description: description, amount: num(m[5]), currency: '',
        direction: kind === 'purchase' ? 'debit' : 'credit', kind: kind });
      return;
    }
    m = line.match(BDI_CARD_TOTAL_RE);
    if (!m) return;
    totals++;
    const currency = m[1].toUpperCase() === 'US' ? 'USD' : 'DOP', two = m[3] !== undefined;
    const sum = d => +pending.filter(r => r.direction === d).reduce((s, r) => s + r.amount, 0).toFixed(2);
    const debits = sum('debit'), credits = sum('credit'), near = (a, b) => Math.abs(a - b) < 0.01;
    const adds = two ? near(debits, num(m[2])) && near(credits, num(m[3])) : near(debits + credits, num(m[2])) && (!debits || !credits);
    if (!adds) {
      out.problems.push(currency + ' rows add up to ' + debits.toFixed(2) + ' in debits and ' + credits.toFixed(2) + ' in credits, the statement says ' +
        m[2] + (two ? ' and ' + m[3] : ''));
    }
    pending.forEach(r => { r.currency = currency; out.rows.push(r); });
    pending = [];
  });
  if (pending.length) out.problems.push(pending.length + ' row(s) without a total');
  // a card without movements prints no total: read as empty only when its balances say so
  if (!totals && !pending.length && !/Balance al corte:\s*0\.00\s+0\.00(?!\d)/i.test(flat)) out.problems.push('no transactions found');
  if (out.problems.length) return out;
  out.entries = cardStatementEntries(out.cut, out.rows, 'BDI cashback (statement)', true);
  // v1.1.104: what to pay (pesos) and by when
  const payBy = flat.match(/Fecha L[íi]mite de Pago:\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  const closing = flat.match(/Balance al corte:\s*(-?[\d,]+\.\d{2})/i), minimum = flat.match(/Pago m[íi]nimo:\s*([\d,]+\.\d{2})/i);
  if (payBy && closing) {
    out.due = { cut: out.cut, due: payBy[3] + '-' + payBy[2] + '-' + payBy[1], closing: num(closing[1]), minimum: minimum ? num(minimum[1]) : null };
  }
  return out;
}

/**
 * v1.1.150: BHD credit card statement (text of its PDF, locked with the cédula) → { cut, rows, entries, problems }, the same
 * entries as QIK's. The first page has no labels in its text: after the line that ends with the cut and payment dates come
 * four lines "<RD$> <US$>": previous balance, credits, debits, balance at the cut. A row is "dd/mm dd/mm [card's last 4]
 * <concept> <amount>" (no year: the cut's, or the one before for a later month), and each currency ends with "** TOTAL
 * TRANSACCIONES EN RD$ PESOS ** <debits> <credits>". One amount per row, in either column: a purchase has the card's last 4;
 * a row without them is known by its concept — "PAGO …" the card payment, "AHORRO MI PAIS" the program's cashback, interest
 * and charges → Bank fees & taxes — and an unknown one sends the statement to Unrecognized. The rows must match the total
 * line, the first page and the balance chain, or nothing is taken. Pure.
 * v1.1.152, from three real statements: "ANULACION COMPRA" has the card's last 4 too, but is a credit: a refund, with the
 * merchant of the purchase just above it (same two dates), so it nets in that category. And when the card was at 0, the
 * "previous balance" printed is the balance after the first day with movements (posting date): accepted only when it is
 * exactly that and the rows alone give the closing balance.
 */
const BHD_CARD_ROW_RE = /^(\d{2})\/(\d{2}) (\d{2})\/(\d{2}) (?:(\d{4}) )?(.+?) ([\d,]+\.\d{2})$/;
const BHD_CARD_TOTAL_RE = /^\W*TOTAL TRANSACCIONES EN (RD|US)\$[^\d]*([\d,]+\.\d{2}) ([\d,]+\.\d{2})$/i;
function parseBHDCardStatement(text) {
  const lines = String(text || '').replace(/\u00a0/g, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const out = { holder: '', currency: 'DOP', cut: '', rows: [], incoming: [], entries: [], problems: [] };
  const num = s => Number(String(s).replace(/,/g, '')), near = (a, b) => Math.abs(a - b) < 0.01;
  const at = lines.findIndex(l => /\d{2}\/\d{2}\/\d{4} \d{2}\/\d{2}\/\d{4}$/.test(l));
  const dates = at === -1 ? null : lines[at].match(/(\d{2})\/(\d{2})\/(\d{4}) (\d{2})\/(\d{2})\/(\d{4})$/);
  const top = at === -1 ? [] : lines.slice(at + 1, at + 5).map(l => l.match(/^(-?[\d,]+\.\d{2}) (-?[\d,]+\.\d{2})$/));
  if (!dates) out.problems.push('the statement\'s cut date was not found');
  else if (top.length !== 4 || top.some(m => !m)) out.problems.push('the summary (balances, credits, debits) was not found');
  if (out.problems.length) return out;
  out.cut = dates[3] + '-' + dates[2] + '-' + dates[1];
  const summary = {};
  ['DOP', 'USD'].forEach((c, i) => { const v = top.map(m => num(m[i + 1])); summary[c] = { previous: v[0], credits: v[1], debits: v[2], closing: v[3] }; });
  const kindOf = (card, d) => /^ANULACI[OÓ]N\b/i.test(d) ? (/^ANULACI[OÓ]N (?:DE )?COMPRA\b/i.test(d) ? 'refund' : '') :
    card ? 'purchase' : /^(?:SU )?(?:PAGO|ABONO)\b/i.test(d) ? 'payment' : /^AHORRO MI PA[IÍ]S\b|CASH\s?BACK/i.test(d) ? 'cashback' :
    /^(?:INTER[EÉ]S(?:ES)?|CARGOS?|COMISI[OÓ]N(?:ES)?|MORA|SEGURO)\b/i.test(d) ? 'fee' : /^(?:DEVOLUCI[OÓ]N|REEMBOLSO|REVERSO)\b/i.test(d) ? 'refund' : '';
  const sum = (rows, d) => +rows.filter(r => r.direction === d).reduce((s, r) => s + r.amount, 0).toFixed(2);
  let pending = [];
  lines.forEach(line => {
    let m = line.match(BHD_CARD_ROW_RE);
    if (m) {
      const kind = kindOf(m[5], m[6]), dayOf = (d, mo) => (Number(dates[3]) - (mo > dates[2] ? 1 : 0)) + '-' + mo + '-' + d;
      if (!kind) out.problems.push('a row of an unknown kind: "' + m[6] + '"');
      const day = dayOf(m[1], m[2]), posted = dayOf(m[3], m[4]), above = pending[pending.length - 1];
      const cancels = /^ANULACI/i.test(m[6]) && above && above.kind === 'purchase' && above.day === day && above.posted === posted;
      pending.push({ day: day, posted: posted, description: cancels ? above.description : m[6].replace(/-[A-Z]{2}$/, ''), amount: num(m[7]), currency: '',
        direction: kind === 'purchase' || kind === 'fee' ? 'debit' : 'credit', kind: kind });
      return;
    }
    m = line.match(BHD_CARD_TOTAL_RE);
    if (!m) return;
    const currency = m[1].toUpperCase() === 'US' ? 'USD' : 'DOP', debits = sum(pending, 'debit'), credits = sum(pending, 'credit');
    if (!near(debits, num(m[2])) || !near(credits, num(m[3]))) {
      out.problems.push(currency + ' rows add up to ' + debits.toFixed(2) + ' in debits and ' + credits.toFixed(2) + ' in credits, the statement says ' + m[2] + ' and ' + m[3]);
    }
    pending.forEach(r => { r.currency = currency; out.rows.push(r); });
    pending = [];
  });
  if (pending.length) out.problems.push(pending.length + ' row(s) without a total');
  // a month without movements has no rows: right only when the first page says 0 too
  Object.keys(summary).forEach(c => {
    const s = summary[c], rows = out.rows.filter(r => r.currency === c), debits = sum(rows, 'debit'), credits = sum(rows, 'credit');
    if (!near(debits, s.debits) || !near(credits, s.credits)) {
      out.problems.push(c + ' rows add up to ' + debits.toFixed(2) + ' in debits and ' + credits.toFixed(2) + ' in credits, the first page says ' +
        s.debits.toFixed(2) + ' and ' + s.credits.toFixed(2));
    }
    const first = rows.map(r => r.posted).sort()[0], firstDay = rows.filter(r => r.posted === first);
    const fromZero = rows.length > 0 && near(s.debits - s.credits, s.closing) && near(sum(firstDay, 'debit') - sum(firstDay, 'credit'), s.previous);
    if (!near(s.previous + s.debits - s.credits, s.closing) && !fromZero) out.problems.push(c + ' balances do not follow: ' + s.previous.toFixed(2) + ' to ' + s.closing.toFixed(2));
  });
  if (out.problems.length) return out;
  out.entries = cardStatementEntries(out.cut, out.rows, 'BHD cashback (statement)', true);
  // the minimum payment is not told apart by the text (no labels): only the balance and its date
  out.due = { cut: out.cut, due: dates[6] + '-' + dates[5] + '-' + dates[4], closing: summary.DOP.closing, minimum: null };
  return out;
}

/**
 * v1.1.97: BDI account statement (text of its PDF) → { currency, rows, incoming, outgoing, problems }, like BANESCO's
 * savings. A row is "yyyy/mm/dd <description> [reference] <amount> <balance>": whether it is a withdrawal or a deposit is
 * read from the balance, and all of them must match the totals line, or nothing is taken. Interest is two rows with the
 * same name: the deposit, and the tax withheld from it (a fee). The other account's side of a currency exchange is an
 * incoming transfer, as it doesn't say whose the money is. An account without movements has no rows. Pure.
 */
const BDI_ACCOUNT_ROW_RE = /^(\d{4})\/(\d{2})\/(\d{2}) (.+?)(?: \d{4,})? ([\d,]+\.\d{2}) (-?[\d,]+\.\d{2})$/;
function parseBDIAccountStatement(text) {
  const lines = String(text || '').replace(/\u00a0/g, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const flat = lines.join(' ');
  const num = s => Number(String(s).replace(/,/g, '')), near = (a, b) => Math.abs(a - b) < 0.01;
  const out = { holder: '', currency: /CTA\.[^\d]*D[ÓO]LARES/i.test(flat) ? 'USD' : 'DOP', rows: [], incoming: [], outgoing: [], problems: [] };
  const initial = flat.match(/SALDO INICIAL (-?[\d,]+\.\d{2})/i);
  // "Saldo Anterior  Total Retiros  Total Depósitos  Saldo Total" and, on the next line, the four (two without movements)
  const at = lines.findIndex(l => /^Saldo Anterior Total Retiros/i.test(l));
  const t = at === -1 ? [] : (lines[at + 1] || '').split(' ').filter(x => /^-?[\d,]+\.\d{2}$/.test(x)).map(num);
  if (!initial || (t.length !== 4 && t.length !== 2)) { out.problems.push('the statement\'s totals were not found'); return out; }
  const totals = t.length === 4 ? { debits: t[1], credits: t[2], closing: t[3] } : { debits: 0, credits: 0, closing: t[1] };
  let prev = num(initial[1]), sumC = 0, sumD = 0;
  lines.forEach(line => {
    const m = line.match(BDI_ACCOUNT_ROW_RE);
    if (!m) return;
    const amount = num(m[5]), balance = num(m[6]), credit = near(prev + amount, balance);
    if (!credit && !near(prev - amount, balance)) out.problems.push('row ' + m[3] + '/' + m[2] + ' "' + m[4] + '" does not follow the balance');
    prev = balance;
    if (credit) sumC += amount; else sumD += amount;
    out.rows.push({ day: m[1] + '-' + m[2] + '-' + m[3], description: m[4], amount: amount, balance: balance, direction: credit ? 'credit' : 'debit' });
  });
  if (!near(sumC, totals.credits)) out.problems.push('credits add up to ' + sumC.toFixed(2) + ', the statement says ' + totals.credits.toFixed(2));
  if (!near(sumD, totals.debits)) out.problems.push('debits add up to ' + sumD.toFixed(2) + ', the statement says ' + totals.debits.toFixed(2));
  if (!near(prev, totals.closing)) out.problems.push('the last balance is ' + prev.toFixed(2) + ', the statement says ' + totals.closing.toFixed(2));
  if (out.problems.length) return out;
  // v1.1.165 (requested): a savings account's closing balance, for Holdings
  const cut = flat.match(/Fecha de Corte (\d{4})\/(\d{2})\/(\d{2})/i);
  if (cut && /\bAHORROS?\b/i.test(flat)) out.savings = { cut: cut[1] + '-' + cut[2] + '-' + cut[3], closing: totals.closing, currency: out.currency };
  out.rows.forEach(r => {
    const d = r.description;
    const base = { day: r.day, amount: r.amount, balance: r.balance, currency: out.currency, description: d, merchant: d, own: false };
    if (r.direction === 'credit') { out.incoming.push(base); return; }
    const fee = /INTERESES/i.test(d) ? 'Retención de intereses' : /IMPUESTO|COMISI[ÓO]N/i.test(d) ? 'BDI — impuesto y comisión de transferencia' : '';
    if (fee) out.outgoing.push(Object.assign(base, { type: 'Transfer', merchant: fee, category: autoTransferCategory(fee, []) }));
    else if (/\bPAGO\b.*\b(?:TARJETA|TC|TDC)\b/i.test(d)) out.outgoing.push(Object.assign(base, { type: 'Card Payment', category: EXCLUDE_CATEGORY }));
    else out.outgoing.push(Object.assign(base, { type: 'Transfer', category: '' }));
  });
  return out;
}

/**
 * v1.1.97: POPULAR checking account statement (text of its PDF) → { holder, currency, rows, incoming, outgoing, problems },
 * like BANESCO's savings. A row is "ddMMM ddMMM <detail> [RD$ .00] <amount, negative when a debit> <balance>" (posting and
 * transaction day, no year: the cut's, or the one before for a later month); a detail can go on to the next line, which
 * adds nothing needed. Every row must follow the balance, and all of them the totals at the top, or nothing is taken.
 * Debits are Transfers; "PagoTC"/"IB TC" a Card Payment; the weekly 0.15% tax ONE row at the cut date; a Código Cash
 * withdrawal a purchase, as its email is (`card`: it pairs with that email when saved). Pure.
 */
const POPULAR_STMT_ROW_RE = /^\d{2}[A-Z]{3} (\d{2})([A-Z]{3}) (.+?) (-?[\d,]+\.\d{2}) (-?[\d,]+\.\d{2})$/;
const POPULAR_MONTHS = { ENE: 1, JAN: 1, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DIC: 12, DEC: 12 };
function parsePopularAccountStatement(text) {
  const lines = String(text || '').replace(/\u00a0/g, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const flat = lines.join(' ');
  const num = s => Number(String(s).replace(/,/g, '')), near = (a, b) => Math.abs(a - b) < 0.01;
  const out = { holder: /^[A-ZÁÉÍÓÚÑÜ][A-ZÁÉÍÓÚÑÜ .]{4,}$/.test(lines[0] || '') ? lines[0] : '', currency: /MONTO US\$/i.test(flat) ? 'USD' : 'DOP',
    rows: [], incoming: [], outgoing: [], problems: [] };
  // the accented letters may be missing from the text ("DEP SITOS Y OTROS CR DITOS")
  const total = re => { const m = flat.match(re); return m ? num(m[1]) : null; };
  const opening = total(/BALANCE ANTERIOR (-?[\d,]+\.\d{2})/i), closing = total(/BALANCE AL CORTE (-?[\d,]+\.\d{2})/i);
  const credits = total(/\+ DEP\S* ?\S* Y OTROS CR\S* ?\S* \d+ ([\d,]+\.\d{2})/i), debits = total(/- CHEQUES Y OTROS? D\S* ?\S* \d+ ([\d,]+\.\d{2})/i);
  const paid = total(/\+ INTER\S* ?S PAGADO ([\d,]+\.\d{2})/i) || 0, charged = total(/- INTER\S* ?S CARGADO ([\d,]+\.\d{2})/i) || 0;
  const cut = flat.match(/\b(\d{1,2}) de ([a-z]{3})[a-z]* de (\d{4})\b/i);
  const cutMonth = cut ? SPANISH_MONTHS[cut[2].toLowerCase()] : 0;
  if (!cutMonth) out.problems.push('the statement\'s date was not found');
  if ([opening, closing, credits, debits].some(x => x === null)) out.problems.push('the statement\'s totals (balances, credits, debits) were not found');
  if (out.problems.length) return out;
  const two = n => String(n).padStart(2, '0'), cutDay = cut[3] + '-' + two(cutMonth) + '-' + two(cut[1]);
  let prev = opening, sumC = 0, sumD = 0;
  lines.forEach(line => {
    const m = line.match(POPULAR_STMT_ROW_RE), month = m && POPULAR_MONTHS[m[2]];
    if (!month) return;
    const amount = num(m[4]), balance = num(m[5]), description = m[3].replace(/ RD\$(?: \.00)?$/, '').replace(/(Prestamo)(\d)/i, '$1 $2').trim();
    if (!near(prev + amount, balance)) out.problems.push('row ' + m[1] + m[2] + ' "' + description + '" does not follow the balance');
    prev = balance;
    if (amount > 0) sumC += amount; else sumD -= amount;
    out.rows.push({ day: (Number(cut[3]) - (month > cutMonth ? 1 : 0)) + '-' + two(month) + '-' + m[1], description: description,
      amount: Math.abs(amount), balance: balance, direction: amount > 0 ? 'credit' : 'debit' });
  });
  if (!near(sumC, credits) && !near(sumC, credits + paid)) out.problems.push('credits add up to ' + sumC.toFixed(2) + ', the statement says ' + credits.toFixed(2));
  if (!near(sumD, debits) && !near(sumD, debits + charged)) out.problems.push('debits add up to ' + sumD.toFixed(2) + ', the statement says ' + debits.toFixed(2));
  if (!near(prev, closing)) out.problems.push('the last balance is ' + prev.toFixed(2) + ', the statement says ' + closing.toFixed(2));
  if (out.problems.length) return out;
  // "MB a 800000000 NAME", "MB desde 800000000 NAME": the name when there is one, or the whole detail
  const nameOf = d => { const m = d.match(/^(?:MB|IB|APP)\b.*? (?:a|desde) \d{6,} (.*[A-Za-z]{2}.*)$/) || d.match(/^LBTR \d+ (.+)$/i); return m ? m[1].replace(/,/g, '').trim() : d; };
  const isOwn = name => !!out.holder && sameHolder(name, out.holder);
  let tax = 0;
  out.rows.forEach(r => {
    const d = r.description, name = nameOf(d), own = isOwn(name);
    const base = { day: r.day, amount: r.amount, balance: r.balance, currency: out.currency, description: d, merchant: name, own: own };
    if (r.direction === 'credit') { out.incoming.push(base); return; }
    if (/\bIMPUESTO 0\.15\s?%/i.test(d)) { tax += r.amount; return; }
    if (/^(?:PagoTC\b|IB TC\b)/i.test(d)) {
      const masked = 'Pago TDC' + (/\*(\d{4})\b/.test(d) ? ' ****' + d.match(/\*(\d{4})\b/)[1] : '');
      out.outgoing.push(Object.assign(base, { type: 'Card Payment', merchant: masked, description: masked, category: EXCLUDE_CATEGORY }));
    } else if (/^COD CASH\b/i.test(d)) {
      out.outgoing.push(Object.assign(base, { type: 'Transaction', merchant: CODIGO_CASH_MERCHANT, category: '', card: cutDay.replace(/-/g, '') }));
    } else if (/\bPrestamo\b/i.test(d)) {
      out.outgoing.push(Object.assign(base, { type: 'Transfer', merchant: 'Pago de préstamo', category: autoTransferCategory('Pago de préstamo', []) }));
    } else {
      out.outgoing.push(Object.assign(base, { type: 'Transfer', category: own ? EXCLUDE_CATEGORY : '' }));
    }
  });
  if (tax > 0) {
    out.outgoing.push({ day: cutDay, amount: Math.round(tax * 100) / 100, balance: 0, currency: out.currency, description: 'Imp. Art. 12 Ley 288-04',
      type: 'Transfer', merchant: 'Impuesto 0.15% (Ley 288-04)', category: autoTransferCategory('Ley 288-04', []), own: false, tax: true });
  }
  return out;
}

/**
 * v1.1.167 (requested: the daily email says when a statement arrives): the last statement of each card and account, in a script
 * property — {name: {name, kind: card|account|fund, id, cut, arrived, read, added, purchases, review, closing, due, balance,
 * currency, lateSaid}}. `rows`: what the run saved in Transactions (the rows of a statement start with its message's id): an
 * alert's purchase is not counted again. A statement read again, or an older one, changes nothing: it is no news.
 */
const STATEMENT_LOG_PROPERTY = 'STATEMENT_LOG';
function readStatementLog() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(STATEMENT_LOG_PROPERTY) || '{}') || {}; } catch (error) { return {}; }
}
function noteStatements(statements, rows) {
  if (!(statements || []).length) return;
  try {
    const log = readStatementLog(), now = new Date().toISOString();
    statements.forEach(x => {
      const last = log[x.name];
      if (last && (last.id === x.id || last.arrived >= x.arrived)) return;
      const mine = (rows || []).filter(t => String(t.messageId || '').indexOf(x.id + '_') === 0);
      log[x.name] = Object.assign({}, x, { read: now, added: mine.length,
        purchases: mine.filter(t => (t.type || 'Transaction') === 'Transaction' && t.amount > 0).length,
        review: mine.filter(t => (t.type === 'Transfer' || t.type === 'Incoming') && !t.category).length });
    });
    PropertiesService.getScriptProperties().setProperty(STATEMENT_LOG_PROPERTY, JSON.stringify(log));
  } catch (error) { Logger.log('Statements not noted: ' + error); }
}
/** A bank statement that added up → its entry for noteStatements. Pure. */
function statementNote(message, bank, parsed) {
  const card = !!parsed.entries, saving = parsed.savings, due = parsed.due, usd = !card && parsed.currency === 'USD';
  const days = (parsed.rows || []).map(r => r.day || r.posted || '').filter(d => d).sort();
  return Object.assign({ id: message.getId(), name: saving ? bank + ' Savings ' + saving.currency : bank + (card ? ' card' : ' account') + (usd ? ' USD' : ''),
    kind: card ? 'card' : 'account', arrived: new Date(message.getDate().getTime()).toISOString(),
    cut: parsed.cut || (saving ? saving.cut : '') || days[days.length - 1] || '' },
    due ? { closing: due.closing, due: due.due } : {}, saving ? { balance: saving.closing, currency: saving.currency } : {});
}

/** A statement email: its PDF's incoming transfers as Incoming items (one per row, deduplicated per statement row).
 *  v1.1.72: or, when the reader gives `entries` (a card statement), each entry as the item it says. */
function parseStatementEmail(message, bank, statement, rawCustomRules, stats) {
  const subject = message.getSubject() || '';
  const pdf = (message.getAttachments() || []).find(a => /pdf/i.test(a.getContentType() || '') || /\.pdf$/i.test(a.getName() || ''));
  if (!pdf) return { items: [], status: 'failed', bank: bank, reason: 'Statement without a PDF', snippet: subject };
  let parsed;
  try {
    parsed = statement.parse(statementPdfText(pdf.copyBlob()));
  } catch (error) {
    stats.parseErrors++;
    return { items: [], status: 'failed', bank: bank, reason: 'Statement not read: ' + error, snippet: subject };
  }
  if (parsed.problems.length) {
    stats.parseErrors++;
    return { items: [], status: 'failed', bank: bank, reason: "Statement doesn't add up — nothing taken from it: " + parsed.problems.slice(0, 2).join('; '),
      snippet: subject + ' · ' + parsed.rows.length + ' row(s) read' };
  }
  const baseMessageId = message.getId();
  if (parsed.due) rememberCardDue(bank, parsed.due);   // v1.1.104: for the daily summary's card payments
  if (stats.statements && message.getDate) stats.statements.push(statementNote(message, bank, parsed));   // v1.1.167
  if (parsed.savings) rememberSavingsBalance(bank, parsed.savings);   // v1.1.165: the investments step takes it to the ledger
  if (parsed.entries) {   // v1.1.72: a card statement — the rows already saved from their alerts are left out when saved
    const items = parsed.entries.map(x => {
      let category = findCustomRuleOverride(x.merchant, rawCustomRules);
      if (!category) category = x.category || '';   // v1.1.120: a card's interest or charge
      if (!category && x.type === 'Transaction') category = categorizeTransaction(x.merchant);   // a refund too: it nets
      if (x.type === 'Card Payment') category = EXCLUDE_CATEGORY;
      const p = x.day.split('-').map(Number);
      return { date: new Date(p[0], p[1] - 1, p[2], 12), bank: bank, merchant: x.merchant, amount: x.amount, currency: x.currency,
        category: category || '', type: x.type, description: x.merchant, reversal: false, timeKey: '',
        txRef: bank + ':STMT:' + x.ref, subject: subject, timestamp: new Date().toISOString(),
        isCredit: x.amount < 0 || x.type !== 'Transaction', isCashback: x.type === 'Cashback',
        messageId: baseMessageId + '_' + x.ref.replace(/:/g, '-') };
    });
    Logger.log('Statement read | ' + bank + ' | cut ' + parsed.cut + ' | ' + parsed.rows.length + ' rows: ' +
      ['Transaction', 'Card Payment', 'Cashback'].map(t => items.filter(i => i.type === t).length + ' ' + t).join(', '));
    return { items: items, status: items.length ? 'ok' : 'filtered' };
  }
  const outgoing = parsed.outgoing || [];
  if (!parsed.incoming.length && !outgoing.length) return { items: [], status: 'filtered' };   // no movement this month
  const items = parsed.incoming.map(x => {
    let category = findCustomRuleOverride(x.merchant, rawCustomRules);
    if (x.own) category = EXCLUDE_CATEGORY;
    const p = x.day.split('-').map(Number);
    return { date: new Date(p[0], p[1] - 1, p[2], 12), bank: bank, merchant: x.merchant, amount: -x.amount, currency: x.currency,
      category: category || '', type: 'Incoming', description: x.own ? x.merchant + OWN_ACCOUNT_SUFFIX : x.merchant,
      reversal: false, timeKey: '', txRef: bank + ':STMT:' + x.day + ':' + x.amount.toFixed(2) + ':' + x.balance.toFixed(2),
      subject: subject, timestamp: new Date().toISOString(), isCredit: true, isCashback: false,
      // v1.1.55: the row itself, not its position — positions moved once every credit was taken
      messageId: baseMessageId + '_' + x.day.replace(/-/g, '') + '-' + Math.round(x.amount * 100) + '-' + Math.round(x.balance * 100) };
  });
  const received = items.length;
  // v1.1.80: the debits — "OUT" in the reference keeps them apart from the credits and from card statements' rows
  outgoing.forEach(x => {
    let category = x.category;
    if (!category) category = findCustomRuleOverride(x.merchant, rawCustomRules) || findCustomRuleOverride(x.description, rawCustomRules) ||
      (x.type === 'Transaction' ? categorizeTransaction(x.merchant) : autoTransferCategory(x.merchant, []));   // v1.1.97: x.card, a cash withdrawal
    const p = x.day.split('-').map(Number);
    const key = x.tax ? 'TAX:' + x.day + ':' + x.amount.toFixed(2) : x.day + ':' + x.amount.toFixed(2) + ':' + x.balance.toFixed(2);
    items.push({ date: new Date(p[0], p[1] - 1, p[2], 12), bank: bank, merchant: x.merchant, amount: x.amount, currency: x.currency,
      category: category || '', type: x.type, description: x.own ? x.merchant + OWN_ACCOUNT_SUFFIX : x.merchant,
      reversal: false, timeKey: '', txRef: bank + ':STMT:' + (x.card || 'OUT') + ':' + key, subject: subject, timestamp: new Date().toISOString(),
      isCredit: false, isCashback: false, messageId: baseMessageId + '_out-' + key.replace(/[:.]/g, '-') });
  });
  Logger.log('Statement read | ' + bank + ' | ' + parsed.rows.length + ' rows, ' + received + ' incoming transfer(s), ' +
    outgoing.length + ' debit(s)');
  return { items: items, status: 'ok' };
}

/** v1.1.55: a bank statement email (one this tracker reads: its bank has a statement reader and the subject matches). */
function isStatementEmail(message) {
  const subject = message.getSubject() || '';
  return Object.keys(BANK_PATTERNS).some(b => !!bankStatementFor(BANK_PATTERNS[b], subject));
}

/** v1.1.85: the statement reader a bank's email subject calls for — its `statement` or its `cardStatement` — or null. */
function bankStatementFor(bankPattern, subject) {
  return [bankPattern.statement, bankPattern.cardStatement].find(s => s && s.subject.test(subject || '')) || null;
}

/* ======================================================================
 * BDI, SCOTIABANK, QIK — v1.1.60 (real samples; fixtures with invented data)
 * Each reads the text flattened to single spaces, so it doesn't matter how Gmail's plain-text version splits the
 * email's table cells into lines.
 * ====================================================================== */
/**
 * v1.1.62: the text flattened to single spaces, WITHOUT Gmail's bold markers. getPlainBody() writes bold as *text*
 * ("*COMERCIO: *UBER*EATS …", "*RD$ 20.00*"), and that broke every extractor below on real emails while their
 * fixtures (written without the markers) passed: QIK purchases were filtered silently and LAFISE's second template and
 * BDI's transfers received went to Unrecognized. An asterisk that touches a space or the edge of the text is a marker
 * and goes; one inside a word stays (UBER*EATS, PedidosYa*Market, a masked 53****1234).
 */
function flatText(text) {
  return String(text || '').replace(/\s+/g, ' ').replace(/(^|\s)\*+/g, '$1').replace(/\*+(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
}
function moneyNumber(s) { return parseFloat(String(s).replace(/,/g, '')); }

function moneyCurrency(token, fallback) {
  const t = String(token || '').toUpperCase().replace(/\s+/g, '');
  if (t === 'RD$' || t === 'DOP') return 'DOP';
  if (t === 'US$' || t === 'USD') return 'USD';
  if (t === 'EUR' || t === '€') return 'EUR';
  return fallback || 'DOP';
}

/** BDI "Notificacion de Consumos": a table — Fecha | Moneda | Monto | Comercio | Estado — with one or more rows. */
function extractBDIConsumoTransactions(text) {
  const flat = flatText(text);   // v1.1.62: without Gmail's bold markers
  const re = /(\d{2}\/\d{2}\/\d{2,4}\s+\d{1,2}:\d{2})\s+(RD\$|US\$|DOP|USD|EUR)\s*([\d,]+\.\d{2})\s+(.+?)\s+(APROBADA|RECHAZADA|DECLINADA|REVERSADA|ANULADA)\b/gi;
  const out = [];
  let m;
  while ((m = re.exec(flat)) !== null) {
    if (m[5].toUpperCase() !== 'APROBADA') continue;   // only charges that went through
    out.push({ amount: parseFloat(m[3].replace(/,/g, '')), currency: moneyCurrency(m[2]), merchant: m[4].trim().substring(0, 50),
      timeKey: m[1], context: m[0] });
  }
  return out;
}

/**
 * BDI "Comprobante transacción Interbancaria": a transfer SENT ("[Salida]") to another bank — the amount, the
 * beneficiary's name and, as its own row, the tax and commission when there are any. Anything else (an incoming one
 * would say "[Entrada]") is left for Unrecognized rather than guessed.
 */
function extractBDITransferTransactions(text) {
  const flat = flatText(text);   // v1.1.62: without Gmail's bold markers
  if (!/\[\s*Salida\s*\]/i.test(flat)) return [];
  const amt = flat.match(/Monto\s+(RD\$|US\$|DOP|USD)\s*([\d,]+\.\d{2})/i);
  if (!amt) return [];
  const currency = moneyCurrency(amt[1]);
  const who = (flat.match(/Beneficiario\s+\**\d*\s*(.+?)\s+Banco Destino/i) || [])[1];
  const bank = (flat.match(/Banco Destino(?:\s*\/\s*C[óo]digo Swift)?\s+(.+?)\s+[A-Z0-9]{8,11}\s+Monto/i) || [])[1];
  const fee = s => { const f = flat.match(s); return f ? parseFloat(f[2].replace(/,/g, '')) : 0; };
  const fees = fee(/Impuesto[^$]*?(RD|US)\$\s*([\d,]+\.\d{2})/i) + fee(/Comisi[óo]n\s+(RD|US)\$\s*([\d,]+\.\d{2})/i);
  const out = [{ amount: parseFloat(amt[2].replace(/,/g, '')), currency: currency,
    merchant: (who || 'Transferencia interbancaria').trim().substring(0, 50), context: (bank ? 'to ' + bank.trim() : 'interbank transfer') }];
  if (fees > 0) out.push({ amount: +fees.toFixed(2), currency: currency, merchant: 'BDI — impuesto y comisión de transferencia', context: 'transfer fees' });
  return out;
}

/**
 * v1.1.70: BDI Digital "Comprobante de Transacción" for a transfer to another BDI account ("Tipo de Transacción
 * Transferencias", no "[Salida]"), often a currency exchange between two accounts:
 *   Monto Transferido US$50.00 · … Impuesto 0.20% RD$0.00 Monto RD$3,050.00 … Beneficiario <NAME> <account> …
 *   Monto US$50.00 Tasa de Cambio 61.00 Comisión US$0.00
 * The money out is the FIRST "Monto" (in the source account's currency); what arrived is in the context. The email
 * does not say whether the account is yours: a Custom Rule on your name (→ Exclude) does. Tax and commission: a row
 * per currency, when not zero.
 */
function extractBDIInternalTransferTransactions(text) {
  const flat = flatText(text);
  if (/\[\s*Salida\s*\]|Interbancaria/i.test(flat) || !/Tipo de Transacci[óo]n\s+Transferencias?\b/i.test(flat)) return [];
  const out = flat.match(/Impuesto[^$]*?(?:RD|US)\$\s*[\d,]+\.\d{2}\s+Monto\s+(RD\$|US\$)\s*([\d,]+\.\d{2})/i);
  if (!out) return [];
  const currency = moneyCurrency(out[1]);
  const who = ((flat.match(/Beneficiario\s+(.+?)\s+\d{6,}/i) || [])[1] || '').trim();
  const acct = (flat.match(/Beneficiario\s+.+?\s+(\d{6,})/i) || [])[1];
  const got = flat.match(/No\. Autorizaci[óo]n\s+\S+\s+Monto\s+(RD\$|US\$)\s*([\d,]+\.\d{2})\s+Tasa de Cambio\s+([\d.,]+)/i);
  const items = [{ amount: moneyNumber(out[2]), currency: currency, merchant: (who || 'Transferencia BDI').substring(0, 50),
    context: 'to BDI account' + (acct ? ' ***' + acct.slice(-4) : '') +
      (got && moneyCurrency(got[1]) !== currency ? ' (' + got[1] + got[2] + ' at ' + got[3] + ')' : '') }];
  const fees = {};
  [/Impuesto[^$]*?(RD|US)\$\s*([\d,]+\.\d{2})/i, /Comisi[óo]n\s+(RD|US)\$\s*([\d,]+\.\d{2})/i].forEach(re => {
    const f = flat.match(re);
    if (f && moneyNumber(f[2]) > 0) { const c = moneyCurrency(f[1] + '$'); fees[c] = (fees[c] || 0) + moneyNumber(f[2]); }
  });
  Object.keys(fees).forEach(c => items.push({ amount: +fees[c].toFixed(2), currency: c,
    merchant: 'BDI — impuesto y comisión de transferencia', context: 'transfer fees' }));
  return items;
}

/** v1.1.70: BDI transfers sent — interbank ("[Salida]") or to another BDI account. */
function extractBDIAnyTransferTransactions(text) {
  const interbank = extractBDITransferTransactions(text);
  return interbank.length ? interbank : extractBDIInternalTransferTransactions(text);
}

/** Scotiabank "Autorización …": "por un monto de $25.50 USD en <merchant> con su Tarjeta de Crédito Scotiabank ***1234". */
function extractSCOTIABANKConsumoTransactions(text) {
  const flat = flatText(text);   // v1.1.62: without Gmail's bold markers
  const m = flat.match(/por un monto de\s+(RD\$|US\$|\$)?\s*([\d,]+\.\d{2})\s*(USD|DOP|EUR)?\s+en\s+(.+?)\s+con su\s+Tarjeta/i);
  if (!m) return [];
  const currency = m[3] ? moneyCurrency(m[3]) : (m[1] === 'US$' ? 'USD' : 'DOP');
  return [{ amount: parseFloat(m[2].replace(/,/g, '')), currency: currency, merchant: m[4].trim().substring(0, 50), context: m[0] }];
}


/* ======================================================================
 * v1.1.61: more formats, from real samples shared by another user (the fixtures keep their structure with invented
 * data). Same approach as above: each reads the text flattened to single spaces.
 * ====================================================================== */

/** LAFISE card purchases: the original template ("Comercio/Ciudad/País:"), or the two below. */
function extractLAFISEAnyConsumo(text) {
  const first = extractLAFISETransactions(text);
  if (first.length) return first;
  const voucher = extractLAFISEVoucherTransactions(text);
  return voucher.length ? voucher : extractLAFISECardDetailTransactions(text);
}

/**
 * v1.1.83: LAFISE "Voucher Digital por Consumo" (notificaciones@bancolafise.com, Nov 2026). Its plain-text part is empty:
 * it is read from the HTML (v1.1.66), one field per line —
 *   Comercio: <merchant and city> Ciudad y Pais: <city> Fecha: dd/mm/yyyy hh:mm:ss Marca: Tarjeta: **** 1234
 *   Autorización: … Referencia: <number> Tipo de Transacción: Compra Monto: DOP 2,345.67 (or a whole "DOP 875", v1.1.84)
 * Before, no extractor knew it and the generic guess took "cia: <reference> Tipo de Transacción: Compra" as the merchant.
 * Only "Compra" has been seen: another type (a refund, a reversal) is not guessed — the email goes to Unrecognized.
 */
function extractLAFISEVoucherTransactions(text) {
  const flat = flatText(text);
  // v1.1.84: the amount can come without decimals ("DOP 875"); v1.1.83 required ".dd" and the generic guess took over
  const m = flat.match(/Comercio:\s*(.+?)\s*Ciudad y Pa[ií]s:.*?Monto:\s*(RD\$|US\$|DOP|USD|EUR)\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![\d.,]*\d)/i);
  if (!m) return [];
  const kind = ((m[0].match(/Tipo de Transacci[óo]n:\s*(.*?)\s*Monto:/i) || [])[1] || '').trim();
  if (kind && !/^(Compra|Consumo)$/i.test(kind)) {
    return [{ unknown: 'LAFISE voucher of type "' + kind.substring(0, 30) + '" (only "Compra" is read so far)', amount: 0 }];
  }
  const ref = (m[0].match(/Referencia:\s*(\d{6,})/i) || [])[1] || '';
  return [{ amount: moneyNumber(m[3]), currency: moneyCurrency(m[2]), merchant: m[1].trim().substring(0, 50),
    ref: ref ? 'CARD:' + ref : '', context: 'card purchase (voucher)' }];
}

/**
 * LAFISE "Detalle de Transaccion Tarjeta de Crédito" (notificacioneslafisedo@lafise.com.do):
 *   COMERCIO: <merchant> MONTO: 1,234.56 PESOS DOMI FECHA: dd/mm/yyyy
 * The currency comes as a word after the amount, cut short ("PESOS DOMI"). A currency word that isn't recognized is not
 * guessed: nothing is returned and the email goes to Unrecognized.
 */
function extractLAFISECardDetailTransactions(text) {
  const flat = flatText(text);
  const m = flat.match(/COMERCIO:\s*(.+?)\s*MONTO:\s*(RD\$|US\$|DOP|USD|EUR)?\s*([\d,]+\.\d{2})\s*(.*?)\s*FECHA:/i);
  if (!m) return [];
  let currency = m[2] ? moneyCurrency(m[2]) : null;
  if (!currency) {
    const word = m[4].toUpperCase();
    if (/^PESOS?\s*DOM|^RD|^DOP/.test(word)) currency = 'DOP';
    else if (/^D[OÓ]LAR|^US/.test(word)) currency = 'USD';
    else if (/^EURO/.test(word)) currency = 'EUR';
    else return [];
  }
  return [{ amount: moneyNumber(m[3]), currency: currency, merchant: m[1].trim().substring(0, 50), context: m[0] }];
}

/**
 * LAFISE "Notificación de pago de tarjeta de crédito" (bancanet@notificaciones.lafise.com): Concepto, Monto, Estado and
 * the card's last digits. Only a payment marked Exitoso counts; any other state is treated as declined.
 */
function extractLAFISECardPaymentTransactions(text) {
  const flat = flatText(text);
  const m = flat.match(/Concepto:\s*(.+?)\s*Monto:\s*(RD\$|US\$|DOP|USD|EUR)\s*([\d,]+\.\d{2})/i);
  if (!m) return [];
  const card = (flat.match(/N[úu]mero de tarjeta de cr[ée]dito:\s*(\S+)/i) || [])[1] || '';
  const state = (flat.match(/Estado:\s*(\S+)/i) || [])[1] || '';
  const ref = (flat.match(/Referencia:\s*(\d{4,})/i) || [])[1] || '';
  return [{ amount: moneyNumber(m[3]), currency: moneyCurrency(m[2]), merchant: (m[1].trim() + (card ? ' ' + card : '')).substring(0, 50),
    declined: !!state && !/^EXITOS[AO]$/i.test(state), ref: ref ? 'PAY:' + ref : '', context: 'card payment' }];
}

/**
 * BDI "Comprobante Transacción Interbancaria Recibida": who paid (Pagado Por), the amount. Yours when the payer and the
 * beneficiary are the same person.
 */
function extractBDIIncomingTransactions(text) {
  const flat = flatText(text);
  if (!/Interbancaria\s+Recibida/i.test(flat)) return [];
  const amt = flat.match(/Monto\s+(RD\$|US\$|DOP|USD)\s*([\d,]+\.\d{2})/i);
  if (!amt) return [];
  const payer = ((flat.match(/Pagado Por\s+(.+?)\s+Fecha Transacci[óo]n/i) || [])[1] || '').trim();
  const beneficiary = ((flat.match(/Nombre Beneficiario\s+(.+?)\s+No\. Autorizaci[óo]n/i) || [])[1] || '').replace(/[\s.]+$/, '').trim();
  const ref = (flat.match(/No\. Referencia\s+(\d+)/i) || [])[1] || '';
  return [{ amount: moneyNumber(amt[2]), currency: moneyCurrency(amt[1]), merchant: (payer || 'Interbank transfer received').substring(0, 50),
    own: !!(payer && beneficiary && sameHolder(payer, beneficiary)), ref: ref ? 'IN:' + ref : '', context: 'incoming transfer' }];
}

/**
 * Scotiabank "Pago al Instante recibido": "Ha recibido un crédito a su cuenta ***1234 por un Pago al Instante realizado
 * desde Banco X por valor de $1,250.00 DOP." The email names the sending bank, not the person.
 */
function extractSCOTIABANKIncomingTransactions(text) {
  const flat = flatText(text);
  const m = flat.match(/recibido un cr[ée]dito a su cuenta.*?(?:desde\s+(.+?)\s+)?por valor de\s+(RD\$|US\$|\$)?\s*([\d,]+\.\d{2})\s*(USD|DOP|EUR)?/i);
  if (!m) return [];
  const currency = m[4] ? moneyCurrency(m[4]) : (m[2] === 'US$' ? 'USD' : 'DOP');
  const how = /Pago al Instante/i.test(m[0]) ? 'Pago al Instante' : 'Crédito recibido';
  return [{ amount: moneyNumber(m[3]), currency: currency, merchant: (how + (m[1] ? ' desde ' + m[1].trim() : '')).substring(0, 50),
    own: false, context: 'incoming transfer' }];
}

/**
 * QIK. A card purchase ("Se hizo una transacción de RD$ 640.00 en <merchant> con tu tarjeta"), or a Código CASH
 * withdrawal ("El Código CASH … ha sido utilizado con éxito. Monto RD$ 2,000.00 Estatus Exitoso"). The email also shows
 * the card's available balance, never taken for the amount.
 */
function extractQIKConsumoTransactions(text) {
  const flat = flatText(text);
  const m = flat.match(/transacci[óo]n de\s+(RD\$|US\$|DOP|USD|EUR)\s*([\d,]+\.\d{2})\s+en\s+(.+?)\s+con tu tarjeta/i);
  if (m) {
    const when = (flat.match(/Fecha y hora\s+(\d{2}-\d{2}-\d{4}\s+\d{1,2}:\d{2}\s*[AP]M)/i) || [])[1] || '';
    return [{ amount: moneyNumber(m[2]), currency: moneyCurrency(m[1]), merchant: m[3].trim().substring(0, 50), timeKey: when, context: m[0] }];
  }
  if (/C[óo]digo CASH\b.*?utilizado/i.test(flat)) {   // v1.1.61
    const cash = flat.match(/Monto\s+(RD\$|US\$|DOP|USD)\s*([\d,]+\.\d{2})/i);
    if (!cash) return [];
    const state = (flat.match(/Estatus\s+(\S+)/i) || [])[1] || '';
    return [{ amount: moneyNumber(cash[2]), currency: moneyCurrency(cash[1]), merchant: CODIGO_CASH_MERCHANT,
      declined: !!state && !/^EXITOS[AO]$/i.test(state), context: 'cash withdrawal' }];
  }
  return [];
}

/* ---------- Banreservas (v1.1.61) ---------- */
/** The type from the body: "Transferencia Recibida" is money received; "Transacción: Transferencia …" one sent;
 *  "Transacción: Retiro …" a cash withdrawal. Anything else: not decided here (and, strict, not guessed). */
function detectBANRESERVASType(subject, flat) {
  if (/Transferencia Recibida/i.test(flat)) return 'Incoming';
  if (BANRESERVAS_DEPOSIT_RE.test(flat)) return 'Incoming';   // v1.1.69: a deposit at a branch
  if (/Transacci[óo]n:\s*(?:Transferencia|Pago de Pr[ée]stamo)/i.test(flat)) return 'Transfer';   // v1.1.69: loans
  if (/Transacci[óo]n:\s*Retiro/i.test(flat)) return 'Transaction';
  return null;
}

function banreservasAmount(flat) {
  const m = flat.match(/Monto:\s*(RD\$|US\$|DOP|USD)\s*([\d,]+\.\d{2})/i);
  return m ? { amount: moneyNumber(m[2]), currency: moneyCurrency(m[1]) } : null;
}

/** Tax and commission, when the receipt has them (an empty "Comisión:" is nothing). */
function banreservasFees(flat) {
  const fee = re => { const f = flat.match(re); return f ? moneyNumber(f[1]) : 0; };
  return +(fee(/Comisi[óo]n:\s*(?:RD\$|US\$|DOP|USD)\s*([\d,]+\.\d{2})/i) + fee(/Impuestos?:\s*(?:RD\$|US\$|DOP|USD)\s*([\d,]+\.\d{2})/i)).toFixed(2);
}

function banreservasRef(flat) {
  return (flat.match(/N[úu]mero de (?:transacci[óo]n|referencia):\s*(\d{6,})/i) || [])[1] || '';
}

/** "Recibo de la transacción" with "Transacción: Transferencia a Tercero": the beneficiary (Destino, before the comma,
 *  without the "SR"/"SRA" the bank adds), and the tax and commission as their own row when not zero.
 *  v1.1.69: or "Transacción: Pago de Préstamo Propio" (Destino: Préstamo *1234): a loan installment is money out, saved
 *  as a Transfer named after the loan, with no category — it was never counted when the loan was received. */
function extractBANRESERVASTransferTransactions(text) {
  const flat = flatText(text);
  const loan = /Transacci[óo]n:\s*Pago de Pr[ée]stamo/i.test(flat);
  if (!loan && !/Transacci[óo]n:\s*Transferencia/i.test(flat)) return [];
  const amt = banreservasAmount(flat);
  if (!amt) return [];
  const kind = ((flat.match(/Transacci[óo]n:\s*(.+?)\s+Origen:/i) || [])[1] || 'Transferencia').trim();
  const loanId = (flat.match(/Destino:\s*Pr[ée]stamo\s*\**\s*(\d{2,})/i) || [])[1];   // flatText drops the * before it
  const who = loan ? 'Pago de préstamo' + (loanId ? ' *' + loanId : '') :
    ((flat.match(/Destino:\s*([^,]+?)\s*,/i) || [])[1] || '').replace(/^(SR|SRA|SRTA)\.?\s+/i, '').trim();
  const ref = banreservasRef(flat);
  const out = [{ amount: amt.amount, currency: amt.currency, merchant: (who || kind).substring(0, 50), ref: ref, context: kind }];
  const fees = banreservasFees(flat);
  if (fees > 0) out.push({ amount: fees, currency: amt.currency, merchant: 'Banreservas: impuesto y comisión de ' + (loan ? 'pago de préstamo' : 'transferencia'),
    context: loan ? 'loan payment fees' : 'transfer fees' });
  return out;
}

/** "Recibo de la transacción" with "Transacción: Retiro TuEfectivo" (cash sent to a phone): a cash withdrawal. The
 *  phone number is not kept. */
function extractBANRESERVASWithdrawalTransactions(text) {
  const flat = flatText(text);
  const kind = ((flat.match(/Transacci[óo]n:\s*(Retiro.*?)\s+Origen:/i) || [])[1] || '').trim();
  if (!kind) return [];
  const amt = banreservasAmount(flat);
  if (!amt) return [];
  const out = [{ amount: amt.amount, currency: amt.currency, merchant: (kind + ' (cash withdrawal)').substring(0, 50), ref: banreservasRef(flat), context: kind }];
  const fees = banreservasFees(flat);
  if (fees > 0) out.push({ amount: fees, currency: amt.currency, merchant: 'Banreservas: impuesto y comisión de retiro', context: 'withdrawal fees' });
  return out;
}

/** "Notificaciones Banreservas" / "Transferencia Recibida": who sent it (Origen). The email doesn't name the account
 *  holder, so whether it's your own money is left to you (a Custom Rule with your name → Exclude). */
function extractBANRESERVASIncomingTransactions(text) {
  const flat = flatText(text);
  if (BANRESERVAS_DEPOSIT_RE.test(flat)) return extractBANRESERVASDeposit(flat);
  if (!/Transferencia Recibida/i.test(flat)) return [];
  const amt = banreservasAmount(flat);
  if (!amt) return [];
  const sender = ((flat.match(/Origen:\s*(.+?)\s+Banco Origen:/i) || [])[1] || '').trim();
  return [{ amount: amt.amount, currency: amt.currency, merchant: (sender || 'Transferencia recibida').substring(0, 50), own: false,
    context: 'incoming transfer' }];
}

/**
 * v1.1.69: "Notificación - Dep de ahorros sin libreta" (real sample, Unrecognized): cash or cheques deposited at a
 * branch — "Monto: USD 1,000.00 … Transacción: 021N - Dep de ahorros sin libreta Depositante: <NAME> - ID ***1234
 * Destino: <HOLDER>, USD - ***5678". Money in; yours (Exclude) when the depositor is the account holder, as with the
 * other banks' transfers received. The depositor's ID and the account are not kept.
 */
const BANRESERVAS_DEPOSIT_RE = /Transacci[óo]n:\s*(?:\w+\s*-\s*)?Dep(?:[óo]sito)?\b/i;

function extractBANRESERVASDeposit(flat) {
  const amt = banreservasAmount(flat);
  if (!amt) return [];
  const depositor = ((flat.match(/Depositante:\s*(.+?)\s*(?:-\s*ID\b|Destino:)/i) || [])[1] || '').trim();
  const holder = ((flat.match(/Destino:\s*([^,]+?)\s*,/i) || [])[1] || '').trim();
  const ref = banreservasRef(flat);
  return [{ amount: amt.amount, currency: amt.currency, merchant: ('Depósito en oficina' + (depositor ? ': ' + depositor : '')).substring(0, 50),
    own: !!(depositor && holder && sameHolder(depositor, holder)), ref: ref ? 'IN:' + ref : '', context: 'deposit' }];
}

/* ======================================================================
 * v1.1.62: BDI card payment from the account; BANESCO transfer received.
 * ====================================================================== */
/**
 * BDI "Comprobante de Transacción" with "Tipo de Transacción Pago Tarjetas de Crédito" (real sample, Unrecognized):
 *   Monto Transferido RD$4,000.00 … Impuesto 0.20% RD$8.00 Monto RD$4,008.00
 * The amount paid to the card is a Card Payment (Exclude: it's the purchases already counted, being paid); the tax is
 * a cost of its own, a separate row typed Transfer like the other banks' transfer taxes.
 */
function extractBDICardPaymentTransactions(text) {
  const flat = flatText(text);
  if (!/Pago Tarjetas? de Cr[ée]dito/i.test(flat)) return [];
  const paid = flat.match(/Monto Transferido\s+(RD\$|US\$|DOP|USD)\s*([\d,]+\.\d{2})/i) || flat.match(/\bMonto\s+(RD\$|US\$|DOP|USD)\s*([\d,]+\.\d{2})/i);
  if (!paid) return extractBDIOnlineCardPayment(flat);
  const currency = moneyCurrency(paid[1]);
  const fee = re => { const f = flat.match(re); return f ? moneyNumber(f[1]) : 0; };
  const fees = +(fee(/Impuesto[^$]*?(?:RD|US)\$\s*([\d,]+\.\d{2})/i) + fee(/Comisi[óo]n\s+(?:RD|US)\$\s*([\d,]+\.\d{2})/i)).toFixed(2);
  const ref = (flat.match(/No\.\s*Ref(?:erencia)?\.?\s+(\d{4,})/i) || [])[1] || '';
  const out = [{ amount: moneyNumber(paid[2]), currency: currency, merchant: 'Pago Tarjetas de Crédito (BDI)', ref: ref ? 'PAY:' + ref : '',
    context: 'card payment' }];
  if (fees > 0) out.push({ amount: fees, currency: currency, merchant: 'BDI: impuesto y comisión de pago de tarjeta', type: 'Transfer', context: 'payment fees' });
  return out;
}

/**
 * v1.1.69: the same card payment from "BDI Online: Comprobante de Transacción" (real samples, Unrecognized). Two tables
 * laid out in columns — every label first, then every value:
 *   … Tipo de Transacción Fecha Transacción Impuesto 0.20 Monto <account> … Pago Tarjetas de Crédito dd/mm/yyyy hh:mm:ss
 *   RD$<tax> RD$<total> No. Referencia Beneficiario No. Autorización Monto Tasa de Cambio Comisión <ref> <card / holder>
 *   <auth> RD$<paid> 1.00 RD$<commission>
 * The amount paid to the card is the second table's Monto (or, without it, the total less the tax); the tax and the
 * commission are a row of their own, as above. The card number and the holder's name are not kept.
 */
function extractBDIOnlineCardPayment(flat) {
  const head = flat.match(/Pago Tarjetas? de Cr[ée]dito\s+\d{2}\/\d{2}\/\d{4}\s+[\d:]+\s+(RD\$|US\$)\s*([\d,]+\.\d{2})\s+(RD\$|US\$)\s*([\d,]+\.\d{2})/i);
  if (!head) return [];
  const currency = moneyCurrency(head[3]);
  const tail = flat.match(/Monto\s+Tasa de Cambio\s+Comisi[óo]n\s+(\d{4,})\b.*?(?:RD|US)\$\s*([\d,]+\.\d{2})\s+[\d.]+\s+(?:RD|US)\$\s*([\d,]+\.\d{2})/i);
  const tax = moneyNumber(head[2]), commission = tail ? moneyNumber(tail[3]) : 0;
  const paid = tail ? moneyNumber(tail[2]) : +(moneyNumber(head[4]) - tax).toFixed(2);
  const out = [{ amount: paid, currency: currency, merchant: 'Pago Tarjetas de Crédito (BDI)', ref: tail ? 'PAY:' + tail[1] : '', context: 'card payment' }];
  const fees = +(tax + commission).toFixed(2);
  if (fees > 0) out.push({ amount: fees, currency: currency, merchant: 'BDI: impuesto y comisión de pago de tarjeta', type: 'Transfer', context: 'payment fees' });
  return out;
}

/**
 * v1.1.69: Scotiabank transfers sent (real samples, Unrecognized). Two templates, both naming only the accounts:
 *   "Transferencias a terceros": "Se realizó una transferencia por una cantidad de $7,000.00 desde la cuenta ***1234 a las …"
 *   "Transferencias a cuentas propias": "… por un monto de $300.00 DOP desde la cuenta terminada en ***1234 hasta
 *     Tarjeta de Crédito ***5678 a las …" — or "hasta Préstamo ***9012".
 * To your credit card: a Card Payment (typed by detectType, Exclude). To a loan: a loan installment, money out with no
 * category. To another account of yours: Exclude. To a third party: who it was isn't in the email. An amount without a
 * currency is DOP, as in Scotiabank's other alerts.
 */
function extractSCOTIABANKTransferTransactions(text) {
  const flat = flatText(text);
  const m = flat.match(/Se realiz[óo] una transferencia por (?:un monto|una cantidad) de\s+(RD\$|US\$|\$)?\s*([\d,]+\.\d{2})\s*(USD|DOP|EUR)?\s+desde la cuenta(?: terminada en)?\s+(\S+)(?:\s+hasta\s+(.+?))?\s+a las\b/i);
  if (!m) return [];
  const currency = m[3] ? moneyCurrency(m[3]) : (m[1] === 'US$' ? 'USD' : 'DOP');
  const to = (m[5] || '').trim().replace(/\**(\d{3,})$/, '***$1');   // flatText drops the *** before the last digits
  let merchant = 'Transferencia a terceros (Scotiabank)', own = false;
  if (/^Tarjeta de Cr[ée]dito/i.test(to)) merchant = 'Pago de Tarjeta de Crédito ' + to.replace(/^Tarjeta de Cr[ée]dito\s*/i, '');
  else if (/^Pr[ée]stamo/i.test(to)) merchant = 'Pago de préstamo ' + to.replace(/^Pr[ée]stamo\s*/i, '');
  else if (to) { merchant = 'Transferencia a ' + to; own = true; }
  return [{ amount: moneyNumber(m[2]), currency: currency, merchant: merchant.trim().substring(0, 50), own: own, context: to ? 'transfer to ' + to : 'transfer to a third party' }];
}

/**
 * BANESCO "Notificación de Transferencia Recibida" (reported: saved as a transfer sent, i.e. spending). No sample of
 * its own yet; the sent one ("… Realizada") is labeled fields ("Monto: DOP1,000.00 … Nombre del Beneficiario: X
 * Concepto: LBTR <sender>"), and the received one was read by that same extractor (the amount and the beneficiary
 * came out right), so the same labels are read here. Who sent it: a sender field if there is one, else the name in
 * "Concepto: LBTR <name>"; yours when it's the beneficiary. Without either, the sender is not guessed.
 */
function extractBANESCOIncomingTransactions(text) {
  const raw = String(text || '');
  const flat = flatText(raw);
  // v1.1.80: or the currency after the amount, as the new template writes it ("Monto: 15,000.00DOP")
  const amt = flat.match(/Monto:\s*(RD\$|US\$|DOP|USD|EUR)?\s*([\d,]+\.\d{2})\s*(RD\$|US\$|DOP|USD|EUR)?(?![A-Za-z])/i);
  if (!amt) return [];
  // each field is on its own line, as in the email sent ("Nombre del Beneficiario: X" ⏎ "Concepto: …")
  const field = re => { const m = raw.match(re); return m ? flatText(m[1]) : ''; };
  const beneficiary = field(/Nombre del Beneficiario:[ \t*]*([^\n]+)/i);
  let sender = field(/(?:^|\n)[ \t*]*(?:Nombre del (?:Ordenante|Originante|Originador|Remitente|Emisor)|Ordenante|Remitente|Originador|Enviad[oa] por):[ \t*]*([^\n]+)/i);
  if (!sender) sender = field(/Concepto:[ \t*]*LBTR\s+([^\n]+)/i);
  const fromBank = field(/Banco (?:Ordenante|Origen|Emisor|Remitente):[ \t*]*([^\n]+)/i);
  const ref = (flat.match(/No\.?\s*Referencia:\s*([A-Za-z0-9.\-]{4,40})/i) || [])[1] || '';
  const merchant = sender || ('Transferencia recibida' + (fromBank ? ' desde ' + fromBank : ''));
  return [{ amount: moneyNumber(amt[2]), currency: moneyCurrency(amt[1] || amt[3]), merchant: merchant.substring(0, 50),
    own: !!(sender && beneficiary && sameHolder(sender, beneficiary)), ref: ref ? 'IN:' + ref : '', context: 'incoming transfer' }];
}

/* ======================================================================
 * LAFISE online banking "Aviso de transferencia en banco local" — v1.1.63 (real sample; fixture with invented data)
 *   Cuenta de origen Titular: <HOLDER> … Cuenta destino Titular: <NAME> … Concepto: <text> Monto: 12,500.00 DOP
 *   … Resultado Estado: <status> Referencia: <n>
 * A failed one ("Estado: Error") never gets here: isDeclinedTransactionEmail filters it. To your own name, it's Exclude.
 * v1.1.148: and "Aviso de transferencia entre cuentas propias" (real sample): the same fields, the currency BEFORE the
 * amount ("Monto: USD 25.00") and, between currencies, "Tasa de cambio: 60.00". The amount was not found here, so it
 * was saved as "LAFISE Transfer (ref: …)" with no category.
 * ====================================================================== */
function extractLAFISELocalBankTransfer(text) {
  const flat = flatText(text);
  if (!/Aviso de transferencia/i.test(flat)) return [];
  const before = flat.match(/Monto:\s*(DOP|USD|EUR)\s*([\d,]+\.\d{2})(?!\d)/i);   // v1.1.148
  const amt = before ? [before[0], before[2], before[1]] : flat.match(/Monto:\s*([\d,]+\.\d{2})\s*(DOP|USD|EUR)\b/i);
  if (!amt) return [];
  const origin = ((flat.match(/Cuenta de origen\s+Titular:\s*(.+?)\s+N[úu]mero de cuenta:/i) || [])[1] || '').trim();
  const dest = ((flat.match(/Cuenta destino\s+Titular:\s*(.+?)\s+N[úu]mero de cuenta:/i) || [])[1] || '').trim();
  const concept = ((flat.match(/Concepto:\s*(.+?)\s+Monto:/i) || [])[1] || '').trim();
  const ref = (flat.match(/Referencia:\s*(\d{4,})/i) || [])[1];
  return [{ amount: parseFloat(amt[1].replace(/,/g, '')), currency: amt[2].toUpperCase(), merchant: (dest || 'Transferencia').substring(0, 50),
    context: concept ? 'Concepto: ' + concept : 'local bank transfer', own: !!(origin && dest && sameHolder(origin, dest)),
    ref: ref ? 'OUT:' + ref : '' }];
}

/** LAFISE transfers sent: the online-banking notice, or the app's "¡Transferencia exitosa!". */
function extractLAFISEAnyTransfer(text) {
  const notice = extractLAFISELocalBankTransfer(text);
  return notice.length ? notice : extractLAFISETransferTransactions(text);
}

/* ======================================================================
 * UBER RIDES — v1.1.67 (real LAFISE alerts and Uber receipts, Sept–Oct 2026; fixtures with invented data)
 * Uber authorizes an estimate on the card when a ride is requested. When the fare changes it authorizes the final
 * amount and the estimate is released; when the final fare is lower it may charge it with no new alert. A request
 * that never becomes a trip leaves an authorization too. The bank emails every authorization as a purchase, so a ride
 * was saved twice (estimate + final), or at the estimate, and the card statement shows only what Uber charged.
 * Uber's trip receipt ("Your <day> <time> trip with Uber") says what each card was charged and when the ride was
 * requested: the ride alerts around it are checked against it (matchRideReceipts) and the sheet is corrected
 * (reconcileRideReceipts, 04_sheetsWriter.gs). Uber Eats is charged once and is not touched.
 * ====================================================================== */
const RIDE_RECEIPT_QUERY = 'from:noreply@uber.com subject:"trip with Uber"';
const RIDE_RECEIPT_SUBJECT = /trip with Uber/i;
const RIDE_MERCHANT_RE = /\bUBER\s*\*?\s*(?:RIDES?|TRIP)\b|\bUBR\s*\*|PENDING\.UBER/i;
const RECEIPT_MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/**
 * The receipt's text → { requested: Date (the time printed at its top, the rider's local time), payments: [{ last4,
 * bank, currency, amount }] }, or null when it isn't a trip receipt. Only card payments whose bank (in parentheses,
 * "Mastercard ••••1234 (LAFISE)") is one the tracker reads; Uber Cash, cash and other cards are left out. Works on the
 * text by lines or flattened to one line. Pure — see tests/.
 */
function parseUberTripReceipt(text) {
  const flat = String(text || '').replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ');
  const when = /\b([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4}) ,? ?(\d{1,2}):(\d{2}) ?([AP])\.? ?M\b/i.exec(flat);
  if (!when || RECEIPT_MONTHS[when[1].toLowerCase()] === undefined) return null;
  const hour = Number(when[4]) % 12 + (/p/i.test(when[6]) ? 12 : 0);
  const requested = new Date(Number(when[3]), RECEIPT_MONTHS[when[1].toLowerCase()], Number(when[2]), hour, Number(when[5]));
  const payments = [];
  const re = /(?:•|\*){2,} ?(\d{4}) ?\(([^)]+)\) ?(RD\$|DOP|US\$|USD) ?([\d,]+\.\d{2})/gi;
  let m;
  while ((m = re.exec(flat)) !== null) {
    const label = m[2].toUpperCase().replace(/\s+/g, '');
    const bank = BANK_ORDER.find(b => label.indexOf(b) !== -1);
    if (bank) payments.push({ last4: m[1], bank: bank, currency: moneyCurrency(m[3]), amount: moneyNumber(m[4]) });
  }
  return { requested: requested, payments: payments };
}

/**
 * Ride alerts vs. trip receipts. alerts: [{ id, bank, currency, amount, at (ms, the alert email's time), state: ''
 * | 'charged' | 'hold' (settled by an earlier run) }]; receipts: [{ bank, currency, amount (that card's charge),
 * requested, sent (ms) }]. Returns { decisions: { id: { kind: 'charge' } | { kind: 'hold' } | { kind: 'adjust', amount,
 * was } }, unmatched: [ids] } — decisions only for alerts not settled yet. Pure — see tests/.
 *  1. the charge: an alert of the receipt's amount from the request (−2 min) to the receipt (+15 min), the one
 *     closest to the receipt (the final authorization comes with it);
 *  2. no alert of that amount: the ride's own authorization (the alert closest to the request) was charged at the
 *     receipt's amount — corrected;
 *  3. every other alert from 30 min before the request up to the charge: the estimate, or requests that never
 *     became a trip — holds.
 * An alert near no receipt is left as it is (unmatched): a missing receipt never removes a real charge.
 */
const RIDE_WINDOW = { beforeRequest: 2, afterReceipt: 15, attemptsBefore: 30 };   // minutes
function matchRideReceipts(alerts, receipts) {
  const M = 60000, used = {}, decisions = {};
  const seen = {};
  const list = receipts.filter(r => {   // Uber sends some receipts twice
    const k = r.bank + '|' + r.currency + '|' + Math.round(r.amount * 100) + '|' + r.requested;
    if (seen[k]) return false;
    seen[k] = true;
    return true;
  }).sort((a, b) => a.requested - b.requested);
  const fits = (a, r) => a.bank === r.bank && a.currency === r.currency &&
    a.at >= r.requested - RIDE_WINDOW.beforeRequest * M && a.at <= r.sent + RIDE_WINDOW.afterReceipt * M;
  const charge = [];
  list.forEach((r, i) => {
    let best = null;
    alerts.forEach(a => {
      if (used[a.id] || !fits(a, r) || Math.abs(a.amount - r.amount) >= 0.005) return;
      if (!best || Math.abs(a.at - r.sent) < Math.abs(best.at - r.sent)) best = a;
    });
    if (!best) return;
    used[best.id] = true;
    charge[i] = best;
    if (best.state !== 'charged') decisions[best.id] = { kind: 'charge' };
  });
  list.forEach((r, i) => {
    if (charge[i]) return;
    let best = null;
    alerts.forEach(a => {
      if (used[a.id] || a.state || !fits(a, r)) return;
      if (!best || Math.abs(a.at - r.requested) < Math.abs(best.at - r.requested)) best = a;
    });
    if (!best) return;
    used[best.id] = true;
    charge[i] = best;
    decisions[best.id] = { kind: 'adjust', amount: r.amount, was: best.amount };
  });
  list.forEach((r, i) => {
    if (!charge[i]) return;
    alerts.forEach(a => {
      if (used[a.id] || a.bank !== r.bank || a.currency !== r.currency ||
          a.at < r.requested - RIDE_WINDOW.attemptsBefore * M || a.at > charge[i].at) return;
      used[a.id] = true;
      if (a.state !== 'hold') decisions[a.id] = { kind: 'hold' };
    });
  });
  return { decisions: decisions, unmatched: alerts.filter(a => !a.state && !used[a.id]).map(a => a.id) };
}

// ====================================================================================================
// 04_sheetsWriter.gs
// ====================================================================================================

/**
 * SHEETS WRITER MODULE
 * Handles all Google Sheets database operations
 */

/**
 * v1.1.2: Transactions sheet column layout (0-indexed) — Currency was moved
 * from the end (was index 11) to right after Amount, per request. Every
 * function below that reads by fixed index was updated to match:
 *   0 Date | 1 Bank | 2 Merchant | 3 Amount | 4 Currency | 5 Category |
 *   6 Description | 7 Email Subject | 8 Timestamp | 9 IsCredit |
 *   10 IsCashback | 11 Type | 12 MessageId
 */
const TX_COL = {
  DATE: 0, BANK: 1, MERCHANT: 2, AMOUNT: 3, CURRENCY: 4, CATEGORY: 5,
  DESCRIPTION: 6, SUBJECT: 7, TIMESTAMP: 8, IS_CREDIT: 9, IS_CASHBACK: 10, TYPE: 11,
  MESSAGE_ID: 12,
  TX_REF: 13,  // v1.1.23: "<BANK>:<bank's own id>" when the email has one (hidden column N)
  AUTO_CATEGORY: 14   // v1.1.39: the category the tracker last set (hidden column O) — see recategorizeAllTransactions
};
const TX_NUM_COLS = TX_COL.AUTO_CATEGORY + 1;
// v1.1.39: stored when the tracker's own category is empty (a transfer with no rule), so "set to nothing" and
// "not recorded yet" (rows saved before v1.1.39) can be told apart
const AUTO_NONE = '(none)';

/**
 * v1.1.4: canonical sheet order, applied by ensureSheetOrder() below.
 * v1.1.5: swapped Raw_BDI before Raw_POPULAR, per request.
 * v1.1.7: added "Categories" at the end — a new managed reference sheet
 * (see buildOrRefreshCategoriesSheet()) documenting the current category
 * list, since a manually-maintained copy of this (e.g. one carried over
 * from the Excel workbook) has no way to stay in sync when the categorizer
 * changes in code.
 */
// v1.1.37: spending, then everything about investments together, then settings
const CANONICAL_SHEET_ORDER = [
  "Dashboard", "Cards", "Year", "Transactions", "Bank Transfers", "Incoming Transfers",   // v1.1.109: Cards
].concat(BANK_ORDER.map(b => 'Raw_' + b)).concat([   // v1.1.60: from the one list of banks
  "Unrecognized",
  "Holdings", "Investment Ledger", "Portfolio History",
  "Custom Rules", "Promotions", "Investment Accounts", "Configuration", "Categories"   // v1.1.101: Promotions
]);
// Settings tabs you rarely open; 📊 Tracker › Show / Hide Settings Tabs toggles them. Custom Rules isn't one of them:
// it's edited often, and the summary emails link to it (a hidden sheet can't be opened from a link).
const SETTINGS_TABS = ["Investment Accounts", "Configuration", "Categories"];

/**
 * v1.1.80 (requested): sheets that only keep data or settings and are rarely opened — the Raw_<BANK> sheets, Portfolio
 * History, Investment Accounts, Configuration and Categories — are hidden at the end of every recategorize. Hidden, they
 * are still read, rebuilt and styled as before; one shown by hand (🙈 Show / Hide Settings Tabs, the sheet list, or
 * opened from 📘 Start here) is hidden again by the next recategorize. Visible: Custom Rules (edited often; the emails
 * link to it) and the Investment Ledger (edited by hand at times; Holdings sends you there; its problem rows are marked
 * in it).
 */
// the settings tabs of 🙈 Show / Hide Settings Tabs, and Portfolio History (a literal: HISTORY_SHEET is defined in a
// file loaded after this one)
const AUTO_HIDDEN_SHEETS = SETTINGS_TABS.concat(['Portfolio History']);
function hideStorageSheets() {
  SpreadsheetApp.getActiveSpreadsheet().getSheets().forEach(sheet => {
    const name = sheet.getName();
    if ((name.indexOf('Raw_') !== 0 && AUTO_HIDDEN_SHEETS.indexOf(name) === -1) || sheet.isSheetHidden()) return;
    try { sheet.hideSheet(); } catch (error) { Logger.log('Could not hide ' + sheet.getName() + ': ' + error); }
  });
}

/** v1.1.37: hides the settings tabs, or shows them again if any is hidden. v1.1.80: they are also
 * hidden again by every recategorize (hideStorageSheets). */
function toggleSettingsTabs() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tabs = SETTINGS_TABS.map(n => ss.getSheetByName(n)).filter(Boolean);
  if (!tabs.length) return;
  const show = tabs.some(s => s.isSheetHidden());
  tabs.forEach(s => { if (show) s.showSheet(); else s.hideSheet(); });
  safeAlert(show ? "👁 Settings tabs shown again: " + tabs.map(s => s.getName()).join(", ")
    : "🙈 Settings tabs hidden: " + tabs.map(s => s.getName()).join(", ") + ".\nRun the same menu item to show them again.");
}

/**
 * v1.1.5: tab colors — every Raw_<BANK> sheet shares one common color.
 */
const TAB_COLORS = {
  "Dashboard": "#1F3864",
  "Cards": "#2E5395",                // v1.1.109
  "Year": "#4472C4",                 // v1.1.116
  "Transactions": "#0B8043",
  "Bank Transfers": "#E69138",
  "Custom Rules": "#8E63CE",
  "Promotions": "#C2185B",          // v1.1.101
  "Configuration": "#B7472A",
  "Categories": "#666666",
  "Holdings": "#0F766E",             // v1.1.29
  "Investment Ledger": "#0F766E",
  "Investment Accounts": "#0F766E",
  "Portfolio History": "#0F766E",     // v1.1.32
  "Unrecognized": "#C00000",         // v1.1.35
  "Incoming Transfers": "#38761D"    // v1.1.51
};
const RAW_BANK_TAB_COLOR = "#999999";

/**
 * v1.1.4: moves every sheet named in CANONICAL_SHEET_ORDER to that relative
 * position.
 * v1.1.5: BUG FIX — moving sheets via setActiveSheet()+moveActiveSheet()
 * leaves the LAST sheet processed (Configuration) active as a side effect,
 * which is why "Monitor by Date Range" was landing on Configuration instead
 * of Dashboard. Now captures the active sheet first and restores it after —
 * callers that want to land somewhere specific activate it themselves AFTER
 * calling this. Also applies tab colors.
 */
function ensureSheetOrder() {
  const timeLap = lapTimer('sheet order');   // v1.1.88
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const previousActive = ss.getActiveSheet();
  // v1.1.38: moving a tab means activating it, which can show a hidden one — remember which were hidden and hide them
  // again afterwards; and when the order is already right, move nothing
  const wanted = CANONICAL_SHEET_ORDER.filter(name => ss.getSheetByName(name));
  const current = ss.getSheets().map(s => s.getName()).filter(n => wanted.indexOf(n) !== -1);
  if (current.join('|') !== wanted.join('|')) {
    const hidden = ss.getSheets().filter(s => s.isSheetHidden());
    let pos = 1;
    wanted.forEach(name => {
      ss.setActiveSheet(ss.getSheetByName(name));
      ss.moveActiveSheet(pos);
      pos++;
    });
    hidden.forEach(s => { if (!s.isSheetHidden()) s.hideSheet(); });
    timeLap('move tabs');
  } else timeLap('order check');

  // v1.1.88: a color is written only when the tab doesn't have it (the 6 AM run of Nov 17 spent 6 s here writing every
  // tab's color again, with the tabs already in order). A color that can't be read is written, as before.
  let written = 0;
  ss.getSheets().forEach(sheet => {
    const name = sheet.getName();
    const color = TAB_COLORS[name] || (name.startsWith("Raw_") ? RAW_BANK_TAB_COLOR : null);
    if (!color) return;
    let current = '';
    try { current = String(sheet.getTabColor() || ''); } catch (error) { current = ''; }
    if (current.toUpperCase() === color.toUpperCase()) return;
    sheet.setTabColor(color);
    written++;
  });
  timeLap('tab colors (' + written + ' written)');

  if (previousActive && !previousActive.isSheetHidden()) ss.setActiveSheet(previousActive);
}

/**
 * v1.1.1: creates/returns a Raw_<BANK> sheet (Date | Type | Merchant/
 * Description | Category | Amount | Currency | Notes | Email Subject).
 * v1.1.3: Date column gets a date-only number format.
 * v1.1.4: headers translated to English.
 * v1.1.5: only Type=Transaction rows are ever written here now (see
 * saveTransaction() below).
 */
function getOrCreateRawBankSheet(bank) {
  const name = "Raw_" + bank;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(["Date", "Type", "Merchant / Description", "Category", "Amount", "Currency", "Notes", "Email Subject"]);
    sheet.getRange(1, 1, 1, 8).setFontWeight("bold");
    ensureRowCapacity(sheet, 2000); // v1.1.19: formats below cover 2,000 rows
    sheet.getRange(2, 1, 1999).setNumberFormat('yyyy-MM-dd');
    sheet.getRange(2, 5, 1999).setNumberFormat('#,##0.00');
    ensureAutoFilter(sheet, 8, 2000);
    sheet.setTabColor(RAW_BANK_TAB_COLOR);
  }
  return sheet;
}

/**
 * v1.1.28: Bank Transfers now shows each transfer's Category (column D) — the
 * sheet where you review transfers didn't show which ones still had none.
 */
const TRANSFERS_HEADERS = ["Date", "Bank", "Beneficiary / Description", "Category", "Amount", "Currency", "Email Subject", "Id"];   // v1.1.39: Id (hidden)

/**
 * v1.1.2: dedicated sheet for Type = "Transfer" rows.
 * v1.1.4: renamed "Transferencias" → "Bank Transfers", English headers.
 */
/** v1.1.51: money received — same layout as Bank Transfers (amounts shown as received, positive). */
const INCOMING_SHEET = 'Incoming Transfers';

function getOrCreateTransfersSheet(name) {
  name = name || "Bank Transfers";
  let sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) {
    sheet = SpreadsheetApp.getActiveSpreadsheet().insertSheet(name);
    sheet.appendRow(TRANSFERS_HEADERS);
    sheet.getRange(1, 1, 1, TRANSFERS_HEADERS.length).setFontWeight("bold");
    sheet.hideColumns(TRANSFERS_HEADERS.length);   // v1.1.39: Id — internal, matches your edits back to Transactions
    ensureRowCapacity(sheet, 2000); // v1.1.19: formats below cover 2,000 rows
    sheet.getRange(2, 1, 1999).setNumberFormat('yyyy-MM-dd');
    sheet.getRange(2, 5, 1999).setNumberFormat('#,##0.00');
    ensureAutoFilter(sheet, TRANSFERS_HEADERS.length, 2000);
    sheet.setTabColor(TAB_COLORS[name] || TAB_COLORS["Bank Transfers"]);
  }
  return sheet;
}
/**
 * v1.1.24: widens each visible column to fit its content, never narrower
 * than it is now (so a width you set by hand is kept) and never wider than
 * `max`. autoResizeColumns() fits text tightly, so `pad` leaves room for the
 * filter button in the header. Hidden columns are left alone.
 */
// v1.1.80: the sheets whose styling sets every column back to a base width on every run (styleLedgerSheet,
// styleHistorySheet, styleAccountsSheet): they get the fitted widths back after it. A test checks this list against
// what the styling does.
function widthsResetByStyle() { return [INVESTMENT_LEDGER_SHEET, HISTORY_SHEET, INVESTMENT_ACCOUNTS_SHEET]; }

function autoFitColumns(sheet, options) {
  const o = Object.assign({ min: 60, max: 420, pad: 24 }, options || {});
  const lastCol = sheet.getLastColumn();
  const lastRow = sheet.getLastRow();
  if (lastCol < 1 || lastRow < 1) return;
  // v1.1.80: only when needed, and decided without asking Sheets for each column. Manual Recategorizes of Nov 4:
  // "column widths" 55 s column by column, the same in one pass per sheet, and still 44 s when no sheet needed a fit —
  // reading every column's width and whether it is hidden (some 300 calls) was the cost, not the fit. Now one read of
  // the sheet's text decides: it is fitted only when a column's longest text grew or the sheet is a new one (another
  // id: made again). What the last fit saw is kept in the script properties (COLUMN_FIT:<sheet>). A width you set by
  // hand is kept (never reduced when fitting, untouched otherwise).
  const text = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  const lens = [];
  for (let c = 1; c <= lastCol; c++) lens[c] = 0;
  text.forEach(r => { for (let c = 1; c <= lastCol; c++) { const n = String(r[c - 1]).length; if (n > lens[c]) lens[c] = n; } });
  const props = PropertiesService.getScriptProperties();
  const key = 'COLUMN_FIT:' + sheet.getName();
  let last = null;
  try { last = JSON.parse(props.getProperty(key) || 'null'); } catch (error) { last = null; }
  const known = last && last.id === sheet.getSheetId() && last.cols;
  const grown = known ? lens.findIndex((n, c) => c >= 1 && !(last.cols[c] && n <= last.cols[c].len)) : -1;
  if (known && grown === -1) {
    // nothing wider: only a sheet whose styling just set its base widths gets the fitted ones back (writes, no reads)
    if (STYLED_NOT_FITTED[sheet.getName()]) {   // v1.1.173: only when this run styled it
      Object.keys(last.cols).forEach(c => { if (last.cols[c].width) sheet.setColumnWidth(Number(c), last.cols[c].width); });
    }
    return;
  }
  Logger.log('↔ Column widths fitted: ' + sheet.getName() + ' (' + (!last ? 'first fit' : !known ? 'a new sheet' : 'longer text') + ')');
  // in one pass: every width read first, one fit per run of visible columns, then every width set — each read after a
  // write makes Sheets apply the pending changes
  const cols = [];
  for (let c = 1; c <= lastCol; c++) if (!sheet.isColumnHiddenByUser(c)) cols.push({ c: c, before: sheet.getColumnWidth(c) });
  for (let i = 0; i < cols.length;) {
    let j = i;
    while (j + 1 < cols.length && cols[j + 1].c === cols[j].c + 1) j++;
    sheet.autoResizeColumns(cols[i].c, cols[j].c - cols[i].c + 1);
    i = j + 1;
  }
  cols.forEach(x => { x.fitted = sheet.getColumnWidth(x.c) + o.pad; });
  const seen = { id: sheet.getSheetId(), cols: {} };
  for (let c = 1; c <= lastCol; c++) seen.cols[c] = { len: lens[c] };   // hidden columns too: no width of theirs is set
  // the cap only limits automatic growth — a width you set by hand is never reduced
  cols.forEach(x => {
    const width = Math.max(x.before, Math.min(o.max, Math.max(o.min, x.fitted)));
    sheet.setColumnWidth(x.c, width);
    seen.cols[x.c].width = width;
  });
  try { props.setProperty(key, JSON.stringify(seen)); } catch (error) { /* only saves time next run */ }
}

/**
 * v1.1.28: LOOK OF THE DATA SHEETS. Colours come from conditional formatting,
 * not from painting cells, so they follow the data: recategorize a row and its
 * chip changes; add rows and they're styled already. Each run replaces the
 * rules on these tracker-managed sheets, so it's safe to repeat.
 *   · header: navy, white, frozen
 *   · Category: a coloured chip per category (DEFAULT_CATEGORIES colours)
 *   · rows needing attention: transfers with no category (amber), rows whose
 *     merchant couldn't be read or reversals without their purchase (red)
 *   · negative amounts (reversals, refunds): green
 *   · alternate rows: a faint stripe
 */
const SHEET_THEME = {
  headerBg: '#1F3864', headerFg: '#FFFFFF', stripe: '#F7F9FC', attention: '#FDBA74', problem: '#FCA5A5',   // v1.1.37: were #FFF4D6 and #FDECEC, ΔE 7 and 6 from chips (tested)
  refund: '#2E7D32', keyBg: '#F3F6FB', keyFg: '#374151', example: '#9CA3AF'
};
const TYPE_COLORS = { 'Transfer': ['#E0F2F1', '#00695C'], 'Card Payment': ['#F3F4F6', '#4B5563'] };   // WCAG AA (was 4.39:1)

/** Which column holds what (1-based) in each tracker data sheet; null for other sheets. */
function dataSheetLayout(name) {
  if (name === TRANSACTIONS_SHEET) {
    return { cols: TX_NUM_COLS, merchant: TX_COL.MERCHANT + 1, category: TX_COL.CATEGORY + 1, amount: TX_COL.AMOUNT + 1,
      currency: TX_COL.CURRENCY + 1, type: TX_COL.TYPE + 1, transfersOnlyWhenType: true };
  }
  if (name === 'Bank Transfers' || name === INCOMING_SHEET) return { cols: TRANSFERS_HEADERS.length, merchant: 3, category: 4, amount: 5, currency: 6, allTransfers: true };
  if (name.indexOf('Raw_') === 0) return { cols: 8, merchant: 3, category: 4, amount: 5, currency: 6, type: 2 };
  return null;
}

const colLetter = n => String.fromCharCode(64 + n);   // data sheets stay within A..Z
const quoteForFormula = text => '"' + String(text).replace(/"/g, '""') + '"';

function styleHeader(sheet, cols) {
  sheet.getRange(1, 1, 1, cols).setBackground(SHEET_THEME.headerBg).setFontColor(SHEET_THEME.headerFg)
    .setFontWeight('bold').setVerticalAlignment('middle');
  sheet.setRowHeight(1, 28);
  sheet.setFrozenRows(1);
}

/** The conditional-format rules of one data sheet, highest priority first (Sheets applies the first match). Pure. */
function dataSheetRules(sheet, L, palette) {
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  const col = c => sheet.getRange(2, c, rows, 1);
  const all = sheet.getRange(2, 1, rows, L.cols);
  const M = '$' + colLetter(L.merchant) + '2', C = '$' + colLetter(L.category) + '2';
  const rules = [];
  const rule = () => SpreadsheetApp.newConditionalFormatRule();
  // rows to fix: unreadable merchant / reversal whose purchase wasn't found
  rules.push(rule().whenFormulaSatisfied('=OR(' + M + '=' + quoteForFormula(GARBLED_PLACEHOLDER) + ',' + M + '=' +
    quoteForFormula(REVERSAL_UNMATCHED) + ')').setBackground(SHEET_THEME.problem).setRanges([all]).build());
  // transfers still without a category (not counted as spending until they get one)
  const noCategory = L.allTransfers ? '=AND($A2<>"",' + C + '="")'
    : L.transfersOnlyWhenType ? '=AND($A2<>"",$' + colLetter(L.type) + '2="Transfer",' + C + '="")' : null;
  if (noCategory) rules.push(rule().whenFormulaSatisfied(noCategory).setBackground(SHEET_THEME.attention).setRanges([all]).build());
  palette.forEach(p => rules.push(rule().whenTextEqualTo(p.name).setBackground(p.bg).setFontColor(p.fg)
    .setRanges([col(L.category)]).build()));
  rules.push(rule().whenTextEqualTo(SPLIT_CATEGORY).setBackground(SPLIT_COLOR[0]).setFontColor(SPLIT_COLOR[1])   // v1.1.80
    .setRanges([col(L.category)]).build());
  if (L.type && L.transfersOnlyWhenType) {
    Object.keys(TYPE_COLORS).forEach(t => rules.push(rule().whenTextEqualTo(t).setBackground(TYPE_COLORS[t][0])
      .setFontColor(TYPE_COLORS[t][1]).setRanges([col(L.type)]).build()));
  }
  rules.push(rule().whenNumberLessThan(0).setFontColor(SHEET_THEME.refund).setRanges([col(L.amount)]).build());
  rules.push(rule().whenFormulaSatisfied('=AND($A2<>"",ISEVEN(ROW()))').setBackground(SHEET_THEME.stripe).setRanges([all]).build());
  return rules;
}

function styleDataSheet(sheet, L, palette) {
  styleHeader(sheet, L.cols);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  // the whole column, so rows typed by hand or saved by older versions look the same as new ones
  sheet.getRange(2, 1, rows, 1).setNumberFormat('yyyy-MM-dd');
  sheet.getRange(2, L.amount, rows, 1).setNumberFormat('#,##0.00').setHorizontalAlignment('right');
  sheet.getRange(2, L.currency, rows, 1).setHorizontalAlignment('center');
  if (L.type) sheet.getRange(2, L.type, rows, 1).setHorizontalAlignment('center');
  sheet.setConditionalFormatRules(dataSheetRules(sheet, L, palette));
}

/** Custom Rules: category chips + a dropdown of every category (typing a new name still works). */
function styleCustomRulesSheet(sheet, palette) {
  styleHeader(sheet, 4);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  const cat = sheet.getRange(2, 2, rows, 1);
  cat.setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(palette.map(p => p.name), true).setAllowInvalid(true)
    .setHelpText('Pick a category — or type a new name to create your own. "Exclude" leaves matches out of every total; ' +
      '"Investments & savings" too, for money you put aside.')
    .build());
  const rules = [SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=LEFT($A2,8)="(example"')
    .setFontColor(SHEET_THEME.example).setItalic(true).setRanges([sheet.getRange(2, 1, rows, 4)]).build()];
  palette.forEach(p => rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(p.name)
    .setBackground(p.bg).setFontColor(p.fg).setRanges([cat]).build()));
  sheet.setConditionalFormatRules(rules);
}

function styleConfigurationSheet(sheet) {
  styleHeader(sheet, 2);
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, 1).setBackground(SHEET_THEME.keyBg).setFontColor(SHEET_THEME.keyFg).setFontWeight('bold');
  if (last > 1) sheet.getRange(2, 2, last - 1, 1).setHorizontalAlignment('left');   // numbers and text line up
  sheet.getRange(1, 1).setNote('Written by 📊 Tracker › Setup Wizard — change your settings there.');
}

/**
 * v1.1.173 (the 6:57 AM run of Dec 18 took 299 s of the 360 allowed, 66 of them styling sheets where nothing had changed):
 * a sheet is styled again only when something its look depends on did — the version, the sheet (made again), its size, its
 * last row (rows typed or pasted) or the categories' colors. What each was styled for is kept in the script properties.
 * Portfolio History's last row doesn't count: only the tracker writes it, every day. Recategorize from the menu styles
 * everything (`force`), so a look changed by hand has a way back.
 */
const SHEET_STYLES_PROPERTY = 'SHEET_STYLES';
// styled by this run, its fitted widths not back yet (widthsResetByStyle): recorded once they are, so that a run cut off in
// between doesn't leave the base widths for good
let STYLED_NOT_FITTED = {};
function readSheetStyles() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(SHEET_STYLES_PROPERTY) || '{}') || {}; } catch (error) { return {}; }
}
function rememberSheetStyle(name, signature) {
  try {
    const all = readSheetStyles();
    all[name] = signature;
    PropertiesService.getScriptProperties().setProperty(SHEET_STYLES_PROPERTY, JSON.stringify(all));
  } catch (error) { /* only saves time next run */ }
}
/** v1.1.174: a sheet cleared whole (clear() takes its look too) is styled again by the next run. */
function forgetSheetStyle(name) {
  STYLED_NOT_FITTED[name] = undefined;
  rememberSheetStyle(name, '');
}
/** A short number for a text (the palette), to tell whether it changed. Pure. */
function textHash(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return h;
}
/** Runs `style(sheet)` unless the sheet was already styled for what it is now. → whether it ran. `known`: readSheetStyles(). */
function styleIfChanged(sheet, style, opts) {
  opts = opts || {};
  const name = sheet.getName();
  const signature = [SCRIPT_VERSION, sheet.getSheetId(), sheet.getMaxRows(), name === HISTORY_SHEET ? '' : sheet.getLastRow(), opts.extra || ''].join('|');
  if (STYLED_NOT_FITTED[name] === signature) return false;   // by this same run
  if (!opts.force && (opts.known || readSheetStyles())[name] === signature) return false;
  style(sheet);
  if (widthsResetByStyle().indexOf(name) !== -1) STYLED_NOT_FITTED[name] = signature; else rememberSheetStyle(name, signature);
  return true;
}
/** Unrecognized: its Subject column fits its text (v1.1.152), so a longer one styles it again. */
function styleUnrecognizedIfChanged(sheet, opts) {
  const last = sheet.getLastRow();
  const longest = last > 1 ? Math.max.apply(null, sheet.getRange(2, 3, last - 1, 1).getValues().map(r => String(r[0]).length)) : 0;
  return styleIfChanged(sheet, styleUnrecognizedSheet, Object.assign({}, opts, { extra: longest }));
}

/** v1.1.28: styles every tracker sheet except the Dashboard (built by its own code). v1.1.173: the ones that changed, or all (`force`). */
function styleTrackerSheets(force) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const config = getConfig();
  const palette = categoryPalette(config && config.email ? getCustomCategoryNames(config.email) : []);
  const opts = { force: !!force, known: readSheetStyles() }, colors = Object.assign({ extra: textHash(JSON.stringify(palette)) }, opts);
  const styled = [];
  ss.getSheets().forEach(sheet => {
    const name = sheet.getName();
    try {
      const layout = dataSheetLayout(name);
      const ran = layout ? styleIfChanged(sheet, s => styleDataSheet(s, layout, palette), colors)
        : name === CUSTOM_RULES_SHEET ? styleIfChanged(sheet, s => styleCustomRulesSheet(s, palette), colors)
        : name === CONFIG_SHEET ? styleIfChanged(sheet, styleConfigurationSheet, opts)
        : name === INVESTMENT_LEDGER_SHEET ? styleIfChanged(sheet, styleLedgerSheet, opts)                 // v1.1.29
        : name === INVESTMENT_ACCOUNTS_SHEET ? styleIfChanged(sheet, styleAccountsSheet, opts)   // v1.1.34
        : name === HISTORY_SHEET ? styleIfChanged(sheet, styleHistorySheet, opts)
        : name === UNRECOGNIZED_SHEET ? styleUnrecognizedIfChanged(sheet, opts) : false;           // v1.1.35
      if (ran) styled.push(name);
    } catch (error) {
      Logger.log("Could not style " + name + ": " + error);
    }
  });
  Logger.log('🎨 Styled: ' + (styled.join(', ') || 'none, nothing changed'));   // v1.1.173
}

/** v1.1.28: style, then fit the columns — run after each recategorize and each Dashboard build. */
function formatDataSheets() {
  const timeLap = lapTimer('data sheets');   // v1.1.172: 39 s of a Refresh Investments had no line in the log
  styleTrackerSheets();
  timeLap('styles');
  autoFitDataSheets();
  timeLap('column widths');
}

/** v1.1.24: every data sheet — run after each recategorize and each Dashboard build. */
function autoFitDataSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.getSheets().forEach(sheet => {
    const name = sheet.getName();
    const isData = name === TRANSACTIONS_SHEET || name === 'Bank Transfers' || name === INCOMING_SHEET || name.indexOf('Raw_') === 0 ||   // v1.1.53: Incoming
      name === CUSTOM_RULES_SHEET || name === CONFIG_SHEET || name === INVESTMENT_LEDGER_SHEET || name === INVESTMENT_ACCOUNTS_SHEET ||
      name === HISTORY_SHEET;
    if (!isData) return;
    try {
      autoFitColumns(sheet);
      if (STYLED_NOT_FITTED[name]) { rememberSheetStyle(name, STYLED_NOT_FITTED[name]); delete STYLED_NOT_FITTED[name]; }   // v1.1.173
    } catch (error) { Logger.log("Could not fit columns on " + name + ": " + error); }
  });
}

/**
 * v1.1.19: grows a sheet so rows 1..`rows` exist — a range past the sheet's
 * last row throws, so every bulk write/format calls this first.
 */
function ensureRowCapacity(sheet, rows) {
  const max = sheet.getMaxRows();
  if (rows > max) sheet.insertRowsAfter(max, rows - max);
}

/** v1.1.124: the same for columns (the wide Holdings goes to AD; a new sheet has 26). */
function ensureColumnCapacity(sheet, cols) {
  const max = sheet.getMaxColumns();
  if (cols > max) sheet.insertColumnsAfter(max, cols - max);
}

/** v1.1.124: a column's letters — past Z too (27 → AA). String.fromCharCode(64 + c) stops at Z. */
function columnLetter(c) {
  let s = '';
  for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}

/**
 * Keeps an auto-filter over the data (v1.1.5).
 * v1.1.19: filters were created once over 2,000 rows and never grew, so rows
 * past 2,000 fell outside the filter. When the data outgrows the filter's
 * range, the filter is recreated over a larger range and every column's
 * current filter criteria is re-applied (nothing the user had set is lost).
 */
function ensureAutoFilter(sheet, numCols, numRows) {
  try {
    const lastRow = sheet.getLastRow();
    const filter = sheet.getFilter();
    if (filter) {
      const r = filter.getRange();
      if (r.getLastRow() >= lastRow && r.getNumColumns() >= numCols) return;
      const criteria = {};
      for (let c = r.getColumn(); c <= r.getLastColumn(); c++) {
        const cr = filter.getColumnFilterCriteria(c);
        if (cr) criteria[c] = typeof cr.copy === 'function' ? cr.copy().build() : cr; // detach from the old filter
      }
      filter.remove();
      const rows = Math.max(numRows || 2000, lastRow + 500);
      const cols = Math.max(numCols, r.getNumColumns());
      ensureRowCapacity(sheet, rows);
      const nf = sheet.getRange(1, 1, rows, cols).createFilter();
      Object.keys(criteria).forEach(c => nf.setColumnFilterCriteria(Number(c), criteria[c]));
      return;
    }
    const rows = Math.max(numRows || 2000, lastRow, 2);
    ensureRowCapacity(sheet, rows);
    sheet.getRange(1, 1, rows, numCols).createFilter();
  } catch (error) {
    Logger.log("Could not set filter on " + sheet.getName() + ": " + error);
  }
}


/**
 * v1.1.5: sorts a data sheet by its Date column, most recent first, leaving
 * the header row untouched.
 */
function sortSheetByDateDesc(sheet, dateCol1Based) {
  try {
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow < 3 || lastCol < 1) return;
    sheet.getRange(2, 1, lastRow - 1, lastCol).sort({ column: dateCol1Based, ascending: false });
  } catch (error) {
    Logger.log("Could not sort " + sheet.getName() + ": " + error);
  }
}

/**
 * v1.1.5: sorts every data sheet the monitor writes to.
 */
function sortAllDataSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tx = ss.getSheetByName(TRANSACTIONS_SHEET);
  if (tx) sortSheetByDateDesc(tx, TX_COL.DATE + 1);
  const bt = ss.getSheetByName("Bank Transfers");
  if (bt) sortSheetByDateDesc(bt, 1);
  const inc = ss.getSheetByName(INCOMING_SHEET);   // v1.1.53
  if (inc) sortSheetByDateDesc(inc, 1);
  ss.getSheets().forEach(sheet => {
    if (sheet.getName().startsWith("Raw_")) sortSheetByDateDesc(sheet, 1);
  });
}
/**
 * Normalizes any stored date shape (Date, legacy "d/m/yyyy" text, ISO text)
 * to 'yyyy-MM-dd' for comparisons (v1.1.5). Unchanged in v1.1.19.
 */
/**
 * v1.1.91: the day of a Date, remembered for the rest of the execution. Reported: the daily summary of Nov 22 took
 * 270 s (64 s reading the investments, 151 s the brief, 51 s the build; Coinbase 0 s) where by hand it had taken 24 s.
 * Every row of Transactions, Portfolio History and the Investment Ledger went through here on each pass, and each one
 * was two calls to Apps Script (Session.getScriptTimeZone and Utilities.formatDate): ~23,000 calls with a history of
 * 80 days. Their cost varies from one morning to the next; the work did not. The time zone is read once, and each
 * instant formatted once (the history's rows of a day share one instant; Transactions repeats its days).
 */
let DATE_KEY_TZ = null;
let DATE_KEY_CACHE = {};
function scriptTimeZoneOnce() {
  if (DATE_KEY_TZ === null) DATE_KEY_TZ = Session.getScriptTimeZone();
  return DATE_KEY_TZ;
}
function formatDayKey(date) {
  const t = date.getTime();
  if (isNaN(t)) return Utilities.formatDate(date, scriptTimeZoneOnce(), 'yyyy-MM-dd');
  if (!(t in DATE_KEY_CACHE)) DATE_KEY_CACHE[t] = Utilities.formatDate(date, scriptTimeZoneOnce(), 'yyyy-MM-dd');
  return DATE_KEY_CACHE[t];
}

function normalizeDateForCompare(value) {
  if (value instanceof Date) {
    return formatDayKey(value);
  }
  const str = String(value);
  // v1.1.58: a yyyy-mm-dd text IS the day. new Date('2026-08-28') is midnight UTC — the 27th in Santo Domingo (UTC−4) —
  // so a date typed as text came out a day early
  const iso = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
  const legacy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (legacy) {
    const day = legacy[1].padStart(2, '0');
    const month = legacy[2].padStart(2, '0');
    return `${legacy[3]}-${month}-${day}`;
  }
  const d = new Date(value);
  if (!isNaN(d.getTime())) {
    return formatDayKey(d);
  }
  return str;
}

/**
 * SAVE PATH — v1.1.19 (E1) rewrite.
 * Before: for EACH transaction, isDuplicate() re-read the whole
 * Transactions sheet and saveTransaction() made ~7 more calls (appendRow,
 * two formats, a filter check, plus an append to Raw_<BANK>/Bank Transfers
 * that rebuildDerivedSheets() overwrote moments later anyway). A 300-email
 * backlog meant 300 full-sheet reads — the main reason long runs hit the
 * 6-minute ceiling. Now: one read, an in-memory index, one setValues().
 * Duplicate rules are unchanged from v1.1.13:
 *  - same messageId (Gmail id + item index) → duplicate;
 *  - a LEGACY row saved before MessageId existed, with the same date + bank
 *    + amount → duplicate (the only way to recognize those rows).
 * buildExistingIndex / selectNewTransactions / transactionToRow make no
 * Sheets calls, so tests/ can exercise them directly.
 */
function legacyKey(date, bank, amount) {
  return normalizeDateForCompare(date) + '|' + bank + '|' + Math.round(Number(amount) * 100);
}

/**
 * v1.1.66: a transfer received can arrive twice — its email (BANESCO since v1.1.62) and the monthly statement, which
 * lists every credit (v1.1.55). Their references differ, so both were saved and the money counted twice. A statement
 * credit and a notified one (an email, or a row typed by hand) of the same bank, currency and amount, at most
 * STATEMENT_MATCH_DAYS apart, are the same money: the one saved first stays. The days differ: the email is dated when
 * it arrives, the statement on the day the bank posts it (a Friday-evening transfer posts on Monday). Each credit
 * pairs once, so two equal transfers with only one notified still save the other.
 */
const STATEMENT_MATCH_DAYS = 5;
function isStatementRef(ref) { return /:STMT:/.test(String(ref || '')); }
function incomingKey(bank, currency, amount) {
  return String(bank) + '|' + (currency || 'DOP') + '|' + Math.round(Math.abs(Number(amount)) * 100);
}
function dayNumber(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalizeDateForCompare(date));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000 : NaN;
}
/** The closest unpaired credit of the other kind (statement ↔ notified) for this one, or null. */
function findIncomingPair(index, key, day, statement) {
  return findStatementPair(index.incoming, key, day, statement);
}
/**
 * v1.1.80: the same for money SENT — a BANESCO statement debit ("…:STMT:OUT:…") and a notified one (its email, or a row
 * typed in Bank Transfers) of the same bank, currency and amount, at most STATEMENT_MATCH_DAYS apart. A card payment
 * counts as sent, too: typed by hand it is a Transfer, in the statement a Card Payment.
 */
const OUTGOING_PAIR_TYPES = { 'Transfer': true, 'Card Payment': true };
function isStatementOutRef(ref) { return /:STMT:OUT:/.test(String(ref || '')); }
function isOutgoingPairRow(type, amount, ref) {
  return !!OUTGOING_PAIR_TYPES[type || ''] && Number(amount) > 0 && (isStatementOutRef(ref) || !isStatementRef(ref));
}
function findStatementPair(lists, key, day, statement) {
  let best = null;
  ((lists || {})[key] || []).forEach(e => {
    if (e.paired || e.statement === statement || !(Math.abs(e.day - day) <= STATEMENT_MATCH_DAYS)) return;
    if (!best || Math.abs(e.day - day) < Math.abs(best.day - day)) best = e;
  });
  return best;
}

/**
 * v1.1.72: a card statement (QIK) lists every purchase, most already saved from their alerts. A statement row and a
 * notified one (an alert, or a row typed by hand) of the same bank, Type and sign, at most CARD_STATEMENT_MATCH_DAYS
 * apart, are the same money when amount and currency are equal — or, for a purchase abroad (the alert in USD, the
 * statement in RD$), when the merchant's first word is. An alert dated after the statement's cut (plus a day) can't be
 * in it. The statement is read again every run: its rows are recognized by their reference first, and the alert a row
 * paired with stays free for it, so pairs are not rebuilt from the sheet (v1.1.66 did, for copies saved before then).
 * An Uber hold (v1.1.67) was never charged: the statement doesn't list it, so it pairs with nothing.
 */
const CARD_STATEMENT_MATCH_DAYS = 3;
const CARD_PAIR_TYPES = { 'Transaction': true, 'Card Payment': true, 'Cashback': true };
function cardPairKey(bank, type, amount) { return String(bank) + '|' + type + '|' + (Number(amount) < 0 ? '-' : '+'); }
function cardPairEntry(date, currency, amount, merchant, ref) {
  const cut = /:STMT:(\d{4})(\d{2})(\d{2}):/.exec(String(ref || ''));
  return { day: dayNumber(date), currency: currency || 'DOP', cents: Math.round(Math.abs(Number(amount)) * 100),
    // v1.1.85: a savings statement's debit ("Pago Tdc", :STMT:OUT:) is the notice of a card payment, not a card statement's row
    word: normalizedWords(merchant).find(w => w.length >= 3) || '', statement: isStatementRef(ref) && !isStatementOutRef(ref),
    cut: cut ? Date.UTC(Number(cut[1]), Number(cut[2]) - 1, Number(cut[3])) / 86400000 : NaN, paired: false };
}
function addCardEntry(index, key, entry) {
  const lists = index.card[key] = index.card[key] || { statement: [], notified: [] };
  lists[entry.statement ? 'statement' : 'notified'].push(entry);
}
/** The closest unpaired row of the other kind (statement ↔ notified) for this one — same amount first — or null. */
function findCardPair(index, key, e) {
  const lists = index.card[key];
  let best = null, bestScore = Infinity;
  ((lists && lists[e.statement ? 'notified' : 'statement']) || []).forEach(o => {
    if (o.paired || !(Math.abs(o.day - e.day) <= CARD_STATEMENT_MATCH_DAYS)) return;
    if (!((e.statement ? o : e).day <= (e.statement ? e : o).cut + 1)) return;
    const same = o.currency === e.currency && o.cents === e.cents;
    if (!same && !(o.currency !== e.currency && e.word && o.word === e.word)) return;
    const score = (same ? 0 : 100) + Math.abs(o.day - e.day);
    if (score < bestScore) { best = o; bestScore = score; }
  });
  return best;
}

function buildExistingIndex(values) {
  const messageIds = new Set();
  const legacyKeys = new Set();
  const refs = new Set();
  const incoming = {};
  const outgoing = {};   // v1.1.80
  const card = {};
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const id = row[TX_COL.MESSAGE_ID];
    if (id) messageIds.add(String(id));
    else legacyKeys.add(legacyKey(row[TX_COL.DATE], row[TX_COL.BANK], row[TX_COL.AMOUNT]));
    if (row[TX_COL.TX_REF]) refs.add(String(row[TX_COL.TX_REF]));
    if (isSplitPart(id)) continue;   // v1.1.80: a part of a split row is never a notice — the row it splits is
    if (row[TX_COL.TYPE] === 'Incoming' && row[TX_COL.DATE]) {
      const key = incomingKey(row[TX_COL.BANK], row[TX_COL.CURRENCY], row[TX_COL.AMOUNT]);
      (incoming[key] = incoming[key] || []).push({ day: dayNumber(row[TX_COL.DATE]), statement: isStatementRef(row[TX_COL.TX_REF]), paired: false });
    }
    const type = row[TX_COL.TYPE] || 'Transaction';
    if (row[TX_COL.DATE] && isOutgoingPairRow(type, row[TX_COL.AMOUNT], row[TX_COL.TX_REF])) {   // v1.1.80
      const key = incomingKey(row[TX_COL.BANK], row[TX_COL.CURRENCY], row[TX_COL.AMOUNT]);
      (outgoing[key] = outgoing[key] || []).push({ day: dayNumber(row[TX_COL.DATE]), statement: isStatementOutRef(row[TX_COL.TX_REF]), paired: false });
    }
    if (CARD_PAIR_TYPES[type] && row[TX_COL.DATE] && !String(row[TX_COL.DESCRIPTION] || '').endsWith(RIDE_HOLD_SUFFIX)) {
      const entry = cardPairEntry(row[TX_COL.DATE], row[TX_COL.CURRENCY], row[TX_COL.AMOUNT], row[TX_COL.MERCHANT], row[TX_COL.TX_REF]);
      addCardEntry({ card: card }, cardPairKey(row[TX_COL.BANK], type, row[TX_COL.AMOUNT]), entry);
    }
  }
  const index = { messageIds: messageIds, legacyKeys: legacyKeys, refs: refs, incoming: incoming, outgoing: outgoing, card: card };
  // both copies saved before v1.1.66: paired now, so neither is taken as the copy of a later credit
  Object.keys(incoming).forEach(key => incoming[key].forEach(e => {
    if (!e.statement || e.paired) return;
    const other = findIncomingPair(index, key, e.day, true);
    if (other) { e.paired = true; other.paired = true; }
  }));
  // v1.1.80: the same for debits — a statement debit saved next to its notice (e.g. both typed and read) pairs here
  Object.keys(outgoing).forEach(key => outgoing[key].forEach(e => {
    if (!e.statement || e.paired) return;
    const other = findStatementPair(outgoing, key, e.day, true);   // the notice of this statement debit
    if (other) { e.paired = true; other.paired = true; }
  }));
  return index;
}

function selectNewTransactions(transactions, index) {
  const fresh = [];
  let duplicates = 0;
  if (!index.incoming) index.incoming = {};
  if (!index.outgoing) index.outgoing = {};   // v1.1.80
  if (!index.card) index.card = {};
  for (const t of transactions) {
    const id = t.messageId ? String(t.messageId) : '';
    const key = legacyKey(t.date, t.bank, t.amount);
    const ref = t.txRef ? String(t.txRef) : '';
    // v1.1.23: the bank's own transaction id wins — the same BANESCO transfer notice
    // arrived twice (identical content, two Gmail messages, so two message ids).
    if ((id && index.messageIds.has(id)) || index.legacyKeys.has(key) || (ref && index.refs.has(ref))) {
      duplicates++;
      continue;
    }
    if (t.type === 'Incoming') {   // v1.1.66: the same transfer received, from its email and from the statement
      const inKey = incomingKey(t.bank, t.currency, t.amount), day = dayNumber(t.date), statement = isStatementRef(ref);
      const pair = findIncomingPair(index, inKey, day, statement);
      if (pair) {
        pair.paired = true;
        duplicates++;
        Logger.log('Already saved from ' + (statement ? 'its notice' : 'the statement') + ': ' + t.bank + ' ' + (t.currency || 'DOP') + ' ' +
          Math.abs(Number(t.amount)).toFixed(2) + ' received ' + normalizeDateForCompare(t.date) + ' — not saved twice');
        continue;
      }
      (index.incoming[inKey] = index.incoming[inKey] || []).push({ day: day, statement: statement, paired: false });
    }
    if (isOutgoingPairRow(t.type, t.amount, ref)) {   // v1.1.80: a statement debit and its notice (email, typed row)
      const oKey = incomingKey(t.bank, t.currency, t.amount), day = dayNumber(t.date), statement = isStatementOutRef(ref);
      const pair = findStatementPair(index.outgoing, oKey, day, statement);
      if (pair) {
        pair.paired = true;
        duplicates++;
        Logger.log('Already saved from ' + (statement ? 'its notice' : 'the statement') + ': ' + t.bank + ' ' + (t.currency || 'DOP') + ' ' +
          Number(t.amount).toFixed(2) + ' sent ' + normalizeDateForCompare(t.date) + ' — not saved twice');
        continue;
      }
      (index.outgoing[oKey] = index.outgoing[oKey] || []).push({ day: day, statement: statement, paired: false });
    }
    if (CARD_PAIR_TYPES[t.type || 'Transaction']) {   // v1.1.72: a card statement's row and the alert of the same purchase
      const cKey = cardPairKey(t.bank, t.type || 'Transaction', t.amount), entry = cardPairEntry(t.date, t.currency, t.amount, t.merchant, ref);
      const pair = findCardPair(index, cKey, entry);
      if (pair) {
        pair.paired = true;
        duplicates++;
        continue;
      }
      addCardEntry(index, cKey, entry);
      if (entry.statement) {
        Logger.log('Only in the statement (no alert saved): ' + t.bank + ' ' + (t.type || 'Transaction') + ' ' + (t.currency || 'DOP') + ' ' +
          Number(t.amount).toFixed(2) + ' ' + normalizeDateForCompare(t.date) + ' "' + t.merchant + '" — saved');
      }
    }
    if (id) index.messageIds.add(id); else index.legacyKeys.add(key); // same-run repeats too
    if (ref) index.refs.add(ref);
    fresh.push(t);
  }
  return { fresh: fresh, duplicates: duplicates };
}

function transactionToRow(t) {
  return [
    t.date, t.bank, t.merchant, t.amount, t.currency || 'DOP', t.category || '',
    t.description, t.subject, t.timestamp, t.isCredit ? 'YES' : 'NO',
    t.isCashback ? 'YES' : 'NO', t.type || 'Transaction', t.messageId || '', t.txRef || '',
    t.autoCategory !== undefined ? t.autoCategory : (t.category || AUTO_NONE)   // v1.1.54: rows typed by hand: none
  ];
}

/**
 * v1.1.23: pairs each reversal with its original purchase and copies the
 * original's merchant and category onto it, so the NEGATIVE reversal row
 * lands in the same Dashboard category and the two net to zero. Pure (no
 * Sheets calls). Match rules, in order:
 *  1. same bank, same amount, same table date+time (`timeKey` — BHD prints
 *     the original purchase time on the reversal row) within this run;
 *  2. same bank, same amount, same day among rows already saved (the time
 *     isn't stored in the sheet), skipping rows that are reversals themselves.
 * Each original is used at most once. Unmatched reversals keep the
 * REVERSAL_UNMATCHED merchant and are counted in the run summary.
 */
function resolveReversals(transactions, existingValues) {
  const used = new Set();
  const isReversalRow = amount => Number(amount) < 0;   // saved reversals are the negative rows
  let unmatched = 0;
  transactions.forEach((t, i) => {
    if (!t.reversal) return;
    const amount = Math.abs(Number(t.amount));
    const day = t.timeKey ? t.timeKey.replace(/^(\d{2})\/(\d{2})\/(\d{4}).*$/, '$3-$2-$1') : normalizeDateForCompare(t.date);
    let orig = null;
    transactions.forEach((o, j) => {
      if (orig || j === i || o.reversal || used.has('b' + j)) return;
      if (o.bank === t.bank && Math.abs(Number(o.amount) - amount) < 0.005 && t.timeKey && o.timeKey === t.timeKey) {
        orig = { merchant: o.merchant, category: o.category };
        used.add('b' + j);
      }
    });
    for (let r = 1; !orig && r < (existingValues || []).length; r++) {
      const row = existingValues[r];
      if (used.has('s' + r) || isReversalRow(row[TX_COL.AMOUNT]) || isSplitPart(row[TX_COL.MESSAGE_ID])) continue;   // v1.1.80: parts
      if (row[TX_COL.BANK] === t.bank && Math.abs(Number(row[TX_COL.AMOUNT]) - amount) < 0.005 &&
          normalizeDateForCompare(row[TX_COL.DATE]) === day) {
        orig = { merchant: row[TX_COL.MERCHANT], category: row[TX_COL.CATEGORY] };
        used.add('s' + r);
      }
    }
    if (orig) {
      t.merchant = orig.merchant;
      t.description = orig.merchant + ' (reversal)';
      t.category = orig.category;
    } else {
      unmatched++;
    }
  });
  return unmatched;
}

/** v1.1.23: adds the hidden TxRef header (column N) to a sheet created before it existed; v1.1.39: Auto Category (O). */
function ensureTransactionsSchema(sheet) {
  [[TX_COL.TX_REF, 'TxRef'], [TX_COL.AUTO_CATEGORY, 'Auto Category']].forEach(pair => {
    if (sheet.getRange(1, pair[0] + 1).getValue() !== pair[1]) {
      sheet.getRange(1, pair[0] + 1).setValue(pair[1]).setFontWeight('bold');
      sheet.hideColumns(pair[0] + 1);
    }
  });
}

/**
 * v1.1.39: a category you set yourself is kept. The tracker stores the category IT set (Auto Category); a category
 * that differs from it was changed by hand. Rows saved before v1.1.39 have no Auto Category: there, a transfer with a
 * category no rule gives is taken as yours. An empty category is never "yours" — clear a cell to get the automatic one
 * back. Pure — see tests/.
 */
function isManualCategory(row, computedCategory) {
  const current = String(row[TX_COL.CATEGORY] || '').trim();
  if (!current) return false;
  const stored = row[TX_COL.AUTO_CATEGORY];
  if (stored !== undefined && stored !== null && String(stored) !== '') {
    return current !== (String(stored) === AUTO_NONE ? '' : String(stored));
  }
  return (row[TX_COL.TYPE] || '') === 'Transfer' && !computedCategory;   // before v1.1.39
}

/**
 * v1.1.39: Bank Transfers is rebuilt from Transactions on every run, so a category typed THERE was lost. Before
 * recategorizing, a Bank Transfers category that differs from its Transactions row is copied back as your own.
 * Rows are matched by the hidden Id (Gmail message id), or — on a sheet from before it — by date, beneficiary and amount.
 */
function syncTransferCategoryEdits(txValues) {
  // v1.1.51: Bank Transfers and Incoming Transfers alike
  return syncCategoryEditsFrom('Bank Transfers', 'Transfer', txValues).concat(syncCategoryEditsFrom(INCOMING_SHEET, 'Incoming', txValues));
}

function syncCategoryEditsFrom(sheetName, rowType, txValues) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const width = Math.max(sheet.getLastColumn(), TRANSFERS_HEADERS.length);
  const header = sheet.getRange(1, 1, 1, width).getValues()[0];
  if (header[3] !== 'Category') return [];
  const idCol = header.indexOf('Id');
  const keyOf = (date, merchant, amount) => normalizeDateForCompare(date) + '|' + String(merchant).trim() + '|' + Number(amount);
  const byId = {}, byKey = {};
  txValues.forEach((r, i) => {
    if (r[TX_COL.TYPE] !== rowType) return;
    if (r[TX_COL.MESSAGE_ID]) byId[String(r[TX_COL.MESSAGE_ID])] = i;
    byKey[keyOf(r[TX_COL.DATE], r[TX_COL.MERCHANT], Math.abs(Number(r[TX_COL.AMOUNT]) || 0))] = i;
  });
  const changed = [];
  sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues().forEach(b => {
    if (!b[0]) return;
    const i = idCol !== -1 && b[idCol] && byId[String(b[idCol])] !== undefined ? byId[String(b[idCol])] : byKey[keyOf(b[0], b[2], Math.abs(Number(b[4]) || 0))];
    if (i === undefined) return;
    const edited = String(b[3] || '').trim();
    if (edited && edited !== String(txValues[i][TX_COL.CATEGORY] || '').trim()) {
      txValues[i][TX_COL.CATEGORY] = edited;
      changed.push(i);
    }
  });
  return changed;
}

function saveTransactions(transactions) {
  const results = { success: 0, failed: 0, duplicates: 0, reversalsUnmatched: 0, rows: [] };   // v1.1.167: rows, the ones saved
  if (!transactions || transactions.length === 0) return results;

  const sheet = getOrCreateSheet(TRANSACTIONS_SHEET);
  ensureTransactionsSchema(sheet);
  const existing = sheet.getDataRange().getValues();
  const selection = selectNewTransactions(transactions, buildExistingIndex(existing));
  results.duplicates = selection.duplicates;
  if (selection.fresh.length === 0) return results;
  results.reversalsUnmatched = resolveReversals(selection.fresh, existing);

  const rows = selection.fresh.map(transactionToRow);
  try {
    const startRow = sheet.getLastRow() + 1;
    ensureRowCapacity(sheet, startRow + rows.length - 1);
    sheet.getRange(startRow, 1, rows.length, rows[0].length).setValues(rows);
    sheet.getRange(startRow, TX_COL.DATE + 1, rows.length, 1).setNumberFormat('yyyy-MM-dd');
    sheet.getRange(startRow, TX_COL.AMOUNT + 1, rows.length, 1).setNumberFormat('#,##0.00');
    ensureAutoFilter(sheet, rows[0].length, 2000);
    results.success = rows.length;
    results.rows = selection.fresh;
    Logger.log("✅ Saved " + rows.length + " transaction(s) in one batch");
  } catch (error) {
    results.failed = rows.length;
    Logger.log("❌ Error saving transactions: " + error);
  }
  return results;
}
const VALID_CURRENCIES = new Set(['DOP', 'USD', 'EUR', 'COP']);

/**
 * Pure per-row rules for "🔁 Recategorize" (no Sheets calls — see tests/).
 * v1.1.19:
 *  - (C3) Type comes from the SUBJECT only (detectTypeFromSubject(),
 *    03_gmailMonitor.gs). If the subject isn't a confirmed one, the saved
 *    Type is KEPT. This used to call detectTransactionType(subject,
 *    MERCHANT) — the merchant fed in as if it were the email body — so
 *    'ACH' inside "CACHAREPA" turned a real purchase into a Transfer on
 *    every run, and any Type decided from the real body got reverted.
 *    A consumo subject pins Type=Transaction, except a Cashback decided
 *    from the body at parse time, which is kept.
 *  - Category: Custom Rules first (any Type), then the defaults for
 *    Type=Transaction only — same rule as at parse time, on the same text.
 *  - IsCredit/IsCashback follow the Type for Card Payment/Cashback.
 */
function computeRecategorization(row, rawCustomRules, investmentKeywords) {
  const subject = String(row[TX_COL.SUBJECT] || '');
  const merchant = String(row[TX_COL.MERCHANT] || '');
  const description = String(row[TX_COL.DESCRIPTION] || '') || merchant;
  const oldType = row[TX_COL.TYPE] || 'Transaction';

  const subjectType = detectTypeFromSubject(subject);
  let type = subjectType || oldType;
  if (subjectType === 'Transaction' && oldType === 'Cashback') type = 'Cashback';
  if (oldType === 'Incoming') type = 'Incoming';   // v1.1.51: set when read (a statement's subject says nothing)

  let category = findCustomRuleOverride(description, rawCustomRules);
  if (!category && type === 'Transaction') category = categorizeTransaction(description);
  // v1.1.70: a bank's tax-and-commission row and a loan installment get their category by themselves; a deposit to a
  // broker (Investment Accounts' deposit keyword) is Investments & savings — money kept, not spent — even over a rule
  if (type === 'Transfer') {
    const auto = autoTransferCategory(description, investmentKeywords);
    if (auto === INVESTMENT_CATEGORY || (auto && !category)) category = auto;
  }
  // v1.1.23: paying the card is never spending — explicit "Exclude"
  if (type === 'Card Payment') category = EXCLUDE_CATEGORY;
  // v1.1.51: your own money. v1.1.66: sent, too — a transfer to your own account was Exclude when read (v1.1.63) and
  // lost it here at the end of the same run
  if ((type === 'Incoming' || type === 'Transfer') && description.endsWith(OWN_ACCOUNT_SUFFIX)) category = EXCLUDE_CATEGORY;
  if (type === 'Transaction' && description.endsWith(RIDE_HOLD_SUFFIX)) category = EXCLUDE_CATEGORY;   // v1.1.67: never charged
  // v1.1.23: an unmatched reversal keeps whatever category it has (normally
  // blank) instead of being guessed from the placeholder text
  if (merchant === REVERSAL_UNMATCHED) category = row[TX_COL.CATEGORY] || '';

  const oldCurrency = row[TX_COL.CURRENCY];
  const currency = (oldCurrency && !VALID_CURRENCIES.has(oldCurrency)) ? 'DOP' : oldCurrency;
  const isCredit = (type === 'Card Payment' || type === 'Cashback' || type === 'Incoming') ? 'YES' : row[TX_COL.IS_CREDIT];
  const isCashback = type === 'Cashback' ? 'YES' : 'NO';
  // v1.1.62: money received is saved negative. A row that becomes Incoming here (BANESCO's "Transferencia Recibida",
  // saved as a positive transfer before this version) turns negative, so it stops counting as spending.
  const oldAmount = row[TX_COL.AMOUNT];
  const amount = (type === 'Incoming' && typeof oldAmount === 'number' && oldAmount > 0) ? -oldAmount : oldAmount;
  return { type: type, category: category || '', currency: currency, isCredit: isCredit, isCashback: isCashback, amount: amount };
}

/**
 * "🔁 Recategorize Saved Transactions" (also runs automatically at the end
 * of every monitor run since v1.1.12).
 * History: v1.1.3 created; v1.1.4 also corrects Type; v1.1.8 fixes invalid
 * currency codes; v1.1.10 added a garbled-merchant cleanup; v1.1.14 rebuilds
 * the derived sheets afterwards.
 * v1.1.19:
 *  - (C5) merchants and descriptions are NEVER overwritten any more. The
 *    garbled-text check ran here on every run and permanently replaced real
 *    names with the placeholder whenever a rule misfired ("HOLA PLAZA LAS
 *    AMERICAS" in v1.1.18; a lowercase-led name like "iTunes" would have
 *    been next — the "bank text is always uppercase" premise is already
 *    false, see the real "PedidosYa*Som Cafe"). Garbled-text detection
 *    stays in the extractors, at extraction time, where nothing is lost.
 *  - (E2) one read, pure per-row computation, and one setValues() per
 *    column that actually changed, instead of a setValue() per cell.
 *  - uses the raw Custom Rules only (getMergedCategoryRules() is gone).
 * Returns the number of cells changed.
 */
function recategorizeAllTransactions(userEmail, opts) {   // v1.1.173: opts.restyle, every sheet styled again
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  // v1.1.80: where its time goes (167 s in the 6 AM run of Nov 4, which then reached the 5-minute brake)
  let lap = Date.now();
  const timeLap = name => { Logger.log('⏱ recategorize › ' + name + ': ' + Math.round((Date.now() - lap) / 1000) + ' s'); lap = Date.now(); };
  // v1.1.70: Custom Rules on an old one-to-one category name are renamed in the sheet first
  try { renameLegacyCustomRules(); } catch (error) { Logger.log('Could not rename old categories in Custom Rules: ' + error); }
  const rawCustomRules = getUserCustomRules(userEmail);
  let investmentKeywords = [];
  try { investmentKeywords = investmentDepositKeywords(); } catch (error) { Logger.log('Could not read Investment Accounts: ' + error); }
  let totalChanged = 0, renamed = 0;
  // v1.1.54: rows typed by hand in Incoming Transfers are saved before that sheet is rebuilt below
  try { importTypedIncomingRows(); } catch (error) { Logger.log('Could not save the rows typed in Incoming Transfers: ' + error); }
  try { importTypedTransferRows('Bank Transfers', 'Transfer'); } catch (error) { Logger.log('Could not save the rows typed in Bank Transfers: ' + error); }   // v1.1.57

  const txSheet = ss.getSheetByName(TRANSACTIONS_SHEET);
  // v1.1.80: newest first again — the rows typed by hand (and a split's parts) were added at the end, and only the
  // daily run sorted; the sheets rebuilt below follow Transactions' order (reported: Recategorize from the menu left
  // Incoming Transfers out of date order)
  if (txSheet) sortSheetByDateDesc(txSheet, TX_COL.DATE + 1);
  timeLap('typed rows and sort');
  if (txSheet && txSheet.getLastRow() > 1) {
    const numRows = txSheet.getLastRow() - 1;
    const numCols = Math.max(txSheet.getLastColumn(), TX_NUM_COLS);
    const values = txSheet.getRange(2, 1, numRows, numCols).getValues();
    const asText = v => (v === null || v === undefined) ? '' : String(v);
    const changedCols = new Set();
    ensureTransactionsSchema(txSheet);
    const fromTransfers = syncTransferCategoryEdits(values);   // v1.1.39: categories typed in Bank Transfers
    if (fromTransfers.length) {
      changedCols.add(TX_COL.CATEGORY);
      totalChanged += fromTransfers.length;
      Logger.log('✍️ Categories set in Bank Transfers kept: ' + fromTransfers.length);
    }
    let keptManual = 0;

    values.forEach(row => {
      // v1.1.34: the ONE merchant repair recategorize makes, kept outside computeRecategorization (which must never
      // rewrite merchants — C5): a merchant that is exactly a status word ("Aprobada") was never a merchant.
      const fixed = fixStatusAsMerchant(row[TX_COL.MERCHANT], row[TX_COL.SUBJECT], '');
      if (fixed !== row[TX_COL.MERCHANT]) {
        if (!row[TX_COL.DESCRIPTION] || row[TX_COL.DESCRIPTION] === row[TX_COL.MERCHANT]) {
          row[TX_COL.DESCRIPTION] = fixed;
          changedCols.add(TX_COL.DESCRIPTION);
        }
        row[TX_COL.MERCHANT] = fixed;
        changedCols.add(TX_COL.MERCHANT);
        totalChanged++;
      }
      const r = computeRecategorization(row, rawCustomRules, investmentKeywords);
      // v1.1.39: a category you set by hand is kept; the tracker's own category is recorded either way
      const manual = isManualCategory(row, r.category);
      if (manual) {
        keptManual++;
        // v1.1.70: one set by hand with a name from before v1.1.70 moves to its new name (LEGACY_CATEGORIES); an
        // Exclude on a deposit to your broker becomes Investments & savings (also left out of spending, now named)
        const moved = legacyCategoryFor(row[TX_COL.CATEGORY], r.category) ||
          (r.category === INVESTMENT_CATEGORY && String(row[TX_COL.CATEGORY]).trim().toUpperCase() === EXCLUDE_CATEGORY.toUpperCase()
            ? INVESTMENT_CATEGORY : '');
        if (moved) { row[TX_COL.CATEGORY] = moved; changedCols.add(TX_COL.CATEGORY); totalChanged++; renamed++; }
      }
      const auto = r.category || AUTO_NONE;
      if (asText(row[TX_COL.AUTO_CATEGORY]) !== auto) { row[TX_COL.AUTO_CATEGORY] = auto; changedCols.add(TX_COL.AUTO_CATEGORY); }
      [[TX_COL.TYPE, r.type], [TX_COL.CATEGORY, manual ? row[TX_COL.CATEGORY] : r.category], [TX_COL.CURRENCY, r.currency],
       [TX_COL.IS_CREDIT, r.isCredit], [TX_COL.IS_CASHBACK, r.isCashback], [TX_COL.AMOUNT, r.amount]].forEach(pair => {
        const c = pair[0], v = pair[1];
        if (asText(row[c]) !== asText(v)) {
          row[c] = v;
          changedCols.add(c);
          totalChanged++;
        }
      });
    });

    changedCols.forEach(c => {
      txSheet.getRange(2, c + 1, numRows, 1).setValues(values.map(row => [row[c]]));
    });
    if (keptManual) Logger.log('✍️ Categories you set by hand, kept: ' + keptManual);
    if (renamed) Logger.log('🏷️ Categories set by hand moved to their v1.1.70 names: ' + renamed);
  }

  timeLap('categories');
  const rebuildCounts = rebuildDerivedSheets();
  timeLap('derived sheets');
  // v1.1.24; v1.1.28: styles too (formatDataSheets, in its two parts to time each)
  styleTrackerSheets(opts && opts.restyle);
  timeLap('styles');
  autoFitDataSheets();
  timeLap('column widths');
  hideStorageSheets();   // v1.1.80
  Logger.log("✅ Recategorized — " + totalChanged + " cell(s) updated | Rebuilt: " + rebuildCounts);
  return totalChanged;
}

/**
 * v1.1.19 (M7): key used to carry the user's "Notes" (column G) across a
 * rebuild. Raw_<BANK> has no MessageId column, and adding one outside the
 * filter range would desync if the user sorted through the filter menu, so
 * notes are matched by date + merchant + amount + subject instead.
 */
function rawNoteKey(date, merchant, amount, subject) {
  return normalizeDateForCompare(date) + '|' + String(merchant || '') + '|' +
         Math.round(Number(amount) * 100) + '|' + String(subject || '');
}

/**
 * Rebuilds every Raw_<BANK> sheet and Bank Transfers from Transactions (the
 * single source of truth) — v1.1.14, so a row whose Type changed moves to
 * the right sheet instead of being patched in place.
 * v1.1.19:
 *  - (M7) the Notes column is preserved — it used to be rewritten as '' on
 *    every run, so anything typed there vanished the next morning.
 *  - a row with a blank Bank goes to Raw_UNKNOWN instead of creating a sheet
 *    literally named "Raw_".
 *  - row capacity is ensured before bulk writes.
 */
/**
 * v1.1.28: a Bank Transfers sheet from before the Category column gets the new
 * header. Its filter is recreated rather than extended: a filter's criteria are
 * kept by column number, so one set on "Amount" (old column D) would otherwise
 * end up on "Category".
 */
function migrateTransfersLayout(sheet) {
  const width = Math.max(sheet.getLastColumn(), TRANSFERS_HEADERS.length);
  const header = sheet.getRange(1, 1, 1, width).getValues()[0];
  if (header[3] === TRANSFERS_HEADERS[3]) {
    if (header[7] !== 'Id') {   // v1.1.39: the hidden Id column
      sheet.getRange(1, 8).setValue('Id');
      sheet.hideColumns(8);
      ensureAutoFilter(sheet, TRANSFERS_HEADERS.length, 2000);
    }
    return false;
  }
  const filter = sheet.getFilter();
  if (filter) filter.remove();
  sheet.getRange(1, 1, 1, width).clearContent();
  sheet.getRange(1, 1, 1, TRANSFERS_HEADERS.length).setValues([TRANSFERS_HEADERS]);
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, width).clearContent();   // rewritten right after, in the new layout
  ensureAutoFilter(sheet, TRANSFERS_HEADERS.length, 2000);
  return true;
}

function rebuildDerivedSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const txSheet = ss.getSheetByName(TRANSACTIONS_SHEET);
  if (!txSheet) return "no Transactions sheet";

  const data = txSheet.getDataRange().getValues();
  const byBank = {};    // bank -> Raw_<BANK> rows (A..H)
  const transfers = []; // Bank Transfers rows (A..F)
  const incoming = [];  // v1.1.51: Incoming Transfers rows, same layout

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const type = row[TX_COL.TYPE] || 'Transaction';
    const bank = String(row[TX_COL.BANK] || '').trim() || 'UNKNOWN';
    if (type === 'Transaction') {
      if (!byBank[bank]) byBank[bank] = [];
      byBank[bank].push([
        row[TX_COL.DATE], type, row[TX_COL.MERCHANT], row[TX_COL.CATEGORY],
        row[TX_COL.AMOUNT], row[TX_COL.CURRENCY], '', row[TX_COL.SUBJECT]
      ]);
    } else if (type === 'Transfer') {
      transfers.push([
        row[TX_COL.DATE], bank, row[TX_COL.MERCHANT], row[TX_COL.CATEGORY], row[TX_COL.AMOUNT],
        row[TX_COL.CURRENCY], row[TX_COL.SUBJECT], row[TX_COL.MESSAGE_ID] || ''
      ]);
    } else if (type === 'Incoming') {
      incoming.push([
        row[TX_COL.DATE], bank, row[TX_COL.MERCHANT], row[TX_COL.CATEGORY], Math.abs(Number(row[TX_COL.AMOUNT]) || 0),
        row[TX_COL.CURRENCY], row[TX_COL.SUBJECT], row[TX_COL.MESSAGE_ID] || ''
      ]);
    }
  }

  // Every Raw_<BANK> sheet gets rebuilt — including one whose bank has no
  // rows left (e.g. everything moved to Bank Transfers), so it's emptied.
  const allBanks = new Set(Object.keys(byBank));
  ss.getSheets().forEach(sheet => {
    const name = sheet.getName();
    if (name.startsWith("Raw_") && name.length > 4) allBanks.add(name.substring(4));
  });

  allBanks.forEach(bank => {
    const sheet = getOrCreateRawBankSheet(bank);
    const lastRow = sheet.getLastRow();
    const notes = {};
    if (lastRow > 1) {
      const existing = sheet.getRange(2, 1, lastRow - 1, 8).getValues();
      existing.forEach(r => {
        if (r[6] !== '' && r[6] !== null) notes[rawNoteKey(r[0], r[2], r[4], r[7])] = r[6];
      });
      sheet.getRange(2, 1, lastRow - 1, 8).clearContent();
    }
    const rows = (byBank[bank] || []).map(r => {
      const note = notes[rawNoteKey(r[0], r[2], r[4], r[7])];
      if (note !== undefined) r[6] = note;
      return r;
    });
    if (rows.length > 0) {
      ensureRowCapacity(sheet, rows.length + 1);
      sheet.getRange(2, 1, rows.length, 8).setValues(rows);
      sheet.getRange(2, 1, rows.length, 1).setNumberFormat('yyyy-MM-dd');
      sheet.getRange(2, 5, rows.length, 1).setNumberFormat('#,##0.00');
    }
  });

  const transfersSheet = getOrCreateTransfersSheet();
  migrateTransfersLayout(transfersSheet);
  const trLastRow = transfersSheet.getLastRow();
  if (trLastRow > 1) transfersSheet.getRange(2, 1, trLastRow - 1, TRANSFERS_HEADERS.length).clearContent();
  if (transfers.length > 0) {
    ensureRowCapacity(transfersSheet, transfers.length + 1);
    transfersSheet.getRange(2, 1, transfers.length, TRANSFERS_HEADERS.length).setValues(transfers);
    transfersSheet.getRange(2, 1, transfers.length, 1).setNumberFormat('yyyy-MM-dd');
    transfersSheet.getRange(2, 5, transfers.length, 1).setNumberFormat('#,##0.00');
  }

  // v1.1.51: Incoming Transfers — created the first time there's money received
  let inSheet = ss.getSheetByName(INCOMING_SHEET);
  if (incoming.length && !inSheet) inSheet = getOrCreateTransfersSheet(INCOMING_SHEET);
  if (inSheet) {
    const inLast = inSheet.getLastRow();
    if (inLast > 1) inSheet.getRange(2, 1, inLast - 1, TRANSFERS_HEADERS.length).clearContent();
    if (incoming.length) {
      ensureRowCapacity(inSheet, incoming.length + 1);
      inSheet.getRange(2, 1, incoming.length, TRANSFERS_HEADERS.length).setValues(incoming);
      inSheet.getRange(2, 1, incoming.length, 1).setNumberFormat('yyyy-MM-dd');
      inSheet.getRange(2, 5, incoming.length, 1).setNumberFormat('#,##0.00');
    }
    inSheet.getRange(1, 3).setValue('From');
  }

  return Object.keys(byBank).map(b => b + "=" + byBank[b].length).join(", ") + " | Transfers=" + transfers.length + " | Incoming=" + incoming.length;
}

/**
 * v1.1.19 (E3): named ranges for the Configuration values the Dashboard
 * reads. The Dashboard used to reference 'Configuration'!B3…B6/B9 by ROW
 * NUMBER — which is why "never insert a key in the middle of Configuration"
 * was a rule (v1.1.6 was exactly that bug). Named ranges are located by KEY
 * (column A), so row positions no longer matter. A missing key is appended
 * with a safe default instead of producing a #REF!.
 */
const CONFIG_NAMED_RANGES = {
  monthlyIncome:  { name: 'CFG_MONTHLY_INCOME',  fallback: 0 },
  ARS:            { name: 'CFG_ARS',             fallback: 0 },
  AFP:            { name: 'CFG_AFP',             fallback: 0 },
  taxRate:        { name: 'CFG_TAX_RATE',        fallback: 0 },
  incomeCurrency: { name: 'CFG_INCOME_CURRENCY', fallback: 'USD' },
  ISR:            { name: 'CFG_ISR',             fallback: 0 },         // v1.1.24
  deductionMode:  { name: 'CFG_DEDUCTION_MODE',  fallback: 'manual' },  // v1.1.24
  // v1.1.59: other incomes and deductions — totals per currency; a sheet from before gets them from its setup
  otherIncomeDOP:    { name: 'CFG_OTHER_INCOME_DOP', fallback: 0, derive: c => moneyLineTotals(c.otherIncomes).DOP },
  otherIncomeUSD:    { name: 'CFG_OTHER_INCOME_USD', fallback: 0, derive: c => moneyLineTotals(c.otherIncomes).USD },
  otherIncomeEUR:    { name: 'CFG_OTHER_INCOME_EUR', fallback: 0, derive: c => moneyLineTotals(c.otherIncomes).EUR },
  otherDeductionDOP: { name: 'CFG_OTHER_DED_DOP',    fallback: 0, derive: c => moneyLineTotals(c.otherDeductions).DOP },
  otherDeductionUSD: { name: 'CFG_OTHER_DED_USD',    fallback: 0, derive: c => moneyLineTotals(c.otherDeductions).USD },
  otherDeductionEUR: { name: 'CFG_OTHER_DED_EUR',    fallback: 0, derive: c => moneyLineTotals(c.otherDeductions).EUR }
};

/**
 * v1.1.21: (re)points a named range — removes an existing one with the same
 * name first, so re-running a build never depends on how setNamedRange()
 * treats a duplicate name.
 */
function setNamedRangeSafe(ss, name, range) {
  // v1.1.115: an existing name is moved, never removed and made again — a formula that named it (Holdings' RATE_USD,
  // written before a Dashboard rebuild) could be left in error, which its IFERROR showed as an empty cell
  const existing = (ss.getNamedRanges ? ss.getNamedRanges() : []).find(n => n.getName() === name);
  if (existing) { existing.setRange(range); return; }
  if (ss.getRangeByName(name)) ss.removeNamedRange(name);
  ss.setNamedRange(name, range);
}

function ensureConfigNamedRanges() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG_SHEET);
  if (!sheet || sheet.getLastRow() < 1) return false;
  const keys = sheet.getRange(1, 1, sheet.getLastRow(), 1).getValues().map(r => String(r[0]).trim());
  let config = null;
  Object.keys(CONFIG_NAMED_RANGES).forEach(key => {
    let row = keys.indexOf(key) + 1;
    if (row === 0) {
      const def = CONFIG_NAMED_RANGES[key];
      let value = def.fallback;
      if (def.derive) {   // v1.1.59: e.g. an older setup's single "other income" keeps showing on the Dashboard
        try { config = config || getConfig() || {}; value = def.derive(config); } catch (error) { value = def.fallback; }
      }
      sheet.appendRow([key, value]);
      keys.push(key);
      row = keys.length;
    }
    setNamedRangeSafe(ss, CONFIG_NAMED_RANGES[key].name, sheet.getRange(row, 2));
  });
  return true;
}

/**
 * DASHBOARD — v1.1.21 redesign.
 *
 * Layout (columns B..O; A and P are margins):
 *   1-2   title band (subtitle follows the selected period)
 *   3     hidden helpers: month number (C3), period start (D3) and year (E3, v1.1.95)
 *   4-5   controls — month (by name, or "Current month", which follows
 *         today), year (or "Current year", v1.1.95), the three exchange rates, the date they were last
 *         edited, and Google Finance reference values
 *   7-9   KPI cards: net income · spent this month (vs. previous month) ·
 *         remaining · % of income (progress bar) · transfers to review
 *   11+   left: "Where the money went" — categories for the month with an
 *         in-cell bar, share and monthly average;
 *         right: income & deductions · fixed vs. variable · by bank
 *   then  "Month by month" table + column chart
 *   then  "Year at a glance" — 12-month grid as a heat map, selected month
 *         highlighted (this grid is what every other number reads from)
 *   then  credit cards (editable) + "Which card for what" (v1.1.22: the three cashback
 *         programs side by side; v1.1.21 had a LAFISE-only table)
 *
 * What changed vs. v1.1.20 besides the look:
 *  - the month summary shows what was ACTUALLY spent in the month. The old
 *    "Total Expenses Approx." was fixed-this-month + AVERAGE variable, a
 *    projection that didn't match any real month;
 *  - every input lives in a NAMED RANGE (DASH_MONTH, DASH_YEAR, RATE_USD,
 *    RATE_EUR, RATE_COP, RATE_UPDATED, DASH_CARDS), so a future layout
 *    change can move cells without losing what you typed. The first build
 *    of this layout carries over the v1.1.19/20 values from their old
 *    addresses (except the month, which starts on "Current month" — the
 *    old D4 had been a hard-coded 9);
 *  - the LAFISE card note is corrected per the 10/10 terms (the old
 *    "Restaurants, Gas, Groceries" default is replaced only if you never
 *    edited it).
 * Rules kept from earlier versions: grid labels in column B are PLAIN
 * category names (they're SUMIFS criteria — v1.1.7), and columns are never
 * frozen (merged cells — v1.1.6).
 */
const DASH_SHEET = 'Dashboard';
const DASH_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
                     'September', 'October', 'November', 'December'];
const DASH_CURRENT_MONTH = 'Current month';
// v1.1.95: the year can follow the calendar too. Before, F4 held a number written at the first build, so on January 1
// "Current month" became January of the PREVIOUS year until someone typed the new one.
const DASH_CURRENT_YEAR = 'Current year';
const DASH_NAMES = {
  month: 'DASH_MONTH', year: 'DASH_YEAR', yearNum: 'DASH_YEAR_NUM', monthNum: 'DASH_MONTH_NUM', periodStart: 'DASH_PERIOD_START',
  usd: 'RATE_USD', eur: 'RATE_EUR', cop: 'RATE_COP', ratesUpdated: 'RATE_UPDATED', cards: 'DASH_CARDS',
  googleRates: 'RATE_GOOGLE'   // v1.1.129: GOOGLEFINANCE's three rates (hidden row 3), for the rates that follow Google
};
// Where v1.1.19/v1.1.20 kept the same inputs — read once, on the first build of this layout.
// v1.1.129: "rates edited Dec 14" (the date you edited a rate), or "rates follow Google" (no date: the daily run updates them)
const DASH_RATES_EDITED_FMT = '"rates edited "mmm d;;;"rates follow Google"';
/**
 * v1.1.129 (reported: the rates still had the September default, RD$59.50 per US$ against Google's ~61.9): while no rate
 * was edited ("rates edited" has no date), every daily run copies GOOGLEFINANCE's three rates (RATE_GOOGLE, hidden row 3)
 * into the yellow cells. A rate you edit stamps the date (onEdit) and the three stay yours; deleting the date gives them
 * back to Google. A Google rate still loading, or less than half / more than double the one in the cell, is skipped.
 * → a line for the log.
 */
function refreshDashboardRates() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const google = ss.getRangeByName(DASH_NAMES.googleRates), stamp = ss.getRangeByName(DASH_NAMES.ratesUpdated);
  if (!google || !stamp) return 'no Dashboard rates yet';
  if (Object.prototype.toString.call(stamp.getValue()) === '[object Date]') return 'edited by you — kept';
  const values = google.getValues()[0], done = [];
  ['usd', 'eur', 'cop'].forEach((key, i) => {
    const cell = ss.getRangeByName(DASH_NAMES[key]), g = Number(values[i]);
    if (!cell || !(g > 0)) return;
    const now = Number(cell.getValue());
    if (now > 0 && (g < now / 2 || g > now * 2)) return;
    const next = Math.round(g * 10000) / 10000;
    if (next !== now) { cell.setValue(next); done.push(key.toUpperCase() + ' ' + next); }
  });
  return done.length ? 'from Google: ' + done.join(', ') : 'already Google\'s';
}

const DASH_LEGACY = { year: 'G4', usd: 'G5', eur: 'I5', cop: 'K5', ratesUpdated: 'M5', cards: 'I8:L10' };
const DASH_DEFAULT_RATES = { usd: 59.50, eur: 64.00, cop: 0.0150 }; // seeded 23-Sep-2026; EUR/COP approximate
// Card notes (v1.1.22, from each program's terms). A note still equal to one
// of the OLD defaults is upgraded on the next build; anything you typed is kept.
const CARD_NOTES = {
  LAFISE: '10/10: 10% in 10 categories, each only from a minimum spend per calendar month, ' +
    'with caps per category and RD$7,000/month in total. See "Which card for what" below.',
  // v1.1.78: the same 10/10 program on the Visa Gold, with its own categories, minimums and caps (its terms)
  LAFISE_GOLD: '10/10: 10% in 10 categories (supermarkets, gas, Amazon, restaurants & fast food, telecom, insurance, ' +
    'tickets, salons, laundries, streaming), each only from a minimum spend per calendar month, with caps per category ' +
    'and RD$10,000/month in total. See "Which card for what" below.',
  BANESCO: 'SuperCashBack: 7% in supermarkets & liquor stores (cap RD$5,000), fast food (cap RD$500), ' +
    'electricity, water & public services (cap RD$2,000), salons, barbershops & spa (cap RD$1,000). No minimum spend.',
  BHD: 'Visa Mi País: 5% in pharmacies, restaurants and fast food (nationwide); 8% Ferretería Listo and ' +
    '6% Tiendas Corripio (each includes 3% off at checkout); BHD Stars everywhere else. Debit card purchases do not count.'
};
const OLD_DEFAULT_CARD_NOTES = [
  'Restaurants, Gas, Groceries', 'Electricity, Services', 'Health, Pharmacy',            // up to v1.1.20
  '10/10 program: 10% only in the categories listed below, each with a minimum spend and a cap per billing cycle. ' +
    'Groceries, pharmacy and utilities earn nothing.',                                  // v1.1.21
  '10/10: 10% in 10 categories, each only from a minimum spend per cycle (15th → 14th), ' +
    'with caps per category and RD$7,000/month in total. See "Which card for what" below.', // v1.1.22-23
  // v1.1.128: the minimums count over the calendar month, not the billing cycle
  '10/10: 10% in 10 categories, each only from a minimum spend per billing cycle, ' +
    'with caps per category and RD$7,000/month in total. See "Which card for what" below.',
  '10/10: 10% in 10 categories (supermarkets, gas, Amazon, restaurants & fast food, telecom, insurance, ' +
    'tickets, salons, laundries, streaming), each only from a minimum spend per billing cycle, with caps per category ' +
    'and RD$10,000/month in total. See "Which card for what" below.'
];
/**
 * v1.1.27: card PRODUCTS — public facts about each cashback program (name,
 * headline rate, how it works). Which card you hold, and its statement and
 * payment days, are yours: they're chosen in the Setup Wizard and stored in
 * Configuration ("cards"), never in the code.
 */
const CARD_PRODUCTS = {
  LAFISE_CLASICA:        { bank: 'LAFISE',  name: 'Clásica Mastercard', cashback: 0.10, note: CARD_NOTES.LAFISE },
  LAFISE_VISA_GOLD:      { bank: 'LAFISE',  name: 'Visa Gold',          cashback: 0.10, note: CARD_NOTES.LAFISE_GOLD },   // v1.1.78
  BANESCO_SUPERCASHBACK: { bank: 'BANESCO', name: 'Super Cashback',     cashback: 0.07, note: CARD_NOTES.BANESCO },
  BHD_MIPAIS:            { bank: 'BHD',     name: 'Mi País',            cashback: 0.05, note: CARD_NOTES.BHD },
  // v1.1.60: public product facts (each bank's site, Sept 2026). The rate is the BASE cashback every purchase earns —
  // what the Dashboard uses; points, miles and day- or merchant-specific promotions are in the note, not in the rate.
  // Nothing about a particular holder (credit limit, statement and payment days) belongs here.
  BHD_LIFEMILES:         { bank: 'BHD',     name: 'Visa LifeMiles',     cashback: 0,
    note: 'Miles, not cashback: 2 LifeMiles per US$1 at Avianca and Star Alliance airlines, 1 per US$1 elsewhere. ' +
      'Installment purchases and cash advances earn none. 4 LoungeKey visits a year.' },
  // v1.1.107: Popular's product page and benefits guide (Dec 2026)
  POPULAR_MILEAGEPLUS:   { bank: 'POPULAR', name: 'Mastercard MileagePlus', cashback: 0,
    note: 'Miles, not cashback: 1 United MileagePlus mile per US$1 (or its RD$ equivalent) on every purchase; 2,000 miles ' +
      'with the first use. Redeemable on United and Star Alliance airlines.' },
  BDI_VISA_CLASICA:      { bank: 'BDI',     name: 'Visa Clásica',       cashback: 0,
    note: 'No base cashback: returns of 15-20% on set days at specific merchants (a yearly program, with minimums ' +
      'per purchase and caps). Check the current program on the bank\'s site.' },
  SCOTIABANK_AMEX_GOLD:  { bank: 'SCOTIABANK', name: 'American Express Gold', cashback: 0,
    note: 'Membership Rewards points, not cashback: 3x in restaurants, bars and entertainment; 2x in clothing, shoes, ' +
      'gyms, spas and salons; 1x (1 point per US$1) elsewhere. Points don\'t expire. Cashback promotions vary by year.' },
  QIK_MASTERCARD:        { bank: 'QIK',     name: 'Mastercard',         cashback: 0.01,
    note: '1% cashback on every purchase, no cap, credited weekly. No issuance, renewal or handling fees.' }
};

/**
 * Configured cards → [{bank, name, cashback, closeDay, dueDay, note}]. A card
 * from the catalogue takes its name, rate and note from there; "other" keeps
 * what was typed. Pure — see tests/.
 */
function resolveCards(cards) {
  return (Array.isArray(cards) ? cards : []).filter(c => c && c.bank && c.product && c.product !== 'none').map(c => {
    const p = CARD_PRODUCTS[c.product];
    return {
      bank: String(c.bank).toUpperCase(),
      name: p ? p.name : String(c.name || '').trim(),
      cashback: p ? p.cashback : (Number(c.cashback) > 0 ? Number(c.cashback) / 100 : 0),
      closeDay: Number(c.closeDay) || null,
      dueDay: Number(c.dueDay) || null,
      note: p ? p.note : '',
      product: c.product   // v1.1.104: its program's rules (CARD_PROGRAMS)
    };
  });
}

/**
 * v1.1.27: rows of the Dashboard's credit-card table. From the Setup Wizard
 * when cards are configured; before that, whatever an older Dashboard had in
 * its table (DASH_CARDS), so nothing typed there is lost; otherwise a single
 * row pointing to the wizard. The table used to fall back to bank names with
 * every other cell empty (v1.1.24), which is why it showed no data.
 */
function dashboardCardRows(config, legacyRows) {
  if (config && Array.isArray(config.cards)) {
    const cards = resolveCards(config.cards);
    if (cards.length) {
      return cards.map(c => [c.bank + (c.name ? ' · ' + c.name : ''), c.cashback || '',
        c.closeDay ? 'Day ' + c.closeDay : '—', c.dueDay ? 'Day ' + c.dueDay : '—', c.note]);
    }
  }
  const filled = (legacyRows || []).filter(r => r.some(v => v !== '' && v !== null));
  if (filled.length) return filled.map(r => r.slice(0, 5));
  return [['No credit cards set up yet', '', '', '', 'Add them in 📊 Tracker › Setup Wizard.']];
}

/** Replaces a card note only while it is still one of the old built-in defaults. */
function upgradeCardNotes(cards) {
  return cards.map(row => {
    const card = String(row[0]).trim().toUpperCase();
    const note = String(row[4] === null || row[4] === undefined ? '' : row[4]).trim();
    const upgrade = CARD_NOTES[card] && (note === '' || OLD_DEFAULT_CARD_NOTES.indexOf(note) !== -1);
    const out = upgrade ? row.slice(0, 4).concat([CARD_NOTES[card]]) : row.slice();
    return out;
  });
}

/**
 * v1.1.22–v1.1.104: "Which card for what" was written here by hand (CASHBACK_MATRIX, and the Visa Gold's since v1.1.78).
 * v1.1.105: it is built from the programs' terms in CARD_PROGRAMS (14_rewards.gs) for the cards you set up — cardMatrix().
 */

/**
 * v1.1.70: "Money that moves but isn't spent" — what the Dashboard leaves out of spending, by kind, for the month.
 * [label, SUMIFS criteria on Transactions (L = Type, F = Category), note]. Amounts shown as positive.
 */
const DASH_MOVEMENTS = [
  ['💳 Credit card payments', 'Transactions!$L:$L,"Card Payment"', 'each purchase already counted'],
  ['🔁 Between your accounts', 'Transactions!$L:$L,"Transfer",Transactions!$F:$F,"' + EXCLUDE_CATEGORY + '"', 'sent to yourself'],
  ['📈 Investments & savings', 'Transactions!$F:$F,"' + INVESTMENT_CATEGORY + '"', 'deposits to your broker'],
  ['📥 Money received', 'Transactions!$L:$L,"Incoming",Transactions!$F:$F,"<>' + EXCLUDE_CATEGORY + '",Transactions!$F:$F,"<>' +
    SPLIT_CATEGORY + '"', 'from others'],   // v1.1.80: a split row's parts are counted, not the row too
  ['🚫 Purchases left out', 'Transactions!$L:$L,"Transaction",Transactions!$F:$F,"' + EXCLUDE_CATEGORY + '"', 'Uber holds, Exclude by hand']
];

const DASH_CHART_ROWS = 14;   // v1.1.113: the rows the month chart takes
// v1.1.116: the Dashboard's own widths (the year grid moved to the Year tab): A margin · B label · C bar · D spent · E % ·
// F vs. usual · G gap · H:K the right column · L margin. B is widened to its labels.
const DASH_COLUMN_WIDTHS = [14, 210, 250, 96, 56, 66, 14, 190, 120, 80, 110, 14];
// v1.1.125: the wide layout (2K / 4K): wider panels, the hidden helpers M:R as they are, the third panel in S:X past them
// v1.1.126 (reported: X cut at 2560): narrower C, D, K and S:X — at most 2,360 px with B at its widest (tests/v226)
const DASH_COLUMN_WIDTHS_WIDE = [14, 220, 300, 96, 60, 72, 16, 210, 130, 110, 130, 16, 100, 100, 100, 100, 100, 100, 145, 145, 145, 145, 145, 145, 14];
/** v1.1.113: the width in pixels of columns c1..c2 (the chart spans the page). */
function dashWidth(sheet, c1, c2) {
  let w = 0;
  for (let c = c1; c <= c2; c++) w += Number(sheet.getColumnWidth(c)) || 86;
  return w;
}

const DASH_THEME = {
  navy: '#1F3864', blue: '#2E5395', accent: '#4472C4', soft: '#F3F6FB', stripe: '#F7F9FC', line: '#D9E1F2',
  input: '#FFF2CC', inputBorder: '#F4B183', muted: '#7F7F7F', total: '#DDEBF7', heat: '#F4B183',
  highlight: '#FFD966', good: '#548235', warn: '#C55A11', bad: '#C00000', grey: '#A6A6A6',
  page: '#EEF2F7', panel: '#FFFFFF', usual: '#DCE3EE', over: '#E9A8A8', band: '#C9D7EF', mark: '#B7BEC8'   // v1.1.113: panels on a grey page
};

/**
 * Reads what the user typed on the current Dashboard: from the named
 * ranges when they exist, otherwise from the v1.1.19/20 addresses (first
 * build of this layout). Pure apart from reading cells.
 */
function readDashboardInputs(ss, sheet) {
  const inputs = { month: DASH_CURRENT_MONTH, year: DASH_CURRENT_YEAR, usd: null, eur: null, cop: null, ratesUpdated: null, cards: null };
  if (!sheet) return inputs;
  const filled = v => v !== '' && v !== null && v !== undefined;
  const named = key => {
    const r = ss.getRangeByName(DASH_NAMES[key]);
    // v1.1.109: the card table lives on the Cards sheet
    return (r && (r.getSheet().getName() === DASH_SHEET || (key === 'cards' && r.getSheet().getName() === CARDS_SHEET))) ? r : null;
  };

  if (named('usd')) {
    ['month', 'year', 'usd', 'eur', 'cop', 'ratesUpdated'].forEach(key => {
      const r = named(key);
      if (r && filled(r.getValue())) inputs[key] = r.getValue();
    });
    const cards = named('cards');
    if (cards) {
      const values = cards.getValues();
      if (values.some(row => row.some(filled))) inputs.cards = values;
    }
    // v1.1.95: a Dashboard built before "Current year" existed has the number its first build wrote, chosen by nobody —
    // it starts on "Current year", as the month started on "Current month" in v1.1.21. A year picked afterwards is kept.
    if (!named('yearNum')) inputs.year = DASH_CURRENT_YEAR;
  } else {
    ['year', 'usd', 'eur', 'cop', 'ratesUpdated'].forEach(key => {
      const v = sheet.getRange(DASH_LEGACY[key]).getValue();
      if (filled(v)) inputs[key] = v;
    });
    const old = sheet.getRange(DASH_LEGACY.cards).getValues(); // [Card, Cashback, Main categories, Payment day]
    if (old.some(row => row.some(filled))) {
      inputs.cards = old.map(row => {
        const isLafise = String(row[0]).trim().toUpperCase() === 'LAFISE';
        return [row[0], row[1], '', row[3], row[2]];   // v1.1.24: no built-in statement dates
      });
    }
  }
  if (inputs.cards) inputs.cards = upgradeCardNotes(inputs.cards);   // v1.1.22: both paths
  if (inputs.month !== DASH_CURRENT_MONTH && DASH_MONTHS.indexOf(inputs.month) === -1) inputs.month = DASH_CURRENT_MONTH;
  inputs.year = dashboardYearInput(inputs.year);
  return inputs;
}

/** v1.1.95: the Year cell's value — a year from 2000 to 2100 (number or text), otherwise "Current year". Pure. */
function dashboardYearInput(value) {
  const n = Number(value);
  return value !== '' && value !== null && value !== undefined && Number.isInteger(n) && n >= 2000 && n <= 2100
    ? n : DASH_CURRENT_YEAR;
}

/** v1.1.95: the Year dropdown — "Current year", the last five years and the next, and the chosen year if older. Pure. */
function dashboardYearOptions(chosen, thisYear) {
  const years = [];
  for (let y = thisYear - 5; y <= thisYear + 1; y++) years.push(y);
  if (typeof chosen === 'number' && years.indexOf(chosen) === -1) years.push(chosen);
  return [DASH_CURRENT_YEAR].concat(years.sort((a, b) => a - b).map(String));
}

/** v1.1.95: the year every formula uses (hidden helper E3): the Year cell's, or today's when it says "Current year". */
// v1.1.116: the Year cell is K2 (it was F4); v1.1.130: where the layout puts it (dashBand), as "$E$4"
const dashYearFormula = y => `=IFERROR(IF(AND(--${y}>=2000,--${y}<=2100),--${y},YEAR(TODAY())),YEAR(TODAY()))`;

/**
 * v1.1.130 (requested): the band's controls — the month and year in the middle, the rates at the far right, Google's
 * under each. FHD: the band is B:K, its middle D:F is narrow, so the month (row 2) and the year (row 4) are stacked,
 * each input over E:F, and the rates take H:K. Wide: the month and year stay side by side in H:K (the middle of B:X),
 * the rates go to U:X (past the hidden helpers M:R, in the third panel's columns). The rates' inputs are on row 2,
 * Google's on row 4 (its numbers in the hidden row 3). → cells as [row, col], inputs as [row, firstCol, lastCol].
 */
function dashBand(wide) {
  return wide
    ? { subtitleCols: 5, monthLabel: [2, 8], month: [2, 9, 9], yearLabel: [2, 10], year: [2, 11, 11], rateLabel: [2, 21], rateCols: [22, 23, 24], edited: [4, 21] }
    : { subtitleCols: 2, monthLabel: [2, 4], month: [2, 5, 6], yearLabel: [4, 4], year: [4, 5, 6], rateLabel: [2, 8], rateCols: [9, 10, 11], edited: [4, 8] };
}
const dashA1 = (row, col) => '$' + columnLetter(col) + '$' + row;

/** Removes everything a previous build left behind (content alone isn't enough). */
/**
 * v1.1.122 (diagnosed in the real sheet): a sheet's number formats can outlive clear() and clearFormats(). The Dashboard's
 * column H kept the ';;;' of the old hidden helper (v1.1.113–115) and showed none of the right panel's text. A rebuilt
 * sheet gives the cells still hidden by ';;;' a visible format. Only those: setting '0.###############' everywhere
 * (what Sheets reports for automatic) is a fixed format, not automatic — the month chart's labels lost their RD$.
 */
const AUTOMATIC_NUMBER_FORMAT = '0.###############';
/**
 * v1.1.132 (reported, screenshot): grey lines through Holdings' cards (H|I, L|M, AA|AB) — the cards' borders of an
 * earlier layout (FHD's, after switching to 2K / 4K; an older build's) stayed under the cards merged over them now, as
 * number formats (v1.1.122) and notes (v1.1.131) outlived clear(). A rebuilt sheet removes every border and every note
 * first; the build writes its own again.
 */
// v1.1.133 (reported: "TypeError: all.clearNotes is not a function" stopped the investments step and left Holdings half
// reset; that run also spent 3 minutes before it): the method is Range.clearNote(), and the clean-up covers the rows a
// build uses (the last build's last row, at least SHEET_LEFTOVER_ROWS), not the whole sheet. It only tidies: a failure
// is logged and the build goes on.
const SHEET_LEFTOVER_ROWS = 200;
/**
 * v1.1.134 (reported, log: "investments › holdings table: 195 s", 159 s of it before the clean-up): removing the last
 * build's folded groups asked every row's depth up to row 600 and every column's up to 30 — ~630 calls to Sheets, a
 * quarter of a second each on that sheet (to confirm with "⏱ Holdings › reset" and "⏱ <sheet> › groups"). Each build
 * now records where it puts its groups (script properties, per sheet) and the next one removes those; with no record
 * (the first run after updating) it asks only up to the sheet's last used row and column.
 */
const SHEET_GROUPS_PROPERTY = 'SHEET_GROUPS';
function readSheetGroups() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(SHEET_GROUPS_PROPERTY) || '{}') || {}; } catch (error) { return {}; }
}
function rememberSheetGroup(sheet, kind, first, last) {
  try {
    const all = readSheetGroups(), name = sheet.getName();
    all[name] = (all[name] || []).concat([{ kind: kind, first: first, last: last }]);
    PropertiesService.getScriptProperties().setProperty(SHEET_GROUPS_PROPERTY, JSON.stringify(all));
  } catch (error) { Logger.log('Groups of ' + sheet.getName() + ' not recorded: ' + error); }
}
function removeSheetGroups(sheet) {
  const started = Date.now(), name = sheet.getName(), all = readSheetGroups();
  let calls = 0, missed = !all[name];
  if (all[name]) {
    // a group not where it was recorded (rows inserted by hand, say): the scan below finds it
    all[name].forEach(g => {
      try {
        if (g.kind === 'rows') { calls++; if (sheet.getRowGroupDepth(g.first) > 0) { calls++; sheet.getRange(g.first, 1, g.last - g.first + 1, 1).shiftRowGroupDepth(-1); } else missed = true; }
        else { calls++; if (sheet.getColumnGroupDepth(g.first) > 0) { calls++; sheet.getRange(1, g.first, 1, g.last - g.first + 1).shiftColumnGroupDepth(-1); } else missed = true; }
      } catch (error) { missed = true; Logger.log('Group of ' + name + ' not removed: ' + error); }
    });
  }
  if (missed) {
    const rows = Math.min(sheet.getMaxRows(), 600, sheet.getLastRow() + 2), cols = Math.min(sheet.getMaxColumns(), 30, sheet.getLastColumn() + 1);
    for (let r = 1; r <= rows; r++) { calls++; const d = sheet.getRowGroupDepth(r); if (d > 0) { calls++; sheet.getRange(r, 1).shiftRowGroupDepth(-d); } }
    for (let c = 1; c <= cols; c++) { calls++; const d = sheet.getColumnGroupDepth(c); if (d > 0) { calls++; sheet.getRange(1, c).shiftColumnGroupDepth(-d); } }
  }
  // v1.1.172 (seen in a log: "Cards › groups (56 calls): 9 s"): none left now, and recorded so. Without a record, a sheet whose
  // build makes no groups (Cards) was searched whole every time
  all[name] = [];
  try { PropertiesService.getScriptProperties().setProperty(SHEET_GROUPS_PROPERTY, JSON.stringify(all)); } catch (error) { /* searched again next time */ }
  Logger.log('⏱ ' + name + ' › groups (' + calls + ' calls): ' + Math.round((Date.now() - started) / 1000) + ' s');
  return calls;
}

function clearSheetLeftovers(sheet) {
  const started = Date.now();
  try {
    const rows = Math.min(sheet.getMaxRows(), Math.max(sheet.getLastRow(), SHEET_LEFTOVER_ROWS));
    const area = sheet.getRange(1, 1, rows, sheet.getMaxColumns());
    area.setBorder(false, false, false, false, false, false);
    area.clearNote();   // v1.1.131
  } catch (error) {
    Logger.log('⚠️ ' + sheet.getName() + ': old borders and notes not cleared — ' + error);
  }
  Logger.log('⏱ ' + sheet.getName() + ' › old borders and notes: ' + Math.round((Date.now() - started) / 1000) + ' s');
}
function resetNumberFormats(sheet) {
  const rows = sheet.getMaxRows(), cols = sheet.getMaxColumns();
  const formats = sheet.getRange(1, 1, rows, cols).getNumberFormats();
  for (let c = 0; c < cols; c++) {
    let start = -1;
    for (let r = 0; r <= rows; r++) {
      const hidden = r < rows && formats[r][c] === ';;;';
      if (hidden && start < 0) start = r;
      if (!hidden && start >= 0) { sheet.getRange(start + 1, c + 1, r - start, 1).setNumberFormat(AUTOMATIC_NUMBER_FORMAT); start = -1; }
    }
  }
}

function resetDashboardSheet(sheet) {
  sheet.getCharts().forEach(c => sheet.removeChart(c));
  sheet.clearConditionalFormatRules();
  sheet.setFrozenRows(0);
  const all = sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns());
  all.breakApart();
  all.clearDataValidations();
  removeSheetGroups(sheet);   // v1.1.109; v1.1.134: before clear() (its fallback reads the last used row), where they were put
  // v1.1.131 (reported: note marks on empty cells): clear() and clearFormats() leave notes — each rebuild kept the notes
  // of every earlier layout (the rates, the cards, "Not spending" where they used to be); v1.1.132: and borders
  clearSheetLeftovers(sheet);
  sheet.clear();
  sheet.clearFormats();
  resetNumberFormats(sheet);   // v1.1.122
  sheet.showRows(1, sheet.getMaxRows());
  if (sheet.showColumns) sheet.showColumns(1, sheet.getMaxColumns());   // v1.1.116: the helpers' columns move
  sheet.setRowHeights(1, sheet.getMaxRows(), 21);
}

/**
 * v1.1.62: categories used in Transactions that are neither a default one nor a Custom Rule's (typed by hand in
 * Transactions, Bank Transfers or Incoming Transfers). The Dashboard only had rows for the named ones, so amounts in a
 * category typed by hand were in no row and no total. Exclude is never a row. Case and spaces are ignored, as SUMIFS
 * ignores case.
 */
function categoriesOnlyInTransactions(named) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const known = new Set(named.map(c => String(c).trim().toUpperCase())
    .concat([EXCLUDE_CATEGORY.toUpperCase(), INVESTMENT_CATEGORY.toUpperCase(), SPLIT_CATEGORY.toUpperCase()]));   // v1.1.70: never spending rows
  const out = [];
  sheet.getDataRange().getValues().slice(1).forEach(r => {
    const c = String(r[TX_COL.CATEGORY] === null || r[TX_COL.CATEGORY] === undefined ? '' : r[TX_COL.CATEGORY]).trim();
    if (c && !known.has(c.toUpperCase())) { known.add(c.toUpperCase()); out.push(c); }
  });
  return out.sort();
}

/**
 * v1.1.70: the Dashboard's category rows, by group — each group's row (the subtotal of its categories) followed by its
 * categories: [{group, cats}] and [{category, group}]. A category of your own goes under Other, before Unclassified.
 * A group with no category is left out. Pure.
 */
// v1.1.146: the month chart's labels in thousands ("RD$112K": full amounts overlapped); the income's currency before it
const DASH_CHART_LABEL_FMT = '"RD$"#,##0,"K";-"RD$"#,##0,"K";"RD$0"';   // v1.1.147: the axis's zero "RD$0" (was "RD$0K")
const DASH_INCOME_PREFIX = 'IF(CFG_INCOME_CURRENCY="DOP","RD$",IF(CFG_INCOME_CURRENCY="USD","US$",IF(CFG_INCOME_CURRENCY="EUR","€",CFG_INCOME_CURRENCY&" ")))';

function dashboardLines(categories) {
  const byGroup = {};
  categories.forEach(c => { const g = categoryGroup(c); (byGroup[g] = byGroup[g] || []).push(c); });
  if (byGroup.Other && byGroup.Other.indexOf(FALLBACK_CATEGORY) !== -1) {
    byGroup.Other = byGroup.Other.filter(c => c !== FALLBACK_CATEGORY).concat([FALLBACK_CATEGORY]);
  }
  const lines = [];
  CATEGORY_GROUPS.forEach(g => {
    const cats = byGroup[g] || [];
    if (!cats.length) return;
    lines.push({ group: g, cats: cats.length });
    cats.forEach(c => lines.push({ category: c, group: g }));
  });
  return lines;
}

/**
 * v1.1.116: the Year tab — every category by month (the heat map), and the numbers the Dashboard reads: each line's
 * month, the TOTAL, the share of net income and the fixed / variable subtotals. It was the folded bottom of the
 * Dashboard; there it forced every Dashboard column to a month's width. Built before the rest of the Dashboard, after
 * its controls (its formulas read DASH_YEAR_NUM, DASH_MONTH_NUM and the rates by name). → its row map.
 */
const YEAR_SHEET = 'Year';
function buildYearSheet(ss, lines, netRef) {
  const T = DASH_THEME, border = SpreadsheetApp.BorderStyle;
  let sheet = ss.getSheetByName(YEAR_SHEET);
  if (!sheet) sheet = ss.insertSheet(YEAR_SHEET);
  else {
    sheet.clearConditionalFormatRules();
    sheet.setFrozenRows(0); sheet.setFrozenColumns(0);
    sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns()).breakApart();
    sheet.clear(); sheet.clearFormats(); clearSheetLeftovers(sheet);   // v1.1.131–132: notes and borders of an earlier build
    resetNumberFormats(sheet);   // v1.1.122
  }
  const n = lines.length, colL = c => String.fromCharCode(64 + c), MONTHS12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const Y = { head: 4, first: 5 };
  Y.lastCat = Y.first + n - 1; Y.transfers = Y.lastCat + 1; Y.total = Y.transfers + 1;
  Y.pct = Y.total + 1; Y.fixed = Y.pct + 1; Y.variable = Y.fixed + 1;
  ensureRowCapacity(sheet, Y.variable + 2);
  ensureColumnCapacity(sheet, 24);
  const moneyFmt = '"RD$"#,##0;[Red]-"RD$"#,##0;"–"';
  const spend = `Transactions!$L:$L,"<>Card Payment",Transactions!$L:$L,"<>Cashback"`;
  const fxSum = criteria => [['DOP', null], ['USD', 'RATE_USD'], ['EUR', 'RATE_EUR'], ['COP', 'RATE_COP']]
    .map(([cur, r]) => `SUMIFS(Transactions!$D:$D,${criteria},Transactions!$E:$E,"${cur}")` + (r ? `*${r}` : '')).join('+');
  const monthCrit = L => `Transactions!$A:$A,">="&${L}$${Y.head},Transactions!$A:$A,"<"&EDATE(${L}$${Y.head},1)`;

  sheet.getRange(1, 1, Y.variable + 1, 24).setFontFamily('Roboto').setFontSize(10).setVerticalAlignment('middle');
  sheet.setColumnWidth(1, 14);
  sheet.setColumnWidth(2, 220);
  for (let c = 3; c <= 14; c++) sheet.setColumnWidth(c, 80);
  sheet.setColumnWidth(15, 100);
  sheet.setColumnWidth(16, 100);
  sheet.setColumnWidth(17, 70);
  sheet.setColumnWidth(24, 14);   // the margin, past the hidden R:W
  // band, and the helpers the formulas and the highlight read (hidden row 3)
  sheet.setRowHeight(1, 40);
  sheet.getRange(1, 1, 2, 24).setBackground(T.navy);
  sheet.getRange(1, 2, 1, 16).merge().setValue('📅  Year at a glance').setFontSize(18).setFontWeight('bold').setFontColor('#FFFFFF');
  sheet.getRange(2, 2, 1, 16).merge()
    .setFormula('="Every category by month  ·  " & $D$3 & "  ·  DOP-equivalent  ·  the Dashboard reads its numbers from here"')
    .setFontColor(T.band);
  sheet.getRange(3, 2).setValue('helpers (hidden row)');
  sheet.getRange(3, 3, 1, 2).setFormulas([['=DASH_MONTH_NUM', '=DASH_YEAR_NUM']]);
  sheet.hideRows(3);

  sheet.getRange(Y.head, 2).setValue('Category');
  sheet.getRange(Y.head, 3, 1, 12).setFormulas([MONTHS12.map(m => `=DATE($D$3,${m + 1},1)`)]).setNumberFormat('mmm');
  sheet.getRange(Y.head, 15, 1, 3).setValues([['Total', 'Usual month', 'Type']]);
  sheet.getRange(Y.head, 16).setNote('The average of the other months: all those of the year with spending, without the month chosen in the Dashboard. ' +
    'With fewer than three, the last months of the year before complete them. The bars of the Dashboard compare with this number.');
  sheet.getRange(Y.head, 2, 1, 16).setFontWeight('bold').setFontSize(8).setFontColor(T.muted).setBackground(T.soft)
    .setBorder(null, null, true, null, null, null, T.line, border.SOLID);
  sheet.getRange(Y.head, 3, 1, 15).setHorizontalAlignment('center');

  // PLAIN category names — SUMIFS criteria. A group's row (its name in capitals) adds up the categories under it
  sheet.getRange(Y.first, 2, n, 1).setValues(lines.map(x => [x.category || x.group.toUpperCase()]));
  sheet.getRange(Y.first, 3, n, 12).setFormulas(lines.map((x, i) => {
    const row = Y.first + i;
    if (!x.category) return MONTHS12.map(m => `=SUM(${colL(3 + m)}${row + 1}:${colL(3 + m)}${row + x.cats})`);
    return MONTHS12.map(m => '=' + fxSum(`Transactions!$F:$F,$B${row},${spend},` + monthCrit(colL(3 + m))));
  }));
  // the type of each category (Fixed / Variable): a group's row has none, so the subtotals count each category once
  sheet.getRange(Y.first, 17, n, 1).setValues(lines.map(x => [x.category ? (isFixedCategory(x.category) ? 'Fixed' : 'Variable') : '']));
  const groupRows = lines.map((x, i) => x.category ? null : Y.first + i).filter(r => r);
  sheet.getRange(Y.transfers, 2).setValue('Transfers (uncategorized)');
  sheet.getRange(Y.transfers, 3, 1, 12).setFormulas([MONTHS12.map(m =>
    '=' + fxSum(`Transactions!$L:$L,"Transfer",Transactions!$F:$F,"",` + monthCrit(colL(3 + m))))]);
  sheet.getRange(Y.first, 15, n + 1, 1).setFormulas(Array.from({ length: n + 1 }, (_, i) => [`=SUM(C${Y.first + i}:N${Y.first + i})`]));
  sheet.getRange(Y.total, 2).setValue('TOTAL');
  sheet.getRange(Y.total, 3, 1, 13).setFormulas([Array.from({ length: 13 }, (_, k) =>   // groups + transfers
    `=SUM(${groupRows.concat([Y.transfers]).map(r => colL(3 + k) + r).join(',')})`)]);
  sheet.getRange(Y.pct, 2).setValue('% of net income');
  sheet.getRange(Y.pct, 3, 1, 13).setFormulas([Array.from({ length: 13 }, (_, k) => k < 12
    ? `=IFERROR(${colL(3 + k)}${Y.total}/${netRef},0)`
    : `=IFERROR(AVERAGEIF(C${Y.pct}:N${Y.pct},">0"),0)`)]);
  const flags = `$Q$${Y.first}:$Q$${Y.lastCat}`;
  sheet.getRange(Y.fixed, 2, 2, 1).setValues([['Subtotal fixed'], ['Subtotal variable']]);
  sheet.getRange(Y.fixed, 3, 2, 13).setFormulas(['Fixed', 'Variable'].map((kind, j) =>
    Array.from({ length: 13 }, (_, k) => k < 12
      ? `=SUMPRODUCT((${flags}="${kind}")*(${colL(3 + k)}${Y.first}:${colL(3 + k)}${Y.lastCat}))`
      : `=SUM(C${Y.fixed + j}:N${Y.fixed + j})`)));
  // v1.1.174 (found simulating January 2027): a usual month is the average of the OTHER months of the year on show, and in
  // January there is none: every bar of the Dashboard red and no "vs. usual" until February, with January alone. While the
  // year has fewer than three others, the last months of the year before complete them (the emails use the three months
  // before, whatever the year). Hidden: R:T that year's October, November and December; U:V what they add to each row for the
  // month on show and for the month running; row 3, how many others there are (E, G) and how many months it is over (F, H)
  const beforeCol = 18, rowsN = Y.variable - Y.first + 1;
  sheet.getRange(Y.head, beforeCol, 1, 3).setFormulas([[-2, -1, 0].map(m => `=DATE($D$3,${m},1)`)]);
  sheet.getRange(Y.first, beforeCol, rowsN, 3).setFormulas(Array.from({ length: rowsN }, (_, i) => {
    const row = Y.first + i, x = lines[i];
    return [0, 1, 2].map(k => {
      const L = colL(beforeCol + k);
      if (row === Y.transfers) return '=' + fxSum(`Transactions!$L:$L,"Transfer",Transactions!$F:$F,"",` + monthCrit(L));
      if (row === Y.total) return `=SUM(${groupRows.concat([Y.transfers]).map(r => L + r).join(',')})`;
      if (row === Y.pct) return '=0';
      if (row > Y.pct) return `=SUMPRODUCT((${flags}="${row === Y.fixed ? 'Fixed' : 'Variable'}")*(${L}${Y.first}:${L}${Y.lastCat}))`;
      return x.category ? '=' + fxSum(`Transactions!$F:$F,$B${row},${spend},` + monthCrit(L)) : `=SUM(${L}${row + 1}:${L}${row + x.cats})`;
    });
  }));
  const totals = `$C$${Y.total}:$N$${Y.total}`;
  const withSpending = n => ['T', 'S', 'R'].map((L, k) => `IF(AND(${n}<=${2 - k},$${L}$${Y.total}>0),1,0)`).join('+');
  sheet.getRange(3, 5, 1, 4).setFormulas([[
    `=COUNTIF(${totals},">0")-IF(INDEX(${totals},1,$C$3)>0,1,0)`, `=$E$3+${withSpending('$E$3')}`,
    `=COUNTIF(${totals},">0")-IF($D$3=YEAR(TODAY()),IF(INDEX(${totals},1,MONTH(TODAY()))>0,1,0),0)`, `=$G$3+${withSpending('$G$3')}`]]);
  sheet.getRange(Y.first, 21, rowsN, 2).setFormulas(Array.from({ length: rowsN }, (_, i) => ['$E$3', '$G$3'].map(n =>
    '=' + ['T', 'S', 'R'].map((L, k) => `IF(${n}<=${2 - k},$${L}${Y.first + i},0)`).join('+'))));
  // v1.1.176 (asked: where to see each category's average): P, the usual month — it was only in the Dashboard's hidden
  // column M, which now reads it from here: one number for the column, the bars and the cards. v1.1.177: a month below
  // zero (a refund) is subtracted, as both emails do; left out, the categories added up to more than their group
  sheet.getRange(Y.first, 16, rowsN, 1).setFormulas(Array.from({ length: rowsN }, (_, i) => {
    const r = Y.first + i, months = `$C$${r}:$N$${r}`;
    return [r === Y.pct ? `=IFERROR($P$${Y.total}/${netRef},0)`
      : `=IFERROR((SUM(${months})-INDEX(${months},1,$C$3)+$U$${r})/$F$3,0)`];
  }));
  // v1.1.175: W, each fixed category's usual cost not paid yet this month, over the three months before — exactly the daily
  // email's (computeDailySummary, pendingFixed). As one sum, a fixed cost above its usual hid another one still to pay
  const back = (r, k) => `IF(MONTH(TODAY())>${k},INDEX($C$${r}:$N$${r},1,MAX(1,MONTH(TODAY())-${k})),INDEX($R$${r}:$T$${r},1,MIN(3,MAX(1,3+MONTH(TODAY())-${k}))))`;
  sheet.getRange(3, 9).setFormula('=' + [1, 2, 3].map(k => `IF(${back(Y.total, k)}=0,0,1)`).join('+'));
  sheet.getRange(Y.first, 23, n, 1).setFormulas(lines.map((x, i) => [x.category && isFixedCategory(x.category)
    ? `=MAX(0,IFERROR((${[1, 2, 3].map(k => back(Y.first + i, k)).join('+')})/$I$3,0)-INDEX($C$${Y.first + i}:$N$${Y.first + i},1,MONTH(TODAY())))` : '=0']));
  sheet.getRange(Y.fixed, 23).setFormula(`=SUM(W${Y.first}:W${Y.lastCat})`);
  sheet.hideColumns(beforeCol, 6);
  // the look
  sheet.getRange(Y.first, 3, Y.variable - Y.first + 1, 14).setNumberFormat(moneyFmt).setFontSize(9);
  sheet.getRange(Y.pct, 3, 1, 14).setNumberFormat('0.0%');
  sheet.getRange(Y.first, 2, n + 1, 1).setFontSize(9);
  sheet.getRange(Y.first, 15, n + 1, 2).setFontWeight('bold');
  sheet.getRange(Y.first, 17, n, 1).setFontSize(8).setFontColor(T.muted).setHorizontalAlignment('center');
  sheet.getRange(Y.first, 2, n + 1, 16).setBackgrounds(Array.from({ length: n + 1 }, (_, i) => new Array(16).fill(i % 2 ? T.stripe : '#FFFFFF')));
  groupRows.forEach(r => sheet.getRange(r, 2, 1, 16).setFontWeight('bold').setBackground(T.soft)
    .setBorder(true, null, null, null, null, null, T.line, border.SOLID));
  sheet.getRange(Y.transfers, 2, 1, 16).setFontStyle('italic');
  sheet.getRange(Y.total, 2, 1, 16).setFontWeight('bold').setBackground(T.total)
    .setBorder(true, null, null, null, null, null, T.accent, border.SOLID);
  sheet.getRange(Y.pct, 2, 3, 16).setFontSize(8).setFontColor(T.muted);
  const cf = () => SpreadsheetApp.newConditionalFormatRule();
  sheet.setConditionalFormatRules([
    cf().whenFormulaSatisfied('=COLUMN()-2=$C$3').setBackground(T.highlight).setBold(true)
      .setRanges([sheet.getRange(Y.head, 3, 1, 12), sheet.getRange(Y.total, 3, 1, 12)]).build(),
    // the categories only — a group's subtotal would turn every category pale next to it
    cf().setGradientMinpoint('#FFFFFF').setGradientMaxpoint(T.heat)
      .setRanges(groupRows.map(r => sheet.getRange(r + 1, 3, lines[r - Y.first].cats, 12))).build()
  ]);
  // v1.1.118 (reported: "you can't freeze columns which contain only part of a merged cell"): the band's title is merged
  // B:Q, so freezing A:B cut it and the whole Dashboard build stopped. The grid fits the width: only its rows are frozen.
  sheet.setFrozenRows(Y.head);
  sheet.setHiddenGridlines(true);
  sheet.setTabColor(TAB_COLORS[YEAR_SHEET]);
  Y.sheet = sheet;
  return Y;
}

function buildOrRefreshDashboard() {
  const timeLap = lapTimer('Dashboard');   // v1.1.172
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const config = getConfig();
  const userEmail = config ? config.email : '';
  refreshAutoDeductions();   // v1.1.24: DOP automatic mode follows the current payroll parameters
  ensureConfigNamedRanges();

  let sheet = ss.getSheetByName(DASH_SHEET);
  const inputs = readDashboardInputs(ss, sheet);
  if (!sheet) sheet = ss.insertSheet(DASH_SHEET);
  else resetDashboardSheet(sheet);
  // v1.1.125: 🖥️ Display size — wide: a third panel in S:X (the month chart and its table, open), two more cards. No
  // merge may cross the hidden helpers M:R; the month table's columns are MT's
  const wide = displaySize() === 'WIDE';
  const lastCol = wide ? 25 : 12;
  ensureColumnCapacity(sheet, lastCol);

  const T = DASH_THEME;
  const now = new Date();
  const year = inputs.year;   // v1.1.95: a number, or "Current year" (the formulas read the helper E3)
  const rate = key => (Number(inputs[key]) > 0 ? Number(inputs[key]) : DASH_DEFAULT_RATES[key]);
  const moneyFmt = '"RD$"#,##0;[Red]-"RD$"#,##0;"–"';
  const MONTHS12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const named = getCategories().concat(userEmail ? getCustomCategoryNames(userEmail) : []);
  const categories = named.concat(categoriesOnlyInTransactions(named));   // v1.1.62
  const banks = Object.keys(BANK_PATTERNS).filter(b => !(config && config.banksToTrack) || config.banksToTrack[b]);
  const lines = dashboardLines(categories);                         // v1.1.70: groups, each followed by its categories
  const n = lines.length;
  const put = (range, v) => (typeof v === 'string' && v.charAt(0) === '=') ? range.setFormula(v) : range.setValue(v);
  const border = SpreadsheetApp.BorderStyle;

  // ---- row map (v1.1.116: the mock's layout — left B:F, right H:K, hidden helpers M:R; the year grid on its own tab)
  const R = { kpiLabel: 7, kpiValue: 8, kpiNote: 9, kpiNote2: 10, sec1: 12, head1: 13, catFirst: 14 };
  R.catLast = R.catFirst + n - 1;
  R.transfers = R.catLast + 1;
  R.total = R.transfers + 1;
  R.legend = R.total + 1;
  R.incHead = R.legend + 2; R.income = R.incHead + 1; R.netDop = R.income + 7;     // 8 rows, folded; the last the net
  R.cardHead = 12; R.cardFirst = 13; R.cardLast = R.cardFirst + 2 * DASH_CARDSUM_ROWS - 1;   // two rows a card
  R.bankHead = R.cardLast + 2; R.bankFirst = R.bankHead + 1; R.bankLast = R.bankFirst + Math.max(banks.length, 1) - 1;
  R.moveHead = R.bankLast + 2; R.moveFirst = R.moveHead + 1; R.moveLast = R.moveFirst + DASH_MOVEMENTS.length - 1;
  R.fvHead = R.moveLast + 1; R.fvBar = R.fvHead + 1; R.fvText = R.fvHead + 2; R.fvUsual = R.fvHead + 3;
  R.monthsHead = Math.max(R.netDop, R.fvUsual) + 2;
  R.chartFirst = R.monthsHead + 1;
  R.monthsLabel = R.chartFirst + DASH_CHART_ROWS;                  // the folded table's title (its + is here)
  R.monthsCols = R.monthsLabel + 1; R.monthsFirst = R.monthsCols + 1; R.monthsLast = R.monthsFirst + 11;
  R.yearLink = R.monthsLast + 2;
  R.notesLast = R.yearLink;
  if (wide) {   // v1.1.125: the months at the right from the categories' title down; income & deductions under all three
    R.monthsHead = R.sec1; R.chartFirst = R.monthsHead + 1; R.monthsLabel = R.chartFirst + DASH_CHART_ROWS;
    R.monthsCols = R.monthsLabel + 1; R.monthsFirst = R.monthsCols + 1; R.monthsLast = R.monthsFirst + 11; R.yearLink = R.monthsLast + 2;
    R.incHead = Math.max(R.legend, R.moveLast, R.yearLink) + 2; R.income = R.incHead + 1; R.netDop = R.income + 7;
    R.fvBar = R.kpiValue;   // fixed and variable, hidden in Q:R, for their card
    R.notesLast = R.netDop;
  }
  // the month table's columns: FHD B:F under the chart; wide S:W
  const MT = wide ? { c1: 19, c2: 24 } : { c1: 2, c2: 11 };
  const mtSpent = columnLetter(MT.c1 + 2);
  ensureRowCapacity(sheet, R.notesLast + 2);

  // the cells the formulas read: month, period, year (hidden row 3), the rates (row 4, inside the band)
  const MONTH_NUM = '$C$3', PERIOD = '$D$3', ELAPSED = '$H$3', NET_DOP = `$D$${R.netDop}`;
  const BAND = dashBand(wide);   // v1.1.130: the month and year in the middle, the rates at the far right
  const [USD, EUR, COP] = BAND.rateCols.map(c => dashA1(2, c));
  const fxSum = criteria => [['DOP', null], ['USD', USD], ['EUR', EUR], ['COP', COP]]
    .map(([cur, r]) => `SUMIFS(Transactions!$D:$D,${criteria},Transactions!$E:$E,"${cur}")` + (r ? `*${r}` : ''))
    .join('+');
  const periodCrit = `Transactions!$A:$A,">="&${PERIOD},Transactions!$A:$A,"<"&EDATE(${PERIOD},1)`;
  const spend = `Transactions!$L:$L,"<>Card Payment",Transactions!$L:$L,"<>Cashback"`;
  const notCats = `Transactions!$F:$F,"<>Exclude",Transactions!$F:$F,"<>${INVESTMENT_CATEGORY}",Transactions!$F:$F,"<>${SPLIT_CATEGORY}"`;

  // ---- helpers for the look
  const section = (row, c1, c2, text) => {
    put(sheet.getRange(row, c1, 1, c2 - c1 + 1).merge(), text);
    sheet.getRange(row, c1, 1, c2 - c1 + 1).setFontWeight('bold').setFontSize(11).setFontColor(T.navy).setBackground(T.panel)
      .setBorder(null, null, true, null, null, null, T.line, border.SOLID);
    // v1.1.112: a title of the right column shares its row with a category: a taller row would stretch the category too
    if (c1 < 8) sheet.setRowHeight(row, 28);
  };
  const tableHead = (row, c1, labels) => sheet.getRange(row, c1, 1, labels.length).setValues([labels])
    .setFontWeight('bold').setFontSize(8).setFontColor(T.muted).setBackground(T.soft)
    .setBorder(null, null, true, null, null, null, T.line, border.SOLID);
  const stripe = (row, c1, rows, cols) => sheet.getRange(row, c1, rows, cols).setBackgrounds(
    Array.from({ length: rows }, (_, i) => new Array(cols).fill(i % 2 ? T.stripe : '#FFFFFF')));
  const totalRow = (row, c1, cols) => sheet.getRange(row, c1, 1, cols).setFontWeight('bold').setBackground(T.total)
    .setBorder(true, null, null, null, null, null, T.accent, border.SOLID);
  const bar = (value, max, color) => `=SPARKLINE(${value},{"charttype","bar";"max",${max};"color1","${color}"})`;

  // ---- canvas: a grey page (v1.1.113); every block paints itself white on it
  sheet.getRange(1, 1, R.notesLast + 1, Math.max(18, lastCol)).setFontFamily('Roboto').setFontSize(10).setVerticalAlignment('middle');
  sheet.getRange(1, 1, R.notesLast + 1, lastCol).setBackground(T.page);
  const lineLabel = x => x.category ? '      ' + getCategoryWithIcon(x.category) : x.group.toUpperCase();   // v1.1.70
  const longestB = Math.max.apply(null, lines.map(x => lineLabel(x).length).concat([26]));
  (wide ? DASH_COLUMN_WIDTHS_WIDE : DASH_COLUMN_WIDTHS).forEach((w, i) => sheet.setColumnWidth(i + 1, w));
  sheet.setColumnWidth(2, Math.min(320, Math.max(200, Math.round(longestB * 7.2) + 30)));   // v1.1.24: B fits its labels
  sheet.hideColumns(13, 6);   // M:R — the usual month, the chart's series, by bank before sorting, fixed / variable

  // ---- 1-5 the band: title, the month and year, the rates
  sheet.setRowHeight(1, 44);
  sheet.setRowHeight(2, 24);
  sheet.setRowHeight(4, 28);
  sheet.setRowHeight(5, 18);
  sheet.getRange(1, 1, 5, lastCol).setBackground(T.navy);
  sheet.getRange(1, 2, 1, 5).merge().setValue('💰  Financial Tracker').setFontSize(20).setFontWeight('bold').setFontColor('#FFFFFF');
  sheet.getRange(2, 2, 1, BAND.subtitleCols).merge()   // v1.1.116: which month, and on what day of it (v1.1.130: FHD, B:C)
    .setFormula(`=TEXT(${PERIOD},"mmmm yyyy") & IF(TEXT(${PERIOD},"yyyymm")=TEXT(TODAY(),"yyyymm"),"  ·  day " & DAY(TODAY()) & " of " & DAY(EOMONTH(TODAY(),0)),"") & "  ·  amounts in DOP-equivalent"`)
    .setFontColor(T.band);
  const label = (row, col, text) => sheet.getRange(row, col).setValue(text).setFontWeight('bold').setHorizontalAlignment('right').setFontColor('#FFFFFF');
  const input = range => range.setBackground(T.input).setFontColor(T.navy).setFontWeight('bold').setHorizontalAlignment('center')
    .setBorder(true, true, true, true, null, null, T.inputBorder, border.SOLID);
  // the month and the year (v1.1.130: where dashBand puts them; an input over two columns is merged), rows as low as a dropdown
  const box = ([r, c1, c2]) => (c2 > c1 ? sheet.getRange(r, c1, 1, c2 - c1 + 1).merge() : sheet.getRange(r, c1));
  label(BAND.monthLabel[0], BAND.monthLabel[1], '📅  Month');
  input(box(BAND.month).setValue(inputs.month).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList([DASH_CURRENT_MONTH].concat(DASH_MONTHS), true).setAllowInvalid(false).build()));
  label(BAND.yearLabel[0], BAND.yearLabel[1], 'Year');
  input(box(BAND.year).setValue(year)   // v1.1.100: wide enough for "Current year" (≥ 110 px)
    .setNumberFormat('0').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(dashboardYearOptions(year, now.getFullYear()), true).setAllowInvalid(false).build()));
  const MONTH_CELL = dashA1(BAND.month[0], BAND.month[1]), YEAR_CELL = dashA1(BAND.year[0], BAND.year[1]);

  // 3: hidden helpers — month, period, year; this month so far and the same days of the month before; the month gone
  const monthList = DASH_MONTHS.map(m => `"${m}"`).join(',');
  sheet.getRange('B3').setValue('helpers (hidden row)');
  sheet.getRange('C3').setFormula(`=IF(${MONTH_CELL}="${DASH_CURRENT_MONTH}",MONTH(TODAY()),MATCH(${MONTH_CELL},{${monthList}},0))`);
  sheet.getRange('E3').setFormula(dashYearFormula(YEAR_CELL));
  sheet.getRange('D3').setFormula('=DATE($E$3,$C$3,1)');
  // v1.1.116: spending so far — what the TOTAL counts: no payment, cashback, Exclude, investment or split row; money
  // received only when it has a category (it lowers that category)
  const soFar = (from, to) => `(${fxSum(`${spend},Transactions!$L:$L,"<>Incoming",${notCats},Transactions!$A:$A,">="&${from},Transactions!$A:$A,"<"&${to}`)})+` +
    `(${fxSum(`Transactions!$L:$L,"Incoming",Transactions!$F:$F,"<>",${notCats},Transactions!$A:$A,">="&${from},Transactions!$A:$A,"<"&${to}`)})`;
  sheet.getRange('F3').setFormula('=' + soFar(PERIOD, `(${PERIOD}+DAY(TODAY()))`));
  // the same days of the month before — never past its end (on Oct 31, September's 30 days, not into October)
  sheet.getRange('G3').setFormula('=' + soFar(`EDATE(${PERIOD},-1)`, `(EDATE(${PERIOD},-1)+MIN(DAY(TODAY()),DAY(EOMONTH(EDATE(${PERIOD},-1),0))))`));
  sheet.getRange('H3').setFormula(`=MAX(0,MIN(1,(TODAY()-${PERIOD}+1)/DAY(EOMONTH(${PERIOD},0))))`);
  sheet.hideRows(3);

  // the rates (v1.1.129: together, each with its currency in the cell and Google's under it; v1.1.130: at the far right,
  // on row 2, Google's on row 4); GOOGLEFINANCE's numbers in the hidden row 3 (RATE_GOOGLE)
  label(2, BAND.rateLabel[1], '💱  DOP per 1');
  [['usd', 'USDDOP', '"USD "0.00##'], ['eur', 'EURDOP', '"EUR "0.00##'], ['cop', 'COPDOP', '"COP "0.0000']]
    .forEach(([key, pair, fmt], i) => {
      const col = BAND.rateCols[i];
      input(sheet.getRange(2, col).setValue(rate(key)).setNumberFormat(fmt).setDataValidation(SpreadsheetApp.newDataValidation()
        .requireNumberGreaterThan(0).setAllowInvalid(false).build()));
      sheet.getRange(3, col).setFormula(`=IFERROR(GOOGLEFINANCE("CURRENCY:${pair}"),"")`);
      sheet.getRange(4, col).setFormula(`=IFERROR("Google "&TEXT(${columnLetter(col)}3,"0.00##"),"")`)
        .setFontSize(8).setFontColor(T.band).setHorizontalAlignment('center');
    });
  sheet.getRange(BAND.edited[0], BAND.edited[1]).setValue(inputs.ratesUpdated !== null ? inputs.ratesUpdated : '—').setNumberFormat(DASH_RATES_EDITED_FMT)
    .setFontSize(8).setFontColor(T.band).setHorizontalAlignment('right')
    .setNote('While no rate is edited, the daily run copies Google\'s rates into the yellow cells. Edit one and they stay ' +
      'yours (the date is stamped here); delete the date to let them follow Google again.');
  sheet.getRange('B4').setValue('Yellow cells are yours to edit — everything else updates by itself.')
    .setFontSize(8).setFontStyle('italic').setFontColor(T.band);

  const nameRange = (key, a1) => setNamedRangeSafe(ss, DASH_NAMES[key], sheet.getRange(a1));
  const a1 = (r, c) => columnLetter(c) + r;
  nameRange('month', a1(BAND.month[0], BAND.month[1])); nameRange('year', a1(BAND.year[0], BAND.year[1]));
  nameRange('monthNum', 'C3'); nameRange('periodStart', 'D3'); nameRange('yearNum', 'E3');
  ['usd', 'eur', 'cop'].forEach((key, i) => nameRange(key, a1(2, BAND.rateCols[i])));
  nameRange('ratesUpdated', a1(BAND.edited[0], BAND.edited[1]));
  nameRange('googleRates', a1(3, BAND.rateCols[0]) + ':' + a1(3, BAND.rateCols[2]));
  sheet.setRowHeight(6, 10);

  timeLap('reset and title band');
  // ---- the Year tab: every number below reads from it (built now: its formulas read the names just set)
  const Y = buildYearSheet(ss, lines, `Dashboard!${NET_DOP}`);
  const yr = r => `Year!$C$${r}:$N$${r}`;
  const ofMonth = r => `INDEX(${yr(r)},1,${MONTH_NUM})`;
  // v1.1.146: the current calendar month's pace and the usual months without it (hidden row 3: L pace, M the month
  // table's average of the other months, N the fixed costs still to pay). Fixed costs count once (and those of a usual month
  // not paid yet are added); only the rest is extrapolated — the daily email's pace (v1.1.65). It was linear: a rent
  // paid on day 1 counted as if paid every day.
  const curYear = `$E$3=YEAR(TODAY())`;
  // v1.1.174: both averages are over the other months with spending, plus the last ones of the year before (Year, U:V and row 3)
  const withoutCurrent = r => `IFERROR((SUM(${yr(r)})-IF(${curYear},INDEX(${yr(r)},1,MONTH(TODAY())),0)+Year!$V$${r})/Year!$H$3,0)`;
  const curOf = r => `INDEX(${yr(r)},1,MONTH(TODAY()))`;
  sheet.getRange('N3').setFormula(`=Year!$W$${Y.fixed}`);   // v1.1.175: the fixed costs still to pay, as the email's pace
  sheet.getRange('L3').setFormula(`=IF(${curYear},${curOf(Y.fixed)}+$N$3+${curOf(Y.transfers)}+` +
    `${curOf(Y.variable)}/DAY(TODAY())*DAY(EOMONTH(TODAY(),0)),"")`);
  const PACE = '$L$3';
  // v1.1.147 (reported: "Restaurants ▲80%" where the email said about +40%): a usual month is the average of the year's
  // OTHER months with spending — the month on show (half of it, while it runs) lowered it
  // v1.1.163: over every other month with any spending, as the emails do — over the category's own months, a yearly trip was
  // "usual" every month, and the categories' usual months added up to more than the average month
  const usualOf = r => `Year!$P$${r}`;   // v1.1.176: computed and shown in the Year tab

  timeLap('Year tab');
  // ---- 7-10 KPI cards: B · C · D:F · H · I:K
  const gt = Y.total;
  const fixedCell = `$Q$${R.fvBar}`, varCell = `$R$${R.fvBar}`;   // fixed and variable this month (hidden)
  const thisMonth = `TEXT(${PERIOD},"yyyymm")=TEXT(TODAY(),"yyyymm")`;
  const kpis = [
    { c1: 2, c2: 2, label: 'NET INCOME', value: `=${NET_DOP}`, fmt: moneyFmt,
      note: '="Gross " & TEXT(CFG_MONTHLY_INCOME,"#,##0") & " " & CFG_INCOME_CURRENCY & IF(D' + (R.income + 5) + '>0," + other income","") & ' +
        'IF(D' + (R.income + 6) + '>0," − other deductions","") & " / month"' },
    { c1: 3, c2: 3, label: `="SPENT  ·  " & UPPER(TEXT(${PERIOD},"mmm yyyy"))`, value: `=$D$${R.total}`, fmt: moneyFmt,
      // v1.1.116: while the month runs, against the same days of the month before, and its pace
      note: `=IF(${thisMonth},"vs. "&TEXT(EDATE(${PERIOD},-1),"mmm")&" at day "&DAY(TODAY())&": "&IFERROR(TEXT($F$3/$G$3-1,"▲ 0%;▼ 0%;= 0%"),"—")&` +
        `IF(DAY(TODAY())<${SUMMARY_PACE_FROM_DAY},"  ·  pace from day ${SUMMARY_PACE_FROM_DAY}","  ·  pace RD$"&TEXT(${PACE},"#,##0")),` +   // v1.1.174: as the email
        `IFERROR("vs. previous month: "&TEXT(INDEX(${yr(gt)},1,${MONTH_NUM})/IF(${MONTH_NUM}=1,Year!$T$${gt},INDEX(${yr(gt)},1,MAX(1,${MONTH_NUM}-1)))-1,"▲ 0%;▼ 0%;= 0%"),"vs. previous month: —"))` },   // v1.1.174: January's is December
    { c1: 4, c2: 6, label: '% OF INCOME SPENT', value: `=IFERROR($D$${R.total}/${NET_DOP},0)`, fmt: '0%',
      // v1.1.161 (reported: the bar stayed at one side): the spent part of the income, then grey up to all of it — the whole
      // width. It ended at how much of the month has gone, which the line under it says. Orange when that line warns
      note: `=SPARKLINE({MIN(MAX($D$8,0),1),1-MIN(MAX($D$8,0),1)},{"charttype","bar";"max",1;` +
        `"color1",IF(IF(${ELAPSED}<1,$D$8<=${ELAPSED}+0.05,$D$8<=1),"${T.good}","${T.warn}");"color2","${T.usual}"})`,
      note2: `=IF(${ELAPSED}<1,"month "&TEXT(${ELAPSED},"0%")&" gone  ·  "&IF($D$8<=${ELAPSED}+0.05,"✓ on track","⚠ ahead of the month"),` +
        `IF($D$8<=1,"✓ within the income","⚠ over the income"))` },
    { c1: 8, c2: 8, label: 'REMAINING', value: `=${NET_DOP}-$D$${R.total}`, fmt: moneyFmt, note: 'Net income − spending this month' },
    { c1: 9, c2: 11, label: 'TO REVIEW', value: `=$D$${R.transfers}`, fmt: moneyFmt,
      note: `=IFERROR(COUNTIFS(Transactions!$L:$L,"Transfer",Transactions!$F:$F,"",${periodCrit}),0)&" transfers without a category"&` +
        `IFERROR("  ·  "&COUNTIF(Unrecognized!$G:$G,"New")&" emails not read","")` }
  ];
  if (wide) {   // v1.1.125: two more cards over the third panel
    kpis.push({ c1: 19, c2: 21, label: 'FIXED VS. VARIABLE', fmt: '@',
      value: `=SPARKLINE({${fixedCell},${varCell}},{"charttype","bar";"max",MAX(${fixedCell}+${varCell},1);"color1","${T.navy}";"color2","${T.accent}"})`,
      note: `="Fixed RD$"&TEXT(${fixedCell},"#,##0")&" · "&TEXT(IFERROR(${fixedCell}/(${fixedCell}+${varCell}),0),"0%")&"   ·   Variable RD$"&` +
        `TEXT(${varCell},"#,##0")&" · "&TEXT(IFERROR(${varCell}/(${fixedCell}+${varCell}),0),"0%")`,
      note2: `="Variable in a usual month: RD$"&TEXT(${usualOf(Y.variable)},"#,##0")` });
    kpis.push({ c1: 22, c2: 24, label: 'INCOME & DEDUCTIONS', fmt: '@',
      value: `="gross "&${DASH_INCOME_PREFIX}&TEXT(CFG_MONTHLY_INCOME,"#,##0")&"  →  net RD$"&TEXT(${NET_DOP},"#,##0")`,   // v1.1.146: currencies
      note: `="ARS "&TEXT(D${R.income + 1},"#,##0")&" · AFP "&TEXT(D${R.income + 2},"#,##0")&" · "&IF(CFG_INCOME_CURRENCY="DOP","ISR","tax")&" "&` +
        `TEXT(D${R.income + 3},"#,##0")&" · other +"&TEXT(D${R.income + 5},"#,##0")&" / −"&TEXT(D${R.income + 6},"#,##0")`,
      note2: 'the lines: + at the left, under the panels' });
  }
  sheet.setRowHeight(R.kpiLabel, 22);
  sheet.setRowHeight(R.kpiValue, 38);
  sheet.setRowHeight(R.kpiNote, 20);
  sheet.setRowHeight(R.kpiNote2, 20);
  kpis.forEach(k => {
    const w = k.c2 - k.c1 + 1;
    const block = sheet.getRange(R.kpiLabel, k.c1, 4, w);
    if (w > 1) block.mergeAcross();   // never merge a single column
    block.setBackground(T.panel).setHorizontalAlignment('center')   // v1.1.160 (requested): as the cards of Holdings
      .setBorder(null, true, null, true, null, null, T.page, border.SOLID_THICK);
    sheet.getRange(R.kpiLabel, k.c1, 1, w).setBorder(true, null, null, null, null, null, T.accent, border.SOLID_THICK);
    put(sheet.getRange(R.kpiLabel, k.c1), k.label);
    sheet.getRange(R.kpiLabel, k.c1).setFontSize(8).setFontWeight('bold').setFontColor(T.muted);
    put(sheet.getRange(R.kpiValue, k.c1), k.value);
    sheet.getRange(R.kpiValue, k.c1).setFontSize(20).setFontWeight('bold').setFontColor(T.navy).setNumberFormat(k.fmt);
    put(sheet.getRange(R.kpiNote, k.c1), k.note);
    if (k.note2) put(sheet.getRange(R.kpiNote2, k.c1), k.note2);
    sheet.getRange(R.kpiNote, k.c1, 2, 1).setFontSize(8).setFontColor(T.muted);
  });
  if (wide) sheet.getRange(R.kpiValue, 22).setFontSize(14);   // the income card's line
  sheet.setRowHeight(11, 10);

  // ---- 12+ left: where the money went — the bar first, then the amount, its share, and against the usual month
  section(R.sec1, 2, 6, `="Where the money went  ·  " & TEXT(${PERIOD},"mmmm yyyy")`);
  tableHead(R.head1, 2, ['Category', 'this month vs. its usual month', 'Spent', '%', 'vs. usual']);
  sheet.getRange(R.head1, 4, 1, 3).setHorizontalAlignment('right');
  const leftRows = lines.map((x, i) => ({ label: lineLabel(x), g: Y.first + i, isGroup: !x.category, kind: x.category ? 'cat' : 'group' }));
  leftRows.push({ label: '↔️ Transfers (uncategorized)', g: Y.transfers, isGroup: true, kind: 'transfers' });
  const rowsOf = (kind, col) => leftRows.map((x, i) => (kind === 'cat' ? x.kind === 'cat' : x.kind !== 'cat') ? col + (R.catFirst + i) : null).filter(c => c);
  const catMax = `MAX(MAX(${rowsOf('cat', 'D').join(',')}),MAX(${rowsOf('cat', 'M').join(',')}),1)`;
  const groupMax = `MAX(MAX(${rowsOf('group', 'D').join(',')}),1)`;
  sheet.getRange(R.catFirst, 2, leftRows.length, 1).setValues(leftRows.map(x => [x.label]));
  sheet.getRange(R.catFirst, 4, leftRows.length, 2).setFormulas(leftRows.map((x, i) =>
    [`=${ofMonth(x.g)}`, `=IFERROR(D${R.catFirst + i}/$D$${R.total},0)`]));
  sheet.getRange(R.catFirst, 13, leftRows.length, 1).setFormulas(leftRows.map(x => [`=MAX(0,${usualOf(x.g)})`]));   // v1.1.177: more refunds than purchases draw no bar
  // v1.1.113: a category's bar in two parts — this month up to the smaller of it and its usual month, then grey up to the
  // usual month (under it) or red past it (over it): a bar can't draw the mock's marker line
  sheet.getRange(R.catFirst, 3, leftRows.length, 1).setFormulas(leftRows.map((x, i) => {
    const r = R.catFirst + i;
    if (x.kind !== 'cat') return [bar(`D${r}`, groupMax, x.kind === 'group' ? T.navy : T.grey)];
    return [`=SPARKLINE({MIN(D${r},M${r}),ABS(D${r}-M${r})},{"charttype","bar";"max",${catMax};"color1","${T.accent}";` +
      `"color2",IF(D${r}>M${r},IF(Year!$F$3=0,"${T.accent}","${T.over}"),"${T.usual}")})`];   // v1.1.174: no month to compare with yet is not "past it"
  }));
  sheet.getRange(R.total, 2).setValue('TOTAL spent');
  // v1.1.70: the grid's TOTAL for the month (groups + transfers) — a SUM of this column would count each group twice
  sheet.getRange(R.total, 4, 1, 2).setFormulas([[`=${ofMonth(gt)}`, `=IF(D${R.total}>0,1,0)`]]);
  sheet.getRange(R.total, 13).setFormula(`=${usualOf(gt)}`);
  // v1.1.111: this month against its usual month (▲ red, ▼ green by the rules below); nothing when either is 0.
  // v1.1.169 (requested): while the month runs, only what is past the WHOLE usual month, as the red of the bar; under it,
  // nothing. Since v1.1.146 it was against a usual month by this day: "Groceries ▲30%" in red beside a bar still under its
  // usual month (the early warning stays in SPENT's pace). A past month, ▲ and ▼. Rounded: no arrow on a 0%.
  sheet.getRange(R.catFirst, 6, leftRows.length + 1, 1).setFormulas(Array.from({ length: leftRows.length + 1 }, (_, i) => {
    const r = R.catFirst + i, over = `ROUND(D${r}/M${r}-1,2)`;
    return [`=IF(OR(D${r}=0,M${r}=0),"",IF(AND(${thisMonth},${over}<=0),"",${over}))`];
  }))
    .setNumberFormat('"▲ "0%;"▼ "0%;"= "0%').setFontSize(9).setHorizontalAlignment('right');
  stripe(R.catFirst, 2, leftRows.length, 5);
  leftRows.forEach((x, i) => {
    if (x.kind === 'group') sheet.getRange(R.catFirst + i, 2, 1, 5).setFontWeight('bold').setBackground(T.soft)
      .setBorder(true, null, null, null, null, null, T.line, border.SOLID);
  });
  sheet.getRange(R.catFirst, 4, leftRows.length + 1, 1).setNumberFormat(moneyFmt).setHorizontalAlignment('right');
  sheet.getRange(R.catFirst, 5, leftRows.length + 1, 1).setNumberFormat('0%').setHorizontalAlignment('right');
  sheet.getRange(R.transfers, 2, 1, 5).setFontStyle('italic');
  totalRow(R.total, 2, 5);
  sheet.getRange(R.legend, 2, 1, 5).merge().setValue('Bar: grey up to the usual month, red past it  ·  vs. usual: while the month runs, only what is past the whole usual month.')
    .setFontSize(8).setFontColor(T.muted).setBackground(T.panel);

  // ---- left, under the categories: income & deductions — v1.1.109: a group of rows, folded; v1.1.116: its title has
  // every line, so it reads without opening it
  const D = k => 'D' + (R.income + k);
  section(R.incHead, 2, 6, `="Income & deductions  ·  gross " & ${DASH_INCOME_PREFIX} & TEXT(CFG_MONTHLY_INCOME,"#,##0") & " · ARS " & TEXT(${D(1)},"#,##0") & ` +
    `" · AFP " & TEXT(${D(2)},"#,##0") & " · " & IF(CFG_INCOME_CURRENCY="DOP","ISR","tax") & " " & TEXT(${D(3)},"#,##0") & ` +
    `" · other +" & TEXT(${D(5)},"#,##0") & " / −" & TEXT(${D(6)},"#,##0") & "  →  net RD$" & TEXT(${NET_DOP},"#,##0")`);
  const incomeRows = [
    ['="Monthly salary, gross (" & CFG_INCOME_CURRENCY & ")"', '=CFG_MONTHLY_INCOME', '#,##0.00'],
    ['="ARS (" & CFG_INCOME_CURRENCY & ")"', '=CFG_ARS', '#,##0.00'],
    ['="AFP (" & CFG_INCOME_CURRENCY & ")"', '=CFG_AFP', '#,##0.00'],
    // v1.1.24: DOP salaries show ISR as an amount (automatic or entered); other
    // currencies keep a flat rate, shown as the amount it produces
    ['=IF(CFG_INCOME_CURRENCY="DOP","ISR — Impuesto Sobre la Renta" & IF(CFG_DEDUCTION_MODE="auto","  (auto)",""),' +
       '"Income tax (" & TEXT(CFG_TAX_RATE,"0.##") & "%)")',
     `=IF(CFG_INCOME_CURRENCY="DOP",CFG_ISR,${D(0)}*CFG_TAX_RATE/100)`, '#,##0.00'],
    ['="Net salary (" & CFG_INCOME_CURRENCY & ")"', `=${D(0)}-${D(1)}-${D(2)}-${D(3)}`, '#,##0.00'],
    // v1.1.59: other incomes (in full, no deductions) and other deductions — every line converted at the live rates
    ['Other income (DOP-equivalent, no deductions)', `=CFG_OTHER_INCOME_DOP+CFG_OTHER_INCOME_USD*${USD}+CFG_OTHER_INCOME_EUR*${EUR}`, moneyFmt],
    ['Other deductions (DOP-equivalent)', `=CFG_OTHER_DED_DOP+CFG_OTHER_DED_USD*${USD}+CFG_OTHER_DED_EUR*${EUR}`, moneyFmt],
    ['Net income (DOP-equivalent)', `=IF(CFG_INCOME_CURRENCY="DOP",${D(4)},${D(4)}*${USD})+${D(5)}-${D(6)}`, moneyFmt]
  ];
  sheet.getRange(R.income, 2, incomeRows.length, 2).mergeAcross();
  incomeRows.forEach(([lab, val, fmt], i) => {
    put(sheet.getRange(R.income + i, 2), lab);
    put(sheet.getRange(R.income + i, 4), val);
    sheet.getRange(R.income + i, 4).setNumberFormat(fmt).setHorizontalAlignment('right');
  });
  stripe(R.income, 2, incomeRows.length - 1, 5);
  totalRow(R.netDop, 2, 5);

  // ---- right, top: your cards (v1.1.109) — two rows a card (v1.1.116): its name and days; what it needs now, and the
  // cycle's progress. Written by every daily run (refreshDashboardCards)
  section(R.cardHead, 8, 11, '💳  Your cards  ·  more in the "Cards" tab');
  sheet.getRange(R.cardFirst, 8, 2 * DASH_CARDSUM_ROWS, 2).mergeAcross();
  sheet.getRange(R.cardFirst, 10, 2 * DASH_CARDSUM_ROWS, 2).mergeAcross();
  sheet.getRange(R.cardFirst, 8, 2 * DASH_CARDSUM_ROWS, 4).setBackgrounds(Array.from({ length: 2 * DASH_CARDSUM_ROWS }, (_, i) =>
    new Array(4).fill(Math.floor(i / 2) % 2 ? T.stripe : '#FFFFFF')));
  for (let k = 0; k < DASH_CARDSUM_ROWS; k++) {
    const r = R.cardFirst + 2 * k;
    sheet.getRange(r, 8).setFontWeight('bold');
    sheet.getRange(r, 10).setFontSize(9).setFontColor(T.muted).setHorizontalAlignment('right');
    sheet.getRange(r + 1, 8).setFontSize(9).setFontColor(T.navy);
  }
  // v1.1.111: one line each, clipped — the categories share these rows, and a wrapped card made them tall
  sheet.getRange(R.cardFirst, 8, 2 * DASH_CARDSUM_ROWS, 4).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  setNamedRangeSafe(ss, DASH_CARDSUM_NAME, sheet.getRange(R.cardFirst, 8, 2 * DASH_CARDSUM_ROWS, 4));
  try { refreshDashboardCards(); } catch (error) { Logger.log('Dashboard cards: ' + error); }

  // ---- right: by bank, largest first (v1.1.116: the amounts in hidden Q:R, sorted into H and K)
  section(R.bankHead, 8, 11, `="By bank  ·  " & TEXT(${PERIOD},"mmm yyyy")`);
  if (banks.length) {
    const q = `$Q$${R.bankFirst}:$R$${R.bankLast}`;
    sheet.getRange(R.bankFirst, 9, banks.length, 2).mergeAcross();
    banks.forEach((bank, i) => {
      const r = R.bankFirst + i;
      sheet.getRange(r, 17).setValue(bank);
      sheet.getRange(r, 18).setFormula('=' + fxSum(`Transactions!$B:$B,"${bank}",${spend},${notCats},${periodCrit}`));   // v1.1.70; v1.1.80
      sheet.getRange(r, 8).setFormula(`=INDEX(SORT(${q},2,FALSE),${i + 1},1)`).setFontWeight('bold');
      sheet.getRange(r, 11).setFormula(`=INDEX(SORT(${q},2,FALSE),${i + 1},2)`).setNumberFormat(moneyFmt).setHorizontalAlignment('right');
      sheet.getRange(r, 9).setFormula(bar(`K${r}`, `MAX(MAX($R$${R.bankFirst}:$R$${R.bankLast}),1)`, T.blue));
    });
    stripe(R.bankFirst, 8, banks.length, 4);
  }

  // ---- right: money that moves but isn't spent (v1.1.70) — never in the totals above, shown so each can be checked
  section(R.moveHead, 8, 11, `="Not spending  ·  " & TEXT(${PERIOD},"mmm yyyy")`);
  sheet.getRange(R.moveFirst, 9, DASH_MOVEMENTS.length, 2).mergeAcross();
  const moveMax = `MAX(MAX($K$${R.moveFirst}:$K$${R.moveLast}),1)`;
  DASH_MOVEMENTS.forEach(([lab, crit, note], i) => {
    const r = R.moveFirst + i;
    sheet.getRange(r, 8).setValue(lab).setNote(note);   // v1.1.113: what it is, in the label's note
    sheet.getRange(r, 11).setFormula('=ABS(' + fxSum(`${crit},${periodCrit}`) + ')').setNumberFormat(moneyFmt).setHorizontalAlignment('right');
    sheet.getRange(r, 9).setFormula(bar(`K${r}`, moveMax, T.blue));
  });
  stripe(R.moveFirst, 8, DASH_MOVEMENTS.length, 4);

  // ---- right: fixed vs. variable — one bar in two parts, the amounts and shares under it (the amounts in hidden Q:R)
  sheet.getRange(R.fvBar, 17, 1, 2).setFormulas([[`=${ofMonth(Y.fixed)}`, `=${ofMonth(Y.variable)}`]]);
  if (!wide) {   // v1.1.125: wide — a card
  sheet.getRange(R.fvHead, 8, 1, 4).merge().setValue('FIXED VS. VARIABLE').setFontSize(8).setFontWeight('bold')
    .setFontColor(T.muted).setBackground(T.soft);
  sheet.getRange(R.fvBar, 8, 1, 4).merge().setFormula(`=SPARKLINE({${fixedCell},${varCell}},{"charttype","bar";"max",MAX(${fixedCell}+${varCell},1);` +
    `"color1","${T.navy}";"color2","${T.accent}"})`);
  sheet.getRange(R.fvText, 8, 1, 2).merge().setFormula(`="Fixed RD$"&TEXT(${fixedCell},"#,##0")&"  ·  "&TEXT(IFERROR(${fixedCell}/(${fixedCell}+${varCell}),0),"0%")`)
    .setFontWeight('bold').setFontColor(T.navy);
  sheet.getRange(R.fvText, 10, 1, 2).merge().setFormula(`="Variable RD$"&TEXT(${varCell},"#,##0")&"  ·  "&TEXT(IFERROR(${varCell}/(${fixedCell}+${varCell}),0),"0%")`)
    .setFontWeight('bold').setFontColor(T.accent).setHorizontalAlignment('right');
  sheet.getRange(R.fvUsual, 8, 1, 4).merge().setFormula(`="Variable in a usual month: RD$"&TEXT(${usualOf(Y.variable)},"#,##0")`)
    .setFontSize(8).setFontColor(T.muted);
  sheet.getRange(R.fvBar, 8, 3, 4).setBackground(T.panel);
  }

  timeLap('cards and panels');
  // ---- month by month: the chart across the page; its table folded under it
  // v1.1.125: its columns are MT's — FHD across B:K under the categories, wide in S:X from the top
  const mw = MT.c2 - MT.c1 + 1, S = mtSpent;
  section(R.monthsHead, MT.c1, MT.c2, '="Month by month  ·  " & $E$3 & "  ·  the month on show in blue"');
  sheet.setRowHeight(R.monthsHead, 28);
  sheet.getRange(R.chartFirst, MT.c1, DASH_CHART_ROWS, mw).setBackground(T.panel);
  sheet.getRange(R.monthsLabel, MT.c1, 1, mw).merge().setValue('Month table — spent · % of income · vs. average · status' + (wide ? '' : '   (+ at the left)'))
    .setFontWeight('bold').setFontSize(9).setFontColor(T.navy).setBackground(T.panel);
  // v1.1.169 (seen in a screenshot): each title over its figures; wide, the table as wide as its panel (the last column takes two)
  const mtCols = wide ? mw : 5;
  tableHead(R.monthsCols, MT.c1, ['Month', 'Status', 'Spent', '% of income', 'vs. average'].concat(wide ? [''] : []));
  if (wide) sheet.getRange(R.monthsCols, MT.c1 + 4, 13, 2).mergeAcross();
  sheet.getRange(R.monthsCols, MT.c1 + 1).setHorizontalAlignment('center');
  sheet.getRange(R.monthsCols, MT.c1 + 2, 13, mtCols - 2).setHorizontalAlignment('right');
  sheet.getRange(R.monthsFirst, MT.c1, 12, mw).setBackground(T.panel);
  sheet.getRange(R.monthsFirst, MT.c1, 12, 5).setFormulas(MONTHS12.map(m => {
    const r = R.monthsFirst + m;
    return [
      `=TEXT(DATE($E$3,${m + 1},1),"mmm")`,
      // v1.1.146: the month running is "In progress", compared by its pace with the other months' average (M3)
      `=IF(AND(${curYear},${m + 1}=MONTH(TODAY())),"In progress",IF(${S}${r}>0,"Logged",IF(DATE($E$3,${m + 1},1)>TODAY(),"Upcoming","No data")))`,
      `=INDEX(${yr(gt)},1,${m + 1})`,
      `=IFERROR(${S}${r}/${NET_DOP},0)`,
      `=IF(OR(${S}${r}=0,$M$3=0,AND(${curYear},${m + 1}=MONTH(TODAY()),DAY(TODAY())<${SUMMARY_PACE_FROM_DAY})),"",ROUND(IF(AND(${curYear},${m + 1}=MONTH(TODAY())),${PACE},${S}${r})/$M$3-1,2))`
    ];
  }));
  sheet.getRange('M3').setFormula(`=${withoutCurrent(gt)}`);
  sheet.getRange(R.monthsFirst, MT.c1 + 2, 12, 1).setNumberFormat(moneyFmt);
  sheet.getRange(R.monthsFirst, MT.c1 + 3, 12, 1).setNumberFormat('0.0%');
  sheet.getRange(R.monthsFirst, MT.c1 + 4, 12, 1).setNumberFormat('"▲ "0%;"▼ "0%;0%');
  sheet.getRange(R.monthsFirst, MT.c1 + 1, 12, 1).setFontSize(9).setHorizontalAlignment('center');
  stripe(R.monthsFirst, MT.c1, 12, mtCols);
  // v1.1.111: the month on show in the accent, the others grey — two stacked series in hidden O:P (NA() leaves a gap)
  sheet.getRange(R.monthsCols, 15, 1, 2).setValues([['Other months', 'Month on show']]);
  sheet.getRange(R.monthsFirst, 15, 12, 2).setFormulas(MONTHS12.map(m => {
    const r = R.monthsFirst + m;
    return [`=IF(${m + 1}=${MONTH_NUM},NA(),${S}${r})`, `=IF(${m + 1}=${MONTH_NUM},${S}${r},NA())`];
  }));
  // v1.1.122: the chart's labels and axis in RD$; v1.1.146 (reported: "RD$101,250RD$104,800" overlapped), in thousands
  sheet.getRange(R.monthsFirst, 15, 12, 2).setNumberFormat(DASH_CHART_LABEL_FMT);
  sheet.insertChart(sheet.newChart()
    .setChartType(Charts.ChartType.COLUMN)
    .addRange(sheet.getRange(R.monthsCols, MT.c1, 13, 1))
    .addRange(sheet.getRange(R.monthsCols, 15, 13, 2))
    .setNumHeaders(1)
    // v1.1.114: its months are in the folded table and its series in hidden columns — a chart skips them unless told
    .setHiddenDimensionStrategy(Charts.ChartHiddenDimensionStrategy.SHOW_BOTH)
    .setPosition(R.chartFirst, MT.c1, 6, 4)
    .setOption('legend', { position: 'none' })
    .setOption('isStacked', true)
    .setOption('colors', ['#C9D2E3', T.accent])
    .setOption('backgroundColor', T.panel)
    .setOption('series', { 0: { dataLabel: 'value' }, 1: { dataLabel: 'value' } })   // v1.1.116: the amounts on the bars
    .setOption('vAxis', { format: 'short', gridlines: { color: T.page }, textStyle: { color: T.muted, fontSize: 9 } })
    .setOption('hAxis', { textStyle: { color: T.muted, fontSize: 9 } })
    .setOption('bar', { groupWidth: '70%' })
    .setOption('width', dashWidth(sheet, MT.c1, MT.c2) - 12)
    .setOption('height', DASH_CHART_ROWS * 21 - 8)
    .build());
  sheet.getRange(R.yearLink, MT.c1, 1, mw).merge()
    .setFormula(`=HYPERLINK("#gid=${Y.sheet.getSheetId()}","📅  Year at a glance — every category by month, in the Year tab")`)
    .setFontSize(9).setFontColor(T.accent).setBackground(T.panel);

  // ---- folded groups (v1.1.109): income & deductions, and the month table (v1.1.113)
  sheet.setRowGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE);
  // v1.1.125: wide — the month table shares its rows with the categories: never folded
  [[R.income, R.netDop]].concat(wide ? [] : [[R.monthsCols, R.monthsLast]]).forEach(([first, last]) => {
    sheet.getRange(first, 1, last - first + 1, 1).shiftRowGroupDepth(1);
    rememberSheetGroup(sheet, 'rows', first, last);   // v1.1.134
    const group = sheet.getRowGroup(first, 1);
    if (group) group.collapse();
  });

  // ---- conditional formatting (replaces every rule on the sheet)
  const cf = () => SpreadsheetApp.newConditionalFormatRule();
  const rng = (row, col, rows, cols) => sheet.getRange(row, col, rows, cols);
  sheet.setConditionalFormatRules([
    cf().whenNumberLessThan(0).setFontColor(T.bad).setRanges([rng(R.kpiValue, 8, 1, 1)]).build(),      // REMAINING
    cf().whenNumberGreaterThan(0).setFontColor(T.warn).setRanges([rng(R.kpiValue, 9, 1, 1)]).build(),  // TO REVIEW
    cf().whenFormulaSatisfied(`=ROW()-${R.monthsFirst - 1}=$C$3`).setBackground(T.input).setBold(true)
      .setRanges([rng(R.monthsFirst, MT.c1, 12, mtCols)]).build(),
    cf().whenTextEqualTo('Logged').setFontColor(T.good).setRanges([rng(R.monthsFirst, MT.c1 + 1, 12, 1)]).build(),
    cf().whenTextEqualTo('In progress').setFontColor(T.accent).setRanges([rng(R.monthsFirst, MT.c1 + 1, 12, 1)]).build(),
    cf().whenTextEqualTo('No data').setFontColor(T.warn).setRanges([rng(R.monthsFirst, MT.c1 + 1, 12, 1)]).build(),
    cf().whenTextEqualTo('Upcoming').setFontColor(T.grey).setRanges([rng(R.monthsFirst, MT.c1 + 1, 12, 1)]).build(),
    // v1.1.111: above its usual month red, below green; a category with nothing this month in grey
    // v1.1.169: in the month running, anything past it is red (a past month keeps its 10% margin)
    cf().whenFormulaSatisfied(`=AND(ISNUMBER($F${R.catFirst}),$F${R.catFirst}>0,${thisMonth})`).setFontColor(T.bad)
      .setRanges([rng(R.catFirst, 6, R.total - R.catFirst + 1, 1)]).build(),
    cf().whenNumberGreaterThan(0.1).setFontColor(T.bad).setRanges([rng(R.catFirst, 6, R.total - R.catFirst + 1, 1)]).build(),
    cf().whenNumberLessThan(-0.1).setFontColor(T.good).setRanges([rng(R.catFirst, 6, R.total - R.catFirst + 1, 1)]).build(),
    cf().whenFormulaSatisfied(`=$D${R.catFirst}=0`).setFontColor('#B4B4B4').setRanges([rng(R.catFirst, 2, R.total - R.catFirst, 3)]).build(),
    cf().whenTextContains('⚠').setFontColor(T.warn).setBold(true).setRanges([rng(R.cardFirst, 8, 2 * DASH_CARDSUM_ROWS, 1)]).build()
  ]);

  // ---- finish
  sheet.setFrozenRows(5);                // the band stays visible; never freeze columns (v1.1.6)
  sheet.setHiddenGridlines(true);
  sheet.setTabColor(TAB_COLORS[DASH_SHEET]);

  timeLap('month table, chart and colors');
  buildCardsSheet(ss, config, inputs);   // v1.1.109
  timeLap('Cards tab');
  buildOrRefreshCategoriesSheet(userEmail);
  timeLap('Categories tab');
  formatDataSheets();                    // v1.1.24; v1.1.28: styles too
  ensureSheetOrder();
  ss.setActiveSheet(sheet);              // LAST — creating the Categories sheet changes the active sheet
  Logger.log("✅ Dashboard built/refreshed (" + categories.length + " categories, " + banks.length + " banks, year " + year + ")");
  return sheet;
}

/**
 * v1.1.109: the Cards sheet — the credit cards you set up, "Which card for what" and the promotions of your cards. They
 * were the bottom of the Dashboard; they are reference, not what changes every day. Built with the Dashboard (the
 * named ranges DASH_CARDS and DASH_PROMOS move here), the promotions rewritten by every daily run.
 */
const CARDS_SHEET = 'Cards';
// v1.1.138: the Cards tab's promotions at 2K / 4K — Q card · R promotion · S % · T when · U terms, V the margin. With B:P
// (1,402 px) the visible columns add up to 2,190 px (at most 2,360 at 2560, 100 %: tests/v226)
const CARDS_PROMOS_WIDE = { c1: 17, widths: [150, 230, 56, 104, 230], margin: 22 };
const CARDS_TERMS_BESIDE_EXTRA = 2;   // v1.1.139: the other notes that fit under the cards' rows (two lines each)

/**
 * v1.1.139 (requested): at 2K / 4K each program's terms beside its card's row in "Credit cards" → { beside: [note per
 * card row], under: [up to CARDS_TERMS_BESIDE_EXTRA more, under them], below: [the rest, under the matrix as before] }.
 * A card row gets its program's note (CARD_PROGRAMS[product].notes[0]); a program on two rows, once. Only when the rows
 * are the configured cards (an older Dashboard's table can't be matched: everything stays below). Pure.
 */
function cardTermsLayout(config, cardRows, notes) {
  const cards = config && Array.isArray(config.cards) ? resolveCards(config.cards) : [];
  if (!cards.length || cards.length !== cardRows.length) return { beside: cardRows.map(() => ''), under: [], below: notes.slice() };
  const used = {};
  const beside = cards.map(c => {
    const note = CARD_PROGRAMS[c.product] && (CARD_PROGRAMS[c.product].notes || [])[0];
    if (!note || used[note] || notes.indexOf(note) === -1) return '';
    used[note] = true;
    return note;
  });
  if (!beside.some(Boolean)) return { beside: beside, under: [], below: notes.slice() };   // nothing to put beside: as before
  const rest = notes.filter(n => !used[n]);
  return rest.length <= CARDS_TERMS_BESIDE_EXTRA ? { beside: beside, under: rest, below: [] } : { beside: beside, under: [], below: rest };
}

function buildCardsSheet(ss, config, inputs) {
  let sheet = ss.getSheetByName(CARDS_SHEET);
  if (!sheet) sheet = ss.insertSheet(CARDS_SHEET);
  else resetDashboardSheet(sheet);
  const T = DASH_THEME, border = SpreadsheetApp.BorderStyle;
  const put = (range, v) => (typeof v === 'string' && v.charAt(0) === '=') ? range.setFormula(v) : range.setValue(v);
  const section = (row, c1, c2, text) => {
    put(sheet.getRange(row, c1, 1, c2 - c1 + 1).merge(), text);
    sheet.getRange(row, c1, 1, c2 - c1 + 1).setFontWeight('bold').setFontSize(11).setFontColor(T.navy)
      .setBorder(null, null, true, null, null, null, T.accent, border.SOLID_MEDIUM);
    sheet.setRowHeight(row, 28);
  };
  const tableHead = (row, c1, labels) => sheet.getRange(row, c1, 1, labels.length).setValues([labels])
    .setFontWeight('bold').setFontSize(8).setFontColor(T.muted).setBackground(T.soft)
    .setBorder(null, null, true, null, null, null, T.line, border.SOLID);
  const stripe = (row, c1, rows, cols) => sheet.getRange(row, c1, rows, cols).setBackgrounds(
    Array.from({ length: rows }, (_, i) => new Array(cols).fill(i % 2 ? T.stripe : '#FFFFFF')));
  const cf = () => SpreadsheetApp.newConditionalFormatRule();
  const rng = (row, col, rows, cols) => sheet.getRange(row, col, rows, cols);
  const cardRows = dashboardCardRows(config, inputs.cards);
  const mx = cardMatrix(config);
  // v1.1.138 (requested): at 2K / 4K the promotions go to the right (Q:U), beside "Which card for what" — its rows are all
  // 32 px, so the list's rows are even (the credit cards' are 36, their notes wrap); FHD as before, everything in B:O
  const wide = displaySize() === 'WIDE';
  const P = wide ? CARDS_PROMOS_WIDE : null;
  const lastCol = wide ? P.margin : 16;
  const R = { cardsHead: 4 };
  R.cardsCols = R.cardsHead + 1; R.cardsFirst = R.cardsCols + 1; R.cardsLast = R.cardsFirst + cardRows.length - 1; R.cardsHint = R.cardsLast + 1;
  if (wide) {
    R.mxHead = R.cardsHint + 2;
    R.promosHead = R.mxHead; R.promosCols = R.mxHead + 1; R.promosFirst = R.promosCols + 1;
    R.promosLast = R.promosFirst + DASH_PROMOS_ROWS - 1;
  } else {
    R.promosHead = R.cardsHint + 2; R.promosCols = R.promosHead + 1; R.promosFirst = R.promosCols + 1;
    R.promosLast = R.promosFirst + DASH_PROMOS_ROWS - 1;
    R.mxHead = R.promosLast + 2;
  }
  R.mxCols = R.mxHead + 1; R.mxFirst = R.mxCols + 1; R.mxLast = R.mxFirst + mx.rows.length - 1;
  // v1.1.139: at 2K / 4K the programs' terms beside their cards (Q:U); what doesn't fit stays under the matrix
  const terms = wide ? cardTermsLayout(config, cardRows, mx.notes) : { beside: [], under: [], below: mx.notes };
  const notesBelow = terms.below;
  R.notesFirst = R.mxLast + 2; R.notesLast = R.notesFirst + Math.max(notesBelow.length, 1) - 1;
  const bottom = Math.max(R.notesLast, R.promosLast);
  ensureRowCapacity(sheet, bottom + 2);
  ensureColumnCapacity(sheet, lastCol);
  sheet.getRange(1, 1, bottom + 1, lastCol).setFontFamily('Roboto').setFontSize(10).setVerticalAlignment('middle');
  sheet.setColumnWidth(1, 18);
  sheet.setColumnWidth(2, 230);
  for (let c = 3; c <= 14; c++) sheet.setColumnWidth(c, 86);
  sheet.setColumnWidth(15, 104);
  sheet.setColumnWidth(16, 18);
  if (wide) P.widths.forEach((w, i) => sheet.setColumnWidth(P.c1 + i, w));
  if (wide) sheet.setColumnWidth(P.margin, 18);
  sheet.setRowHeight(1, 46);
  sheet.setRowHeight(2, 24);
  sheet.getRange(1, 1, 2, lastCol).setBackground(T.navy);
  sheet.getRange('B1:O1').merge().setValue('💳  Cards').setFontSize(20).setFontWeight('bold').setFontColor('#FFFFFF');
  sheet.getRange('B2:O2').merge().setValue('Your cards · the promotions of this month (and the next, once published) · which card for what')
    .setFontColor(T.line);

  // ---- credit cards (v1.1.27: from the Setup Wizard + the card catalogue)
  section(R.cardsHead, 2, 15, '💳  Credit cards');
  tableHead(R.cardsCols, 2, ['Card', 'Cashback', 'Statement close', 'Payment due', 'Notes']);
  sheet.getRange(R.cardsCols, 6, cardRows.length + 1, 10).mergeAcross();
  sheet.getRange(R.cardsFirst, 2, cardRows.length, 5).setValues(cardRows).setFontColor(T.navy);
  stripe(R.cardsFirst, 2, cardRows.length, 14);
  sheet.getRange(R.cardsFirst, 2, cardRows.length, 1).setFontWeight('bold');
  sheet.getRange(R.cardsFirst, 3, cardRows.length, 1).setNumberFormat('0%').setHorizontalAlignment('center');
  sheet.getRange(R.cardsFirst, 4, cardRows.length, 2).setHorizontalAlignment('center');
  sheet.getRange(R.cardsFirst, 6, cardRows.length, 10).setWrap(true).setFontSize(9);
  sheet.setRowHeights(R.cardsFirst, cardRows.length, 36);
  sheet.getRange(R.cardsHint, 2, 1, 14).merge().setValue('Cards, statement and payment days are set in 📊 Tracker › Setup Wizard.')
    .setFontSize(8).setFontStyle('italic').setFontColor(T.muted);
  setNamedRangeSafe(ss, DASH_NAMES.cards, sheet.getRange(R.cardsFirst, 2, cardRows.length, 5));

  // ---- which card for what — v1.1.105: from your cards' programs (CARD_PROGRAMS, 14_rewards.gs), 1 to 4 columns
  section(R.mxHead, 2, 15, '🧭  Which card for what — cashback by kind of spending (per each program\'s terms)');
  // B spending · C MCC · two columns per card from D · the pick in the rest, to O
  const mxCards = mx.columns.length, bestCol = 4 + 2 * mxCards;
  const head = ['Spending', 'MCC'];
  mx.columns.forEach(c => head.push(c.header, ''));
  head.push('Best per the terms');
  while (head.length < 14) head.push('');
  sheet.getRange(R.mxCols, 2, 1, 14).setValues([head])
    .setFontWeight('bold').setFontSize(8).setFontColor(T.muted).setBackground(T.soft)
    .setBorder(null, null, true, null, null, null, T.line, border.SOLID);
  const mxRows = mx.rows.length + 1;                       // header + data
  mx.columns.forEach((c, i) => sheet.getRange(R.mxCols, 4 + 2 * i, mxRows, 2).mergeAcross());
  sheet.getRange(R.mxCols, bestCol, mxRows, 16 - bestCol).mergeAcross();
  mx.rows.forEach((row, i) => {
    const r = R.mxFirst + i;
    [[2, row.kind + '\n→ ' + row.category], [3, row.mcc]].concat(row.cells.map((t, k) => [4 + 2 * k, t])).concat([[bestCol, row.best]])
      .forEach(([c, v]) => sheet.getRange(r, c).setValue(v));
  });
  stripe(R.mxFirst, 2, mx.rows.length, 14);
  sheet.getRange(R.mxFirst, 2, mx.rows.length, 1).setFontWeight('bold').setFontSize(9).setWrap(true);
  sheet.getRange(R.mxFirst, 3, mx.rows.length, 1).setFontSize(8).setFontColor(T.muted).setHorizontalAlignment('center');
  if (mxCards) sheet.getRange(R.mxFirst, 4, mx.rows.length, 2 * mxCards).setFontSize(9).setWrap(true).setHorizontalAlignment('center');
  sheet.getRange(R.mxFirst, bestCol, mx.rows.length, 1).setFontSize(9).setWrap(true).setFontWeight('bold').setFontColor(T.navy);
  sheet.setRowHeights(R.mxFirst, mx.rows.length, 32);
  // v1.1.146 (requested: BDI's column said "15–20% on set days and merchants" on all 18 rows): a card that pays the same
  // on every kind of spending says it once, in one cell down its column
  mx.columns.forEach((c, k) => {
    const texts = mx.rows.map(row => row.cells[k]);
    if (texts.length < 2 || texts.some(t => t !== texts[0])) return;
    const block = sheet.getRange(R.mxFirst, 4 + 2 * k, mx.rows.length, 2);
    block.breakApart().merge().setValue(texts[0] + (c.promotionsOnly ? '\n\n— which ones, when: this month\'s promotions' : '\n\n(every kind of spending)'))
      .setBackground('#FFFFFF').setVerticalAlignment('middle').setHorizontalAlignment('center').setWrap(true).setFontSize(9).setFontStyle('italic');
  });
  if (notesBelow.length) {
    sheet.getRange(R.notesFirst, 2, notesBelow.length, 14).mergeAcross();
    sheet.getRange(R.notesFirst, 2, notesBelow.length, 1).setValues(notesBelow.map(t => ['•  ' + t]));
    sheet.getRange(R.notesFirst, 2, notesBelow.length, 14).setWrap(true).setFontSize(8)
      .setFontStyle('italic').setFontColor(T.muted);
    sheet.setRowHeights(R.notesFirst, notesBelow.length, 32);
  }
  if (wide && terms.beside.some(Boolean)) {
    // v1.1.139: the terms of each card's program on its row (36 px, two lines of 8 pt); the general notes under them, clipped
    const c1 = P.c1;
    section(R.cardsHead, c1, c1 + 4, '📜  Terms of each program');
    tableHead(R.cardsCols, c1, ['Terms', '', '', '', '']);
    sheet.getRange(R.cardsCols, c1, 1, 5).merge();
    sheet.getRange(R.cardsFirst, c1, cardRows.length, 5).mergeAcross();
    sheet.getRange(R.cardsFirst, c1, cardRows.length, 1).setValues(terms.beside.map(t => [t]));
    stripe(R.cardsFirst, c1, cardRows.length, 5);
    sheet.getRange(R.cardsFirst, c1, cardRows.length, 5).setWrap(true).setFontSize(8).setFontStyle('italic').setFontColor(T.muted);
    // two lines each (the general note is ~170 characters): their rows 30 px — the left side there is a hint and a gap
    terms.under.forEach((t, i) => {
      sheet.getRange(R.cardsHint + i, c1, 1, 5).merge().setValue('•  ' + t).setFontSize(8).setFontStyle('italic').setFontColor(T.muted).setWrap(true);
      sheet.setRowHeight(R.cardsHint + i, 30);
    });
  }

  // ---- promotions (v1.1.104; by month v1.1.106): B card · C:F promotion · G % · H:J when · K:O terms
  const promosTitle = '🏷️  Promotions of your cards this month, and the next once published (BANESCO, BDI and LAFISE by themselves; others in 🏷️ Promotions)';
  if (wide) {
    // v1.1.138: Q card · R promotion · S % · T when · U terms — one line each (clipped: a wrapped cell would stretch the
    // "Which card for what" row beside it)
    const c1 = P.c1;
    section(R.promosHead, c1, c1 + 2, '🏷️  Promotions of your cards this month');
    // where they come from, at the right of the title (it was a line under the 20 rows, far from a short list)
    sheet.getRange(R.promosHead, c1 + 3, 1, 2).merge().setValue('BANESCO, BDI, LAFISE by themselves · others in 🏷️ Promotions')
      .setFontSize(8).setFontColor(T.muted).setHorizontalAlignment('right').setVerticalAlignment('bottom')
      .setBorder(null, null, true, null, null, null, T.accent, border.SOLID_MEDIUM);
    tableHead(R.promosCols, c1, ['Card', 'Promotion', '% back', 'When', 'Terms']);
    stripe(R.promosFirst, c1, DASH_PROMOS_ROWS, 5);
    sheet.getRange(R.promosFirst, c1, DASH_PROMOS_ROWS, 5).setFontSize(9).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    sheet.getRange(R.promosFirst, c1, DASH_PROMOS_ROWS, 3).setFontWeight('bold');   // card, merchant, rate (v1.1.135)
    sheet.getRange(R.promosFirst, c1 + 2, DASH_PROMOS_ROWS, 1).setHorizontalAlignment('center');
    sheet.getRange(R.promosFirst, c1 + 4, DASH_PROMOS_ROWS, 1).setFontColor(T.muted);
    setNamedRangeSafe(ss, DASH_PROMOS_NAME, sheet.getRange(R.promosFirst, c1, DASH_PROMOS_ROWS, 5));
  } else {
    section(R.promosHead, 2, 15, promosTitle);
    sheet.getRange(R.promosCols, 2, 1, 14).setValues([['Card', 'Promotion', '', '', '', '% back', 'When', '', '', 'Terms', '', '', '', '']])
      .setFontWeight('bold').setFontSize(8).setFontColor(T.muted).setBackground(T.soft)
      .setBorder(null, null, true, null, null, null, T.line, border.SOLID);
    [[3, 4], [8, 3], [11, 5]].forEach(([c, w]) => sheet.getRange(R.promosCols, c, DASH_PROMOS_ROWS + 1, w).mergeAcross());
    stripe(R.promosFirst, 2, DASH_PROMOS_ROWS, 14);
    sheet.getRange(R.promosFirst, 2, DASH_PROMOS_ROWS, 14).setFontSize(9);
    sheet.getRange(R.promosFirst, 2, DASH_PROMOS_ROWS, 1).setFontWeight('bold');
    sheet.getRange(R.promosFirst, 3, DASH_PROMOS_ROWS, 1).setFontWeight('bold');   // v1.1.135: the merchant, as in the email
    sheet.getRange(R.promosFirst, 7, DASH_PROMOS_ROWS, 1).setFontWeight('bold');   // and its rate (only on its group's first row)
    sheet.getRange(R.promosFirst, 11, DASH_PROMOS_ROWS, 1).setFontColor(T.muted);
    setNamedRangeSafe(ss, DASH_PROMOS_NAME, sheet.getRange(R.promosFirst, 2, DASH_PROMOS_ROWS, 14));
  }
  try { refreshDashboardPromotions(); } catch (error) { Logger.log('Dashboard promotions: ' + error); }

  // v1.1.22: in "Which card for what", tint the cell of the card named first in the pick (v1.1.105: one rule per card)
  sheet.setConditionalFormatRules([].concat(mx.columns.map((c, i) => {
    const pick = String.fromCharCode(64 + 4 + 2 * mx.columns.length);   // the pick's column letter
    return cf().whenFormulaSatisfied(`=LEFT($${pick}${R.mxFirst},${c.label.length})="${c.label}"`).setBackground('#E2EFDA')
      .setRanges([rng(R.mxFirst, 4 + 2 * i, mx.rows.length, 1)]).build();
  })));

  sheet.setFrozenRows(2);
  sheet.setHiddenGridlines(true);
  sheet.setTabColor(TAB_COLORS[CARDS_SHEET]);
  return sheet;
}

/**
 * Categories reference sheet — auto-generated, never hand-edited (v1.1.7).
 * v1.1.19: also lists the user's Custom Rules — keywords added to a default
 * category, categories that exist only in Custom Rules, and the reserved
 * "Exclude" — so every rule in effect is visible in one place. Written with
 * one setValues() instead of four calls per row.
 */
function buildOrRefreshCategoriesSheet(userEmail) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName("Categories");
  if (!sheet) {
    sheet = ss.insertSheet("Categories");
  } else {
    sheet.clear();
    sheet.clearFormats();
  }

  sheet.getRange("A1").setValue("Categories (reference)").setFontWeight("bold").setFontSize(16);
  sheet.getRange("A2").setValue(
    "Auto-generated from DEFAULT_CATEGORIES (02_categorizer.gs) and your Custom Rules every time the Dashboard rebuilds — not hand-edited.")
    .setFontStyle("italic").setFontColor("#808080").setFontSize(9);
  // v1.1.70: + Group
  sheet.getRange(4, 1, 1, 5).setValues([["Icon", "Category", "Group", "Type", "Keywords"]])
    .setFontWeight("bold").setBackground("#1F3864").setFontColor("#FFFFFF");

  const custom = userEmail ? getUserCustomRules(userEmail) : {};
  const rules = name => custom[name] ? "Custom Rules: " + custom[name].join(', ') : '';
  const rows = getCategories().map(cat => {
    const data = DEFAULT_CATEGORIES[cat];
    const words = (data.keywords || []).join(', ') ||
      (cat === FALLBACK_CATEGORY ? 'Anything no keyword or Custom Rule matches' : 'No keywords: chosen by hand or with a Custom Rule');
    return [data.icon, cat, data.group, data.fixed ? 'Fixed' : 'Variable', words + (custom[cat] ? "   |   " + rules(cat) : '')];
  });
  // v1.1.23: "Exclude" is always listed — Card Payment rows get it automatically. v1.1.70: Investments & savings too.
  const reservedKey = name => Object.keys(custom).find(c => c.toUpperCase() === name.toUpperCase());
  const excludeKey = reservedKey(EXCLUDE_CATEGORY), investKey = reservedKey(INVESTMENT_CATEGORY);
  rows.push(['🚫', EXCLUDE_CATEGORY, '—', 'Not spending', 'Automatic for every Card Payment and transfer between your accounts' +
    (excludeKey ? "   |   " + rules(excludeKey) : '')]);
  rows.push(['📈', INVESTMENT_CATEGORY, '—', 'Not spending', "Automatic for transfers to a broker (Investment Accounts' deposit keyword)" +
    (investKey ? "   |   " + rules(investKey) : '')]);
  Object.keys(custom).filter(c => !DEFAULT_CATEGORIES[c] && c !== excludeKey && c !== investKey).forEach(c => {
    rows.push(['📌', c, categoryGroup(c), 'Variable', rules(c)]);
  });

  sheet.getRange(5, 1, rows.length, 5).setValues(rows);
  sheet.getRange(5, 1, rows.length, 1).setHorizontalAlignment("center");
  // v1.1.28: each category in the colours its chip has in the data sheets
  const colours = {};
  categoryPalette(Object.keys(custom)).forEach(p => { colours[p.name] = p; });
  const chip = rows.map(r => colours[r[1]] || { bg: '#FFFFFF', fg: '#1F2937' });
  sheet.getRange(5, 2, rows.length, 1).setBackgrounds(chip.map(c => [c.bg])).setFontColors(chip.map(c => [c.fg])).setFontWeight("bold");
  sheet.getRange(5, 5, rows.length, 1).setFontSize(9).setFontStyle("italic").setWrap(true);
  sheet.setColumnWidth(1, 50);
  sheet.setColumnWidth(2, 260);
  sheet.setColumnWidth(3, 120);
  sheet.setColumnWidth(4, 110);
  sheet.setColumnWidth(5, 560);
  sheet.setFrozenRows(4);
  sheet.setHiddenGridlines(true);
  sheet.setTabColor(TAB_COLORS["Categories"]);
  Logger.log("✅ Categories sheet built/refreshed");
  return sheet;
}

/* ======================================================================
 * UNRECOGNIZED — v1.1.35
 * Every bank or broker email the tracker couldn't read (or saved with an unreadable merchant), so failures show up by
 * themselves instead of being found by spotting odd rows. One row per email (a later run updates it, keeping your
 * Status); a row disappears once a later version reads that email cleanly.
 * ====================================================================== */
const UNRECOGNIZED_SHEET = 'Unrecognized';
const UNRECOGNIZED_HEADERS = ['Date', 'Bank', 'Subject', 'Reason', 'What the email says', 'Gmail', 'Status', 'First seen', 'Last seen', 'Id'];
const UNRECOGNIZED_STATUSES = ['New', 'Ignore'];

/** v1.1.148: the ids of the emails whose Status is "Ignore" in Unrecognized. */
function ignoredEmailIds() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(UNRECOGNIZED_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return new Set();
  const width = UNRECOGNIZED_HEADERS.length;
  return new Set(sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues()
    .filter(r => r[6] === 'Ignore').map(r => String(r[width - 1])));
}

/**
 * v1.1.148 (reported: "1 email couldn't be read" every morning for an empty statement the bank had already resent): how
 * many emails of the run were not read, without the ones set to Ignore — { bank, broker }. An unreadable email is read
 * again on every run of its month, so the count came back daily. One saved with an unreadable merchant was read.
 */
function unreadEmailCounts(bankEntries, brokerIds) {
  let ignored = new Set();
  try { ignored = ignoredEmailIds(); } catch (error) { Logger.log('Could not read the Ignore marks: ' + error); }
  return {
    bank: (bankEntries || []).filter(e => !/^Saved/.test(e.reason || '') && !ignored.has(String(e.id))).length,
    broker: (brokerIds || []).filter(id => !ignored.has(String(id))).length
  };
}

/** Merges this run's entries into the sheet; removes emails now read cleanly. Returns how many are still New. */
function recordUnrecognized(entries, readIds, now) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(UNRECOGNIZED_SHEET);
  if (!sheet && !(entries || []).length) return 0;
  if (!sheet) {
    sheet = ss.insertSheet(UNRECOGNIZED_SHEET);
    sheet.getRange(1, 1, 1, UNRECOGNIZED_HEADERS.length).setValues([UNRECOGNIZED_HEADERS]);
    sheet.hideColumns(UNRECOGNIZED_HEADERS.length);
  }
  const width = UNRECOGNIZED_HEADERS.length, idCol = width - 1;
  const last = sheet.getLastRow();
  let rows = last > 1 ? sheet.getRange(2, 1, last - 1, width).getValues().filter(r => r[idCol]) : [];
  const read = new Set(readIds || []);
  rows = rows.filter(r => !read.has(String(r[idCol])));                       // read cleanly now → resolved
  const byId = {};
  rows.forEach(r => { byId[String(r[idCol])] = r; });
  (entries || []).forEach(e => {
    const link = !/^(typed|notice|ibkr):/.test(String(e.id)) ? '=HYPERLINK("https://mail.google.com/mail/u/0/#all/' + e.id + '","Open")' : '';   // v1.1.54: not an email → no link (v1.1.80: nor an IBKR row)
    const snippet = String(e.snippet || '').replace(/<https?:[^>]*>/g, ' ').replace(/https?:\/\/\S+/g, ' ')   // v1.1.37: no link noise
      .replace(/\s+/g, ' ').trim().substring(0, 300);
    const known = byId[e.id];
    if (known) {                                                               // seen before: refresh, keep the Status
      known[3] = e.reason; known[4] = snippet; known[5] = link; known[8] = now;
    } else {
      const row = [e.date, e.bank, e.subject, e.reason, snippet, link, 'New', now, now, e.id];
      rows.push(row); byId[e.id] = row;
    }
  });
  rows.sort((a, b) => (b[0] instanceof Date ? b[0].getTime() : 0) - (a[0] instanceof Date ? a[0].getTime() : 0));
  if (last > 1) sheet.getRange(2, 1, last - 1, width).clearContent();
  if (rows.length) {
    ensureRowCapacity(sheet, rows.length + 1);
    sheet.getRange(2, 1, rows.length, width).setValues(rows);
  }
  return rows.filter(r => r[6] !== 'Ignore').length;
}

function styleUnrecognizedSheet(sheet) {
  styleHeader(sheet, UNRECOGNIZED_HEADERS.length);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 1, rows, 1).setNumberFormat('yyyy-MM-dd HH:mm').setHorizontalAlignment('center');
  sheet.getRange(2, 2, rows, 1).setFontWeight('bold').setFontColor(DASH_THEME.navy);
  sheet.getRange(2, 4, rows, 1).setWrap(true);   // long reasons wrap instead of being cut
  sheet.getRange(2, 5, rows, 1).setWrap(true).setFontSize(9).setFontColor('#4B5563');
  sheet.getRange(2, 6, rows, 2).setHorizontalAlignment('center');
  sheet.getRange(2, 8, rows, 2).setNumberFormat('yyyy-MM-dd').setFontSize(9).setFontColor('#6B7280').setHorizontalAlignment('center');
  sheet.getRange(2, 7, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(UNRECOGNIZED_STATUSES, true).setAllowInvalid(false)
    .setHelpText('"Ignore" keeps it here but out of the counts. Rows disappear when a later version reads the email.').build());
  const all = sheet.getRange(2, 1, rows, UNRECOGNIZED_HEADERS.length - 1), reason = sheet.getRange(2, 4, rows, 1), status = sheet.getRange(2, 7, rows, 1);
  const rule = () => SpreadsheetApp.newConditionalFormatRule();
  sheet.setConditionalFormatRules([
    rule().whenFormulaSatisfied('=$G2="Ignore"').setFontColor('#9CA3AF').setRanges([all]).build(),       // ignored: greyed out
    rule().whenTextEqualTo('New').setBackground('#FDECEC').setFontColor('#B91C1C').setRanges([status]).build(),
    rule().whenTextEqualTo('Ignore').setBackground('#F3F4F6').setFontColor('#4B5563').setRanges([status]).build(),
    rule().whenTextStartsWith('Amount not found').setBackground('#FFF4D6').setFontColor('#92400E').setRanges([reason]).build(),
    rule().whenTextStartsWith('Could not read').setBackground('#FDECEC').setFontColor('#B91C1C').setRanges([reason]).build(),
    rule().whenTextStartsWith('Broker email').setBackground('#E0F2F1').setFontColor('#00695C').setRanges([reason]).build(),
    rule().whenTextStartsWith('Saved').setBackground('#F3E8FF').setFontColor('#7E22CE').setRanges([reason]).build(),
    rule().whenTextStartsWith('Deposit without amount').setBackground('#EAF1FE').setFontColor('#1D4ED8').setRanges([reason]).build(),   // v1.1.42
    rule().whenFormulaSatisfied('=AND($A2<>"",ISEVEN(ROW()))').setBackground(SHEET_THEME.stripe).setRanges([all]).build()
  ]);
  // v1.1.152 (reported): Subject went back to 260 on every recategorize, cutting longer subjects and undoing a width set by
  // hand. It fits its text now, up to 420, and never gets narrower (as autoFitColumns does in the data sheets).
  const subject = sheet.getColumnWidth(3);
  [125, 85, 0, 250, 420, 60, 70, 85, 85].forEach((w, i) => { if (w) sheet.setColumnWidth(i + 1, w); });
  sheet.autoResizeColumns(3, 1);
  sheet.setColumnWidth(3, Math.max(subject, Math.min(420, Math.max(260, sheet.getColumnWidth(3) + 24))));
}

/** v1.1.36: Gmail ids of every email already in Transactions (MessageId is "<gmail id>_<n>"), to skip re-reading them. */
function savedMessageIds() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  const ids = new Set();
  if (!sheet || sheet.getLastRow() < 2) return ids;
  sheet.getRange(2, TX_COL.MESSAGE_ID + 1, sheet.getLastRow() - 1, 1).getValues().forEach(r => {
    const v = String(r[0] || '');
    if (v) ids.add(v.replace(/_\d+$/, ''));
  });
  return ids;
}

/* ======================================================================
 * READ LOG — v1.1.43
 * Emails read without saving anything (promotions, statements, notices, declined…) used to be read again on every
 * run — only saved transactions were skipped — so a year-long date range could re-read the same emails and never
 * finish. Their ids go to a hidden sheet, tagged with the tracker version: after an update they are read once more
 * (the new version may read them differently), then skipped again. Emails that failed aren't logged: they're retried.
 * ====================================================================== */
const READ_LOG_SHEET = 'Read Emails';

function readLogSheet(create) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(READ_LOG_SHEET);
  if (!sheet && create) {
    sheet = ss.insertSheet(READ_LOG_SHEET);
    sheet.getRange(1, 1, 1, 2).setValues([['Id', 'Version']]);
    sheet.hideSheet();
  }
  return sheet;
}

/** Gmail ids not to read again: saved transactions, and emails read by this version without saving anything. */
function alreadyReadIds() {
  const ids = savedMessageIds();
  readLogIds().forEach(id => ids.add(id));
  return ids;
}

/** v1.1.87: ids in the read log for this version (after an update, everything is read once more). */
function readLogIds() {
  const ids = new Set();
  const sheet = readLogSheet(false);
  if (sheet && sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues().forEach(r => {
      if (r[0] && String(r[1]) === SCRIPT_VERSION) ids.add(String(r[0]));
    });
  }
  return ids;
}

function logReadEmails(ids) {
  if (!ids || !ids.length) return;
  const sheet = readLogSheet(true);
  const byId = {};
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues().forEach(r => { if (r[0]) byId[String(r[0])] = r[1]; });
  ids.forEach(id => { byId[String(id)] = SCRIPT_VERSION; });
  const rows = Object.keys(byId).map(id => [id, byId[id]]);
  ensureRowCapacity(sheet, rows.length + 1);
  sheet.getRange(2, 1, rows.length, 2).setValues(rows);
}

/* ======================================================================
 * TYPED BY HAND IN THE TRANSFER SHEETS — v1.1.54
 * Bank Transfers and Incoming Transfers are rebuilt from Transactions on every update, so:
 *  - a category typed in either is copied to its Transactions row the moment it's typed (onEdit) — the Dashboard reads
 *    Transactions, and used to show the change only after the next update (reported: "incoming transfers don't change
 *    the Dashboard");
 *  - a row typed by hand in Incoming Transfers (no Id) is saved into Transactions before the rebuild, as money received
 *    — or, missing a date or an amount, listed in Unrecognized with what was typed, never silently dropped.
 * ====================================================================== */
function onEditTransferCategory(e) {
  const range = e && e.range;
  if (!range) return;
  const sheet = range.getSheet(), name = sheet.getName();
  if (name !== 'Bank Transfers' && name !== INCOMING_SHEET) return;
  const CAT = 4, ID = TRANSFERS_HEADERS.length;
  if (range.getColumn() > CAT || range.getLastColumn() < CAT || range.getLastRow() < 2) return;
  const first = Math.max(2, range.getRow()), n = range.getLastRow() - first + 1;
  const rows = sheet.getRange(first, 1, n, ID).getValues();
  const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  if (!tx || tx.getLastRow() < 2) return;
  const ids = tx.getRange(2, TX_COL.MESSAGE_ID + 1, tx.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  rows.forEach(r => {
    const id = String(r[ID - 1] || '').trim();
    if (!id) return;                                   // typed by hand: saved at the next update
    const at = ids.indexOf(id);
    if (at !== -1) tx.getRange(at + 2, TX_COL.CATEGORY + 1).setValue(String(r[CAT - 1] || '').trim());
  });
}

/** Rows typed by hand in Incoming Transfers → Transactions (Type Incoming, negative, your category kept). */
function importTypedIncomingRows(now) {
  return importTypedTransferRows(INCOMING_SHEET, 'Incoming', now);
}

/**
 * v1.1.66: an amount typed by hand → a positive number, or NaN when it can't be read safely. Numbers as they are; text
 * like "1,234.56", "4800", "RD$ 1,500" or "-300" (commas only between thousands, at most two decimals). "1.234,56" used
 * to become 1.23456 (every comma dropped) and was saved as RD$1.23 without a word; it, and "1.500", now go to
 * Unrecognized with what was typed. Pure — see tests/.
 */
function typedAmount(value) {
  if (typeof value === 'number') return Math.abs(value);
  const s = String(value === null || value === undefined ? '' : value).replace(/RD\$|US\$|DOP|USD|EUR|COP|\$|\s/gi, '');
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.abs(Number(s.replace(/,/g, '')));
}

/**
 * v1.1.57: rows typed by hand in a transfer sheet → Transactions. Incoming Transfers: money received (Type Incoming,
 * saved negative). Bank Transfers: money sent (Type Transfer, positive). Your category is kept as yours; the row gets its
 * Id at once, so it's never imported twice; a row without a date or an amount goes to Unrecognized with what was typed.
 */
function importTypedTransferRows(sheetName, type, now) {
  now = now || new Date();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return { added: 0, rejected: 0 };
  const W = TRANSFERS_HEADERS.length, incoming = type === 'Incoming';
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, W).getValues();
  // a row with no Id that matches a saved row (date, name, amount — the key the category sync uses for sheets from
  // before v1.1.39, which had no Ids) is one of those, not typed by hand: importing it would duplicate every transfer
  const keyOf = (date, merchant, amount) => normalizeDateForCompare(date) + '|' + String(merchant).trim() + '|' + Number(amount);
  const saved = new Set();
  // v1.1.58: rows typed by hand that were saved WITHOUT a date (reported, v1.1.57) — typed again, they get their date
  // back instead of being saved a second time
  const undated = {};
  const subject = 'Added by hand in ' + sheetName;
  const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  if (tx && tx.getLastRow() > 1) {
    tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues().forEach((r, i) => {
      if (r[TX_COL.TYPE] !== type) return;
      if (r[TX_COL.DATE]) saved.add(keyOf(r[TX_COL.DATE], r[TX_COL.MERCHANT], Math.abs(Number(r[TX_COL.AMOUNT]) || 0)));
      else if (r[TX_COL.SUBJECT] === subject) {
        const k = String(r[TX_COL.MERCHANT]).trim() + '|' + Math.abs(Number(r[TX_COL.AMOUNT]) || 0).toFixed(2);
        (undated[k] = undated[k] || []).push({ row: i + 2, id: String(r[TX_COL.MESSAGE_ID] || '') });
      }
    });
  }
  const add = [], bad = [];
  let repaired = 0;
  values.forEach((r, i) => {
    if (String(r[W - 1] || '').trim()) return;                                    // has an Id: it comes from Transactions
    if (r.slice(0, W - 1).every(x => x === '' || x === null)) return;             // empty row
    if (r[0] && saved.has(keyOf(r[0], r[2], typedAmount(r[4]) || 0))) return;   // an older sheet's row
    // v1.1.58: the day as yyyy-mm-dd text first, then a NEW date at noon. v1.1.57 passed the cell's own Date on, and
    // rows pasted from Excel (real dates) were saved with none, while rows pasted as text kept theirs (reported)
    const dayKey = r[0] === '' || r[0] === null ? '' : String(normalizeDateForCompare(r[0]) || '').trim();
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
    const d = dm ? new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), 12, 0, 0) : null;
    const amount = typedAmount(r[4]);   // v1.1.66: NaN for a format it can't read safely
    if (!d || isNaN(d.getTime()) || !(amount > 0)) { bad.push(r); return; }
    const uk = (String(r[2] || '').trim() || 'Added by hand') + '|' + amount.toFixed(2);
    if (undated[uk] && undated[uk].length) {        // the same row, saved without its date: date it, don't add it again
      const found = undated[uk].shift();
      tx.getRange(found.row, TX_COL.DATE + 1).setValue(d).setNumberFormat('yyyy-MM-dd');
      sheet.getRange(i + 2, W).setValue(found.id);
      repaired++;
      return;
    }
    const cur = String(r[5] || '').trim().toUpperCase();
    const merchant = String(r[2] || '').trim() || 'Added by hand';
    const id = 'manual:' + now.getTime() + ':' + (incoming ? 'in' : 'out') + ':' + (i + 2);
    add.push({ date: d, bank: String(r[1] || '').trim().toUpperCase() || 'MANUAL', merchant: merchant,
      amount: incoming ? -amount : amount, currency: VALID_CURRENCIES.has(cur) ? cur : 'DOP', category: String(r[3] || '').trim(),
      autoCategory: AUTO_NONE, type: type, description: merchant, reversal: false, timeKey: '', txRef: '',
      subject: 'Added by hand in ' + sheetName, timestamp: now.toISOString(), messageId: id, isCredit: incoming, isCashback: false });
    sheet.getRange(i + 2, W).setValue(id);             // never imported twice, even if the rebuild doesn't follow
  });
  if (add.length) {
    saveTransactions(add);
    // v1.1.58: read back what was saved — a row without its date is dated now, and the log says so
    const want = {};
    add.forEach(t => { want[t.messageId] = t.date; });
    const txNow = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
    txNow.getRange(2, 1, txNow.getLastRow() - 1, TX_NUM_COLS).getValues().forEach((r, i) => {
      const id = String(r[TX_COL.MESSAGE_ID] || '');
      if (want[id] === undefined || r[TX_COL.DATE]) return;
      txNow.getRange(i + 2, TX_COL.DATE + 1).setValue(want[id]).setNumberFormat('yyyy-MM-dd');
      Logger.log('⚠️ ' + sheetName + ': a typed row was saved without its date and was dated again (' + id + ', ' +
        normalizeDateForCompare(want[id]) + ') — please report this line');
    });
  }
  if (repaired) Logger.log(sheetName + ': ' + repaired + ' row(s) typed again gave their date back to rows saved without one');
  if (bad.length) {
    recordUnrecognized(bad.map(r => {
      const typed = r.slice(0, 6).map(x => x instanceof Date ? normalizeDateForCompare(x) : String(x)).join(' · ');
      return { id: 'typed:' + typed.replace(/\s+/g, ''), date: now, bank: sheetName, subject: 'Typed by hand',
        reason: 'Not saved: a transfer needs a date (yyyy-mm-dd) and an amount (like 1,234.56) — type it again in ' + sheetName, snippet: typed };
    }), [], now);
  }
  if (add.length || bad.length) Logger.log(sheetName + ' typed by hand: ' + add.length + ' saved, ' + bad.length + ' without a date or amount');
  return { added: add.length, rejected: bad.length, repaired: repaired };
}

/**
 * v1.1.67: Uber ride alerts checked against Uber's trip receipts (matchRideReceipts, 03_gmailMonitor.gs). A hold — the
 * estimate of a ride whose fare changed, or a request that never became a trip — is Exclude and says so in its
 * Description; a ride charged below its alert gets the amount charged; a confirmed charge says "(Uber receipt)". Rides
 * of the last RIDE_LOOKBACK_DAYS (or since `since`, a run's range) not settled yet; their alert times come from Gmail.
 * Without receipts in Gmail nothing changes. A category you set on a hold is yours (Recategorize keeps it).
 */
const RIDE_LOOKBACK_DAYS = 35;
const RIDE_HOLD_SUFFIX = ' (Uber hold, not charged)';
const RIDE_RECEIPT_MARK = ' (Uber receipt';
function rideRowState(description) {
  const d = String(description || '');
  if (d.endsWith(RIDE_HOLD_SUFFIX)) return 'hold';
  return d.indexOf(RIDE_RECEIPT_MARK) !== -1 ? 'charged' : '';
}

// v1.1.174: the daily run stops looking for the receipt of a ride after this many days (one alert without a receipt had every
// receipt of the month read again each morning, 13 s); Monitor by Date Range still looks over its whole range
const RIDE_DAILY_DAYS = 7;
function reconcileRideReceipts(now, since, daily) {
  now = now || new Date();
  const out = { receipts: 0, charged: 0, holds: 0, adjusted: 0, unmatched: 0, holdsTotal: 0, currency: 'DOP' };
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return out;
  const lookback = new Date(now.getFullYear(), now.getMonth(), now.getDate() - RIDE_LOOKBACK_DAYS, 12);
  const from = since instanceof Date && since < lookback ? since : lookback;
  const fromKey = normalizeDateForCompare(from);
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, TX_NUM_COLS).getValues();
  const rides = [];
  values.forEach((r, i) => {
    if ((r[TX_COL.TYPE] || 'Transaction') !== 'Transaction' || !RIDE_MERCHANT_RE.test(String(r[TX_COL.MERCHANT] || ''))) return;
    if (!r[TX_COL.DATE] || normalizeDateForCompare(r[TX_COL.DATE]) < fromKey) return;
    const id = String(r[TX_COL.MESSAGE_ID] || '');
    if (!id || /^manual:/.test(id) || isSplitPart(id)) return;   // typed by hand: no alert email to look up; v1.1.80: a split's part
    if (isStatementRef(r[TX_COL.TX_REF])) return;   // v1.1.72: a card statement's row is what was charged, not an alert
    rides.push({ i: i, gmailId: id.replace(/_\d+$/, ''), day: dayNumber(r[TX_COL.DATE]), state: rideRowState(r[TX_COL.DESCRIPTION]) });
  });
  const open = rides.filter(x => !x.state && !(daily && dayNumber(now) - x.day > RIDE_DAILY_DAYS));
  if (!open.length) return out;

  const receipts = [];
  const after = Utilities.formatDate(new Date(Math.max(from.getTime() - 86400000,   // v1.1.174: from a few days before the oldest one open
    now.getTime() - (dayNumber(now) - Math.min.apply(null, open.map(x => x.day)) + 3) * 86400000)), Session.getScriptTimeZone(), 'yyyy/MM/dd');
  GmailApp.search(RIDE_RECEIPT_QUERY + ' after:' + after, 0, 200).forEach(thread => thread.getMessages().forEach(m => {
    if (!/uber\.com/i.test(String(m.getFrom() || '')) || !RIDE_RECEIPT_SUBJECT.test(String(m.getSubject() || ''))) return;
    let text = '';
    try { text = typeof m.getBody === 'function' ? htmlToPlainText(m.getBody()) : ''; } catch (e) { text = ''; }
    const parsed = parseUberTripReceipt(text || emailPlainText(m));
    if (!parsed || !parsed.payments.length) return;
    out.receipts++;
    parsed.payments.forEach(p => receipts.push({ bank: p.bank, currency: p.currency, amount: p.amount,
      requested: parsed.requested.getTime(), sent: m.getDate().getTime() }));
  }));
  if (!receipts.length) return out;

  // the alert's own time (the sheet keeps only the day): rides on the days around an open one
  const alerts = [];
  rides.forEach(x => {
    if (!open.some(o => Math.abs(o.day - x.day) <= 1)) return;
    let at = null;
    try { at = GmailApp.getMessageById(x.gmailId).getDate().getTime(); } catch (e) { at = null; }
    if (at === null) return;
    const r = values[x.i];
    alerts.push({ id: String(x.i), bank: String(r[TX_COL.BANK] || ''), currency: String(r[TX_COL.CURRENCY] || 'DOP'),
      amount: Math.abs(Number(r[TX_COL.AMOUNT]) || 0), at: at, state: x.state });
  });
  const result = matchRideReceipts(alerts, receipts);
  Object.keys(result.decisions).forEach(k => {
    const d = result.decisions[k], i = Number(k), r = values[i];
    const desc = String(r[TX_COL.DESCRIPTION] || r[TX_COL.MERCHANT] || '');
    const cur = String(r[TX_COL.CURRENCY] || 'DOP');
    if (d.kind === 'hold') {
      r[TX_COL.DESCRIPTION] = desc + RIDE_HOLD_SUFFIX;
      r[TX_COL.CATEGORY] = EXCLUDE_CATEGORY;
      r[TX_COL.AUTO_CATEGORY] = EXCLUDE_CATEGORY;
      out.holds++;
      out.holdsTotal += Math.abs(Number(r[TX_COL.AMOUNT]) || 0);
      out.currency = cur;
    } else if (d.kind === 'adjust') {
      r[TX_COL.AMOUNT] = d.amount;
      r[TX_COL.DESCRIPTION] = desc + RIDE_RECEIPT_MARK + ': ' + cur + ' ' + d.amount.toFixed(2) + ', the alert said ' + d.was.toFixed(2) + ')';
      out.adjusted++;
    } else {
      r[TX_COL.DESCRIPTION] = desc + RIDE_RECEIPT_MARK + ')';
      out.charged++;
    }
    sheet.getRange(i + 2, 1, 1, TX_NUM_COLS).setValues([r]);
    Logger.log('Uber receipt | ' + d.kind + ' | row ' + (i + 2) + ' | ' + r[TX_COL.BANK] + ' ' + cur + ' ' + (d.was || r[TX_COL.AMOUNT]) +
      (d.kind === 'adjust' ? ' → ' + d.amount : ''));
  });
  out.unmatched = result.unmatched.length;
  out.holdsTotal = Math.round(out.holdsTotal * 100) / 100;
  if (out.unmatched) Logger.log('Uber: ' + out.unmatched + ' ride alert(s) with no trip receipt near them — kept as charges');
  return out;
}

// ====================================================================================================
// 05_dailySummary.gs
// ====================================================================================================

/**
 * DAILY SUMMARY EMAIL — v1.1.24
 *
 * A short email about the previous day, sent by its own daily trigger at the
 * hour chosen in the Setup Wizard, from the user's own Gmail account, with a
 * link to the spreadsheet. Each section can be turned on or off in the wizard.
 *
 * Numbers follow the Dashboard's rules exactly: spending = Transaction and
 * Transfer rows that have a category other than "Exclude" or Investments & savings (Card Payment and
 * Cashback never count; reversals are negative rows and subtract), converted
 * to DOP-equivalent at the Dashboard's exchange rates. Transfers without a
 * category are listed on their own. Recommendations are fixed rules — no
 * guessing — and card tips only mention banks that have a cashback rate in the
 * Dashboard's credit-card table.
 *
 * Menu "📬 Send Daily Summary Now" sends the same email immediately (for a
 * test, or when the trigger is off).
 */
const SUMMARY_SECTIONS_DEFAULT = { totals: true, vsAverage: true, transfers: true, recommendations: true, cashback: true,
  investments: true };   // v1.1.32
const SUMMARY_MIN_HISTORY_DAYS = 7;
// v1.1.26: bills and fixed costs are left out of "day-to-day" comparisons — a rent
// or electricity payment would otherwise make any day look like an alarming spike.
// v1.1.70: the fixed categories of DEFAULT_CATEGORIES (02_categorizer.gs) — one list with the Dashboard's, which had
// drifted from this one (Electricity was a bill here but variable there)
function isBillCategory(cat) { return isFixedCategory(cat) || cat === OPEN_TRANSFERS_LABEL; }   // v1.1.175: those count once too
const SUMMARY_ABOVE_USUAL = 1.05;   // v1.1.26: only flag a category once it's 5%+ over its usual month
// v1.1.148 (reported: one RD$250 parking, "above your usual month (RD$83)"): and by at least this many RD$
const SUMMARY_ABOVE_USUAL_MIN = 500;
function isAboveUsual(mtd, usual) {
  return usual > 0 && mtd > usual * SUMMARY_ABOVE_USUAL && mtd - usual >= SUMMARY_ABOVE_USUAL_MIN;
}
// v1.1.64: yesterday is compared with a "typical day" — the median of the day-to-day totals of the last 60 days (days
// with nothing spent count as RD$0) — instead of the 30-day average, which one tank of fuel or one big purchase turned
// into "+730%". A day is flagged only when it ranks among the highest of those days (above the 90th percentile), and
// a purchase of several typical days is named apart so the rest of the day is compared on its own.
const SUMMARY_TYPICAL_WINDOW_DAYS = 60;
const SUMMARY_HIGH_DAY_PERCENTILE = 0.9;
const SUMMARY_SPORADIC_MULTIPLE = 3;

// Kinds of purchase with an unambiguous best card (see "Which card for what").
const CARD_TIP_RULES = [
  { label: 'Pharmacies', bank: 'BHD', test: /\b(FARMACIAS?|FCIA|FARMA\w*|FARM|MEDICAR|HIDALGOS)\b/ },
  { label: 'Supermarkets', bank: 'BANESCO', test: /\b(SM|SUPERMERCADOS?|SUPER|JUMBO|BRAVO|POLA|PLAZA LAMA|NACIONAL)\b/ },
  { label: 'Electricity and water', bank: 'BANESCO', test: /\b(EDESUR|EDENORTE|EDEESTE|CAASD)\b/ }
];

const SUMMARY_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SUMMARY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function summaryMoney(n) {
  const v = Math.round(Math.abs(Number(n) || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (n < 0 ? '−' : '') + 'RD$' + v;
}
function summaryPct(x) { return Math.round(Math.abs(x) * 100) + '%'; }
function summaryEscape(t) {
  return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
/**
 * v1.1.25: GmailApp.sendEmail() breaks characters outside Unicode's Basic
 * Multilingual Plane — every emoji arrived as six "�" (its surrogate pair
 * encoded as two separate 3-byte sequences), while BMP characters such as
 * — → − came through fine. So the HTML body is sent as pure ASCII (each
 * non-ASCII character as a numeric entity, which every client decodes), and
 * the subject and plain-text body, where entities don't exist, carry no
 * emoji at all.
 */
function toAsciiHtml(html) {
  let out = '';
  for (const ch of String(html)) {            // for…of walks code points, keeping surrogate pairs together
    const cp = ch.codePointAt(0);
    out += cp < 128 ? ch : '&#' + cp + ';';
  }
  return out;
}
function stripAstral(text) {
  return String(text).replace(/[\u{10000}-\u{10FFFF}]\uFE0F?[ ]?/gu, '');
}

/** v1.1.64: median of a list of numbers (the mean of the middle two for an even count); null when empty. */
function summaryMedian(list) {
  if (!list.length) return null;
  const a = list.slice().sort((x, y) => x - y), mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}
/** v1.1.64: nearest-rank percentile (p in 0..1) — always a value that occurred; null when empty. */
function summaryPercentile(list, p) {
  if (!list.length) return null;
  const a = list.slice().sort((x, y) => x - y);
  return a[Math.min(a.length, Math.max(1, Math.ceil(p * a.length))) - 1];
}

function keyToDate(key) {
  const m = String(key).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null;
}

/** Net monthly income in DOP-equivalent — same arithmetic as the Dashboard's income box. */
function computeNetIncomeDop(config, rates) {
  const d = config.deductions || {};
  const gross = Number(config.monthlyIncome) || 0;
  const salary = config.incomeCurrency === 'DOP'
    ? gross - (d.ARS || 0) - (d.AFP || 0) - (d.ISR || 0)
    : (gross - (d.ARS || 0) - (d.AFP || 0) - gross * (d.taxRate || 0) / 100) * rates.USD;
  // v1.1.27: other income is added in full, in its own currency
  // v1.1.59: every other income line in, every other deduction line out, each at its currency's rate. A config object
  // from before (a single otherIncome) still counts it.
  const incomes = Array.isArray(config.otherIncomes) ? config.otherIncomes
    : (Number(config.otherIncome) > 0 ? [{ amount: Number(config.otherIncome), currency: config.otherIncomeCurrency === 'USD' ? 'USD' : 'DOP' }] : []);
  return salary + moneyLinesDop(incomes, rates) - moneyLinesDop(config.otherDeductions || [], rates);
}

const SUMMARY_PACE_FROM_DAY = 5;   // before it, one purchase decides the month's pace (the Dashboard too, v1.1.174)
/**
 * Everything the email needs about the day before `opts.today`. Pure (no
 * Gmail/Sheets calls) — see tests/.
 * opts: { today: Date, rates: {USD, EUR, COP}, netIncomeDop, cards: [{bank, rate}] }
 */
function computeDailySummary(values, opts) {
  const rates = opts.rates;
  const today = opts.today;
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 12);
  const dayKey = normalizeDateForCompare(day);
  const shiftKey = n => normalizeDateForCompare(new Date(day.getFullYear(), day.getMonth(), day.getDate() + n, 12));
  const monthKey = dayKey.slice(0, 7);
  const prevMonths = [1, 2, 3].map(k => normalizeDateForCompare(new Date(day.getFullYear(), day.getMonth() - k, 1, 12)).slice(0, 7));
  const toDop = (amount, cur) => (Number(amount) || 0) * ({ USD: rates.USD, EUR: rates.EUR, COP: rates.COP }[cur] || 1);

  const s = {
    day: day, dayKey: dayKey, spent: 0, spentDayToDay: 0, purchases: 0, received: 0, receivedCategories: [], items: [], openTransfers: [], openTransfersTotal: 0,
    mtd: 0, mtdFixed: 0, mtdByCategory: {}, prevByCategory: {}, prevMonthsWithData: 0,
    mtdOpenCount: 0, mtdOpenTotal: 0, firstKey: null, prevMtd: 0, prevMonthAny: false,
    dayOfMonth: day.getDate(), daysInMonth: new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate(),
    netIncomeDop: Number(opts.netIncomeDop) || 0
  };
  const monthsSeen = {};
  const windowStartKey = shiftKey(-SUMMARY_TYPICAL_WINDOW_DAYS);
  const weekStartKey = shiftKey(-6);          // v1.1.26: last 7 days incl. yesterday
  const dayTotals = {};
  const dayToDayTotals = {};                  // v1.1.64: day-to-day spending per day, for the typical day
  const rewardRows = [], rewardsFrom = shiftKey(-62);   // v1.1.104
  const credits = [];   // v1.1.149: cashback the tracker learned of since the last summary
  const creditsSince = opts.cashbackSince ? new Date(opts.cashbackSince).getTime() : NaN;

  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[TX_COL.DATE]) continue;
    const key = normalizeDateForCompare(r[TX_COL.DATE]);
    const type = r[TX_COL.TYPE] || 'Transaction';
    const saved = canonicalCategory(r[TX_COL.CATEGORY]);   // v1.1.144: case and spaces as the Dashboard's SUMIFS
    const open = type === 'Transfer' && saved === '', cat = open ? OPEN_TRANSFERS_LABEL : saved;   // v1.1.175: counted, as in the Dashboard
    const amt = toDop(r[TX_COL.AMOUNT], r[TX_COL.CURRENCY]);
    // v1.1.51: money received with a category reduces that category (its amount is negative)
    const spend = (type === 'Transaction' || type === 'Transfer' || type === 'Incoming') && isSpendingCategory(cat);   // v1.1.70
    const month = key.slice(0, 7);
    const item = { merchant: String(r[TX_COL.MERCHANT] || ''), bank: String(r[TX_COL.BANK] || ''), category: cat, amount: amt, type: type };
    // v1.1.104: the last ~2 months, for the month's progress (v1.1.128: calendar month) and the card payments
    if (key >= rewardsFrom && key <= dayKey) rewardRows.push(Object.assign({ day: key }, item, { category: saved }));

    // v1.1.149: by when the row was saved, not by its date — a statement arrives days after the credit
    if (type === 'Cashback' && key >= rewardsFrom && new Date(r[TX_COL.TIMESTAMP]).getTime() >= creditsSince) {
      credits.push({ day: key, bank: item.bank, amount: Math.abs(amt), statement: /:STMT:/.test(String(r[TX_COL.TX_REF] || '')) });
    }

    if (spend && (s.firstKey === null || key < s.firstKey)) s.firstKey = key;
    // v1.1.80: money received toward a category (negative: a roommate's share, a split part) still reduces the month,
    // but it is not a purchase of its day. Reported: two rent shares dated on the 3rd turned the day's purchases into
    // "−RD$16,000 spent · No spending logged". Spent, the typical day and the last 7 days count what went out.
    const out = spend && amt > 0;
    if (key === dayKey) {
      if (spend) s.items.push(item);
      if (out) {
        s.spent += amt; s.purchases++;
        if (!isBillCategory(cat)) s.spentDayToDay += amt;
      } else if (spend && amt < 0) {
        s.received += -amt;
        if (s.receivedCategories.indexOf(cat) === -1) s.receivedCategories.push(cat);
      }
      if (open) { s.openTransfers.push(item); s.openTransfersTotal += amt; }
    }
    if (out && !isBillCategory(cat) && key >= windowStartKey && key < dayKey) dayToDayTotals[key] = (dayToDayTotals[key] || 0) + amt;
    if (out && key >= weekStartKey && key <= dayKey) dayTotals[key] = (dayTotals[key] || 0) + amt;
    if (month === monthKey && key <= dayKey) {
      if (spend) {
        s.mtd += amt; s.mtdByCategory[cat] = (s.mtdByCategory[cat] || 0) + amt;
        if (isBillCategory(cat)) s.mtdFixed += amt;
      }
      if (open) { s.mtdOpenCount++; s.mtdOpenTotal += amt; }
    }
    // v1.1.145: the month before up to the same day (the 13th: its 1st–13th), for "This month"
    if (spend && month === prevMonths[0]) {
      s.prevMonthAny = true;
      if (Number(key.slice(8, 10)) <= s.dayOfMonth) s.prevMtd += amt;
    }
    if (spend && prevMonths.indexOf(month) !== -1) {
      s.prevByCategory[cat] = (s.prevByCategory[cat] || 0) + amt;
      monthsSeen[month] = true;
    }
  }

  // v1.1.64: typical day over the 60 days before yesterday — or fewer, if tracking started later. Every day counts,
  // RD$0 included. Day-to-day spending only (bills and fixed costs excluded on both sides, as since v1.1.26).
  const windowStart = s.firstKey && s.firstKey > windowStartKey ? s.firstKey : windowStartKey;
  s.historyDays = Math.max(0, Math.round((day - keyToDate(windowStart)) / 86400000));
  const history = [];
  for (let n = 1; n <= s.historyDays; n++) history.push(dayToDayTotals[shiftKey(-n)] || 0);
  const enough = s.historyDays >= SUMMARY_MIN_HISTORY_DAYS;
  s.typicalDay = enough ? summaryMedian(history) : null;
  s.highDayThreshold = enough ? summaryPercentile(history, SUMMARY_HIGH_DAY_PERCENTILE) : null;
  const comparable = s.typicalDay !== null && s.typicalDay > 0;
  // A threshold of RD$0 (most days with nothing spent) would make every purchase "high": no warning then.
  s.highDay = comparable && s.highDayThreshold > 0 && s.spentDayToDay > s.highDayThreshold;
  s.vsTypical = comparable && s.spentDayToDay > 0 ? s.spentDayToDay / s.typicalDay - 1 : null;
  // Purchases of several typical days at once (fuel, an appliance): named apart, the rest compared on its own
  s.sporadic = comparable ? s.items.filter(it => !isBillCategory(it.category) && it.amount >= s.typicalDay * SUMMARY_SPORADIC_MULTIPLE)
    .sort((a, b) => b.amount - a.amount).map(it => ({ merchant: it.merchant, amount: it.amount })) : [];
  s.restDayToDay = s.spentDayToDay - s.sporadic.reduce((sum, it) => sum + it.amount, 0);
  s.vsTypicalRest = comparable ? s.restDayToDay / s.typicalDay - 1 : null;
  s.prevMonthsWithData = Object.keys(monthsSeen).length;
  s.usualByCategory = {};
  if (s.prevMonthsWithData) {
    Object.keys(s.prevByCategory).forEach(c => { s.usualByCategory[c] = s.prevByCategory[c] / s.prevMonthsWithData; });
  }
  // v1.1.65: bills and fixed costs are paid once a month, mostly at its start: they count once, not times the days
  // left (a rent paid on day 1 made day 5 project the month at 6.2 rents). Bills of a usual month not paid yet are
  // added, so the pace is not low before rent day. Only day-to-day spending is extrapolated.
  s.mtdDayToDay = s.mtd - s.mtdFixed;
  s.pendingFixed = fixedCategoryNames()
    .reduce((sum, c) => sum + Math.max(0, (s.usualByCategory[c] || 0) - (s.mtdByCategory[c] || 0)), 0);
  s.projected = s.dayOfMonth ? s.mtdFixed + s.pendingFixed + s.mtdDayToDay / s.dayOfMonth * s.daysInMonth : 0;
  s.mtdPct = s.netIncomeDop > 0 ? s.mtd / s.netIncomeDop : null;
  s.projectedPct = s.netIncomeDop > 0 ? s.projected / s.netIncomeDop : null;
  s.items.sort((a, b) => b.amount - a.amount);
  // v1.1.26: extra material for the redesigned email
  s.elapsedPct = s.dayOfMonth / s.daysInMonth;
  s.last7 = [-6, -5, -4, -3, -2, -1, 0].map(n => {
    const date = new Date(day.getFullYear(), day.getMonth(), day.getDate() + n, 12);
    const key = normalizeDateForCompare(date);
    return { key: key, date: date, amount: dayTotals[key] || 0 };
  });
  s.mtdTop = Object.keys(s.mtdByCategory)
    .filter(c => !isBillCategory(c))
    .map(c => ({ cat: c, mtd: s.mtdByCategory[c], usual: s.usualByCategory[c] || 0 }))
    .filter(c => c.mtd > 0).sort((a, b) => b.mtd - a.mtd).slice(0, 5);
  s.mtdBills = Object.keys(s.mtdByCategory).filter(isFixedCategory)
    .reduce((sum, c) => sum + s.mtdByCategory[c], 0);
  s.lastRun = opts.lastRun || null;
  s.now = opts.now || today;
  s.investments = opts.investments || null;   // v1.1.32
  s.ibkrToken = opts.ibkrToken || null;       // v1.1.89: IBKR's token about to expire, or expired
  s.notSent = opts.notSent || null;           // v1.1.90: the previous summary wasn't sent
  s.recommendations = summaryRecommendations(s);
  s.tips = summaryCardTips(s.items, opts.cards || [], rewardRows.filter(r => r.day.slice(0, 7) === dayKey.slice(0, 7)), opts.promotions || [], dayKey);
  // v1.1.145: the month's cashback so far (as the monthly email's tile), to act on while the month runs
  s.hasCards = (opts.cards || []).length > 0;
  if (s.hasCards) {
    const back = missedCashback(rewardRows.filter(r => r.day.slice(0, 7) === dayKey.slice(0, 7)), opts.cards, opts.promotions || []);
    s.cashbackEarned = back.earned;
    s.cashbackMissed = back.total;
  }
  s.cashbackCredits = groupCashbackCredits(credits);   // v1.1.149
  s.prevMonthName = SUMMARY_MONTHS[(day.getMonth() + 11) % 12];
  // v1.1.101: the Promotions sheet — today's, and a promotion yesterday's purchase missed (one tip per merchant)
  const promo = promotionSummary(opts.promotions || [], normalizeDateForCompare(today), dayKey, s.items, opts.cards || []);
  s.promotionsToday = promo.today;
  promo.tips.forEach(t => { if (!s.tips.some(x => x.text.indexOf(t.text.split(' (')[0] + ' (') === 0)) s.tips.push(t); });
  // v1.1.104: the minimums and caps (v1.1.128: of the calendar month), the card payments coming up, and on Mondays the week's promotions
  const todayKey = normalizeDateForCompare(today);
  s.progress = cycleProgress(rewardRows, opts.cards || [], dayKey);
  s.dues = dueNotices(opts.cards || [], opts.cardDues || {}, rewardRows.filter(r => r.type === 'Card Payment').map(r => ({ day: r.day, bank: r.bank,
    amount: Math.abs(r.amount) })).concat(opts.extraPayments || []), todayKey);
  s.weekPromotions = today.getDay() === 1 ? weekPromotions(opts.promotions || [], todayKey, opts.cards || []) : [];
  // v1.1.106: a bank that published a new month's promotions, said once
  s.publications = publicationNotes(newlyPublished(opts.sharedBanks || {}, opts.publishedSeen || {}, todayKey), opts.promotions || [], opts.cards || []);
  return s;
}

/**
 * v1.1.149: [{day, bank, amount, statement}] → one line per bank [{bank, amount, text}], the largest first. A statement can
 * bring several (BANESCO credits each kind of purchase apart): their sum, and the days they were credited. Pure.
 */
function groupCashbackCredits(credits) {
  const by = {};
  credits.forEach(c => { (by[c.bank] = by[c.bank] || []).push(c); });
  return Object.keys(by).map(bank => {
    const list = by[bank], days = list.map(c => c.day).sort(), first = days[0], last = days[days.length - 1];
    const on = key => { const d = keyToDate(key); return SUMMARY_MONTHS[d.getMonth()] + ' ' + d.getDate(); };
    return { bank: bank, amount: list.reduce((sum, c) => sum + c.amount, 0),
      text: 'credited ' + on(first) + (last !== first ? ' – ' + on(last) : '') + (list.length > 1 ? ' · ' + list.length + ' credits' : '') +
        (list.some(c => c.statement) ? ' · from the card statement' : '') };
  }).sort((a, b) => b.amount - a.amount);
}

/**
 * v1.1.167 (requested): from the log of statements (noteStatements) → { received: [{title, meta, right}], late: [{tone, text, name}] }.
 * Received: read since the last summary sent, from an email of the last week (old ones read by date range are not news).
 * Late: a month and STATEMENT_LATE_DAYS after the last one arrived (they are monthly), said once per missing statement;
 * nothing from an account quiet for longer than STATEMENT_QUIET_DAYS, probably closed. opts: usdRate, minimums {account in
 * lower case: US$}. Pure.
 */
const STATEMENT_LATE_DAYS = 10, STATEMENT_QUIET_DAYS = 120, STATEMENT_NEWS_DAYS = 7;
function statementNotices(log, since, now, opts) {
  const all = Object.keys(log || {}).map(k => log[k]), at = iso => new Date(iso).getTime();
  const money = (n, cur) => (cur === 'USD' ? summaryMoney(n).replace('RD$', 'US$') : summaryMoney(n));
  const received = all.filter(x => at(x.read) >= at(since) && at(x.arrived) >= now.getTime() - STATEMENT_NEWS_DAYS * 86400000)
    .sort((a, b) => a.name < b.name ? -1 : 1).map(x => {
      const meta = x.cut ? ['cut ' + promoShortDay(x.cut)] : [];
      if (x.due) meta.push('due ' + promoShortDay(x.due));
      const min = (opts.minimums || {})[x.name.toLowerCase()] || 0, usd = x.currency === 'USD' ? x.balance : opts.usdRate > 0 ? x.balance / opts.usdRate : null;
      if (min > 0 && x.balance !== undefined && usd !== null) {
        meta.push(usd >= min - 0.5 ? 'above your minimum' : '⚠ ' + money(min - usd, 'USD') + ' under your minimum');
      }
      if (x.kind !== 'fund') {
        const review = x.review ? ', ' + x.review + (x.review === 1 ? ' needs' : ' need') + ' a category' : '';
        meta.push((x.kind === 'card' && x.purchases ? summaryCount(x.purchases, 'purchase') + ' the alerts missed' : x.added ? summaryCount(x.added, 'new movement') : 'nothing new') + review);
      }
      const amount = x.kind === 'card' ? x.closing : x.balance;
      return { title: x.name, meta: meta.join(' · '), right: amount === undefined || amount === null ? '' : money(amount, x.currency) };
    });
  const late = all.filter(x => {
    const last = new Date(x.arrived), expected = new Date(last.getFullYear(), last.getMonth() + 1, last.getDate() + STATEMENT_LATE_DAYS, 12);
    return x.lateSaid !== x.arrived && now > expected && now.getTime() - last.getTime() < STATEMENT_QUIET_DAYS * 86400000;
  }).map(x => ({ tone: 'warn', name: x.name, text: 'No statement from ' + x.name + (x.cut ? ' since the one of ' + promoShortDay(x.cut) + ', which' : ': the last one') +
    ' arrived on ' + promoShortDay(normalizeDateForCompare(new Date(x.arrived))) + '. They usually come every month: check with the bank.' }));
  return { received: received, late: late };
}
/** v1.1.167: the late statements an email that was sent already said. */
function rememberLateStatements(late) {
  if (!late.length) return;
  const log = readStatementLog();
  late.forEach(x => { if (log[x.name]) log[x.name].lateSaid = log[x.name].arrived; });
  PropertiesService.getScriptProperties().setProperty(STATEMENT_LOG_PROPERTY, JSON.stringify(log));
}

/** Fixed rules → [{icon, text}]. */
function summaryRecommendations(s) {
  const out = [];
  if (s.spent <= 0) {
    out.push({ icon: '🟢', text: 'No spending logged yesterday.' });
  } else if (s.highDay) {
    // v1.1.64: from the day's rank among the last 60 days, not from a percentage over the average
    const top = s.items.filter(it => !isBillCategory(it.category))[0];
    out.push({ icon: '🟠', text: 'Day-to-day spending (' + summaryMoney(s.spentDayToDay) + ') was one of your highest days in the last ' +
      s.historyDays + ' days (the top ' + summaryPct(1 - SUMMARY_HIGH_DAY_PERCENTILE) + ' start above ' + summaryMoney(s.highDayThreshold) +
      '). A typical day is ' + summaryMoney(s.typicalDay) + '.' + (s.sporadic.length ? ' It includes ' + summarySporadicText(s.sporadic) + '.'
      : ' Biggest item: ' + top.merchant + ' (' + summaryMoney(top.amount) + ').') });
  } else if (s.vsTypical !== null && s.vsTypical < -0.3) {
    out.push({ icon: '🟢', text: 'Nice — day-to-day spending was ' + summaryPct(s.vsTypical) + ' below a typical day (' +
      summaryMoney(s.typicalDay) + ').' });
  }
  if (s.projectedPct !== null && s.dayOfMonth >= SUMMARY_PACE_FROM_DAY) {
    if (s.projectedPct > 1) {
      out.push({ icon: '🔴', text: 'At this pace the month ends around ' + summaryMoney(s.projected) + ' — ' +
        summaryPct(s.projectedPct) + ' of your net income.' });
    } else if (s.projectedPct > 0.85) {
      out.push({ icon: '🟠', text: 'Month pace: about ' + summaryPct(s.projectedPct) + ' of your net income by month-end.' });
    } else {
      out.push({ icon: '🟢', text: 'On track: at this pace the month ends at about ' + summaryPct(s.projectedPct) +
        ' of your net income.' });
    }
  }
  Object.keys(s.mtdByCategory)
    .filter(c => !isBillCategory(c))
    .map(c => ({ cat: c, mtd: s.mtdByCategory[c], usual: s.usualByCategory[c] || 0 }))
    .filter(x => isAboveUsual(x.mtd, x.usual))
    .sort((a, b) => b.mtd / b.usual - a.mtd / a.usual)
    .slice(0, 2)
    .forEach(x => out.push({ icon: '🟠', text: x.cat + ': ' + summaryMoney(x.mtd) +
      ' so far this month, already above your usual month (' + summaryMoney(x.usual) + ').' }));
  if (s.mtdOpenCount > 0) {
    out.push({ icon: '📝', text: summaryCount(s.mtdOpenCount, 'transfer') + ' this month ' + (s.mtdOpenCount === 1 ? 'has' : 'have') + ' no category (' + summaryMoney(s.mtdOpenTotal) +
      ', counted in the total) — add a Custom Rule, or use "Exclude" for transfers between your own accounts.' });
  }
  return out;
}

/** v1.1.64: "SHELL, RD$2,500; FERRETERIA, RD$1,500" — the first three, then "and N more". */
function summarySporadicText(list) {
  const shown = list.slice(0, 3).map(it => it.merchant + ', ' + summaryMoney(it.amount)).join('; ');
  return shown + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');
}

/**
 * v1.1.64: how yesterday compares with a typical day, for the hero chip, the line under it and the subject.
 * No percentage when there is too little history or the typical day is RD$0; big one-off purchases are named and the
 * rest of the day is compared on its own. Returns {chip: {text, tone}, line, subject}.
 */
function summaryTypicalView(s) {
  const typical = summaryMoney(s.typicalDay);
  if (s.spent <= 0) return { chip: { text: 'No spending logged', tone: 'good' }, line: '', subject: '' };
  if (s.spentDayToDay <= 0) return { chip: { text: 'Only bills and fixed costs', tone: 'info' }, line: '', subject: '' };
  if (s.typicalDay === null) {
    return { chip: { text: 'Typical day available after ' + SUMMARY_MIN_HISTORY_DAYS + ' days of history', tone: 'note' }, line: '', subject: '' };
  }
  if (!(s.typicalDay > 0)) {
    return { chip: { text: 'Most days have no day-to-day spending — no typical day to compare with yet', tone: 'note' }, line: '', subject: '' };
  }
  const chip = s.highDay ? { text: 'One of your highest days in the last ' + s.historyDays + ' days', tone: 'warn' }
    : s.vsTypical < -0.1 ? { text: 'Below a typical day', tone: 'good' }
    : s.vsTypical > 0.1 ? { text: 'Above a typical day, not unusual', tone: 'info' }
    : { text: 'Close to a typical day', tone: 'info' };
  // v1.1.80: the subject shows the day's total, rent included, but only day-to-day spending is compared — "RD$38,000
  // spent (−50% vs. typical day)" read as if the whole day was below a typical one. With fixed costs that day, say so.
  const fixed = s.spent - s.spentDayToDay;
  const hasFixed = fixed >= 0.005;
  const fixedNote = hasFixed ? ' · bills and fixed costs (' + summaryMoney(fixed) + ') not compared' : '';
  if (s.sporadic.length) {
    const first = s.sporadic[0];
    return { chip: chip,
      line: 'Includes ' + summarySporadicText(s.sporadic) + ' · ' + (s.restDayToDay > 0
        ? 'the rest of the day (' + summaryMoney(s.restDayToDay) + ') ' + summarySignedPct(s.vsTypicalRest) + ' vs. a typical day (' + typical + ')'
        : 'nothing else day-to-day (a typical day is ' + typical + ')') + fixedNote,
      subject: ' (incl. ' + first.merchant + ' ' + summaryMoney(first.amount) + (s.sporadic.length > 1 ? ' and ' + (s.sporadic.length - 1) + ' more' : '') + ')' };
  }
  if (hasFixed) {
    return { chip: chip,
      line: 'Day-to-day ' + summaryMoney(s.spentDayToDay) + ' ' + summarySignedPct(s.vsTypical) + ' vs. a typical day (' + typical + ')' + fixedNote,
      subject: ' (day-to-day ' + summaryMoney(s.spentDayToDay) + ', ' + summarySignedPct(s.vsTypical) + ' vs. typical day)' };
  }
  // v1.1.145 (requested): the comparison and its verdict in one chip (they were a chip, a line and a tile)
  const verdict = s.highDay ? 'one of your highest in ' + s.historyDays + ' days' : s.vsTypical > 0.1 ? 'not unusual' : '';
  return { chip: { text: summarySignedPct(s.vsTypical) + ' vs. a typical day (' + typical + ')' + (verdict ? ' · ' + verdict : ''), tone: chip.tone },
    line: '', subject: ' (' + summarySignedPct(s.vsTypical) + ' vs. typical day)' };
}

/**
 * Card tips for yesterday's purchases. v1.1.129: from each card's program (CARD_PROGRAMS, the same rules as the monthly
 * "cashback left on the table"), no longer only pharmacies, supermarkets and utilities (CARD_TIP_RULES, still the rules
 * of a card with no product). `monthRows`: this month's purchases so far, for the programs' minimums. Pure.
 */
function summaryCardTips(items, cards, monthRows, promotions, dayKey) {
  return dailyCardTips(items, cards || [], monthRows || items, promotions || [], dayKey || '');
}

/**
 * EMAIL KIT — v1.1.26. Small building blocks shared by the daily and the
 * monthly summary. Email clients (Gmail above all) only reliably render
 * TABLE layout with INLINE styles: no flexbox/grid, no <style> classes, no
 * scripts, no external images. Every block returns an HTML string; text
 * passed in is escaped here. The final HTML goes through toAsciiHtml().
 */
const EK = {
  font: "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
  navy: '#1F3864', accent: '#4472C4', text: '#1F2937', muted: '#6B7280', faint: '#9CA3AF',
  line: '#E5E7EB', soft: '#F5F7FB', page: '#EEF1F6', track: '#E8ECF3',
  tones: {
    good: { fg: '#2E7D32', bg: '#E8F5E9', icon: '🟢' },
    warn: { fg: '#B45309', bg: '#FFF4E5', icon: '🟠' },
    bad:  { fg: '#B91C1C', bg: '#FDECEC', icon: '🔴' },
    info: { fg: '#1D4ED8', bg: '#EAF1FE', icon: '🔵' },
    note: { fg: '#4B5563', bg: '#F3F4F6', icon: '📝' }
  },
  heat: ['#F3F4F6', '#DBE6FA', '#B4CCF3', '#7FA6E8', '#4472C4', '#1F3864']
};
const SUMMARY_DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SUMMARY_MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
                             'September', 'October', 'November', 'December'];

function ekTone(name) { return EK.tones[name] || EK.tones.note; }

function ekChip(text, tone) {
  const t = ekTone(tone);
  return '<span style="display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;' +
    'line-height:18px;background:' + t.bg + ';color:' + t.fg + '">' + summaryEscape(text) + '</span>';
}

/** A section row inside the card: small caps title + content. */
function ekSection(title, inner) {
  return '<tr><td style="padding:22px 28px 0">' +
    '<div style="font-size:11px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:' + EK.muted +
    ';margin:0 0 10px">' + summaryEscape(title) + '</div>' + inner + '</td></tr>';
}

/** Tiles in one row: [{label, value, sub, tone}] */
function ekKpis(tiles) {
  const w = Math.floor(100 / tiles.length);
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;' +
    'border-spacing:0"><tr>' + tiles.map((t, i) =>
      '<td width="' + w + '%" valign="top" style="padding:0 ' + (i < tiles.length - 1 ? '8px' : '0') + ' 0 0">' +
      '<div style="background:' + EK.soft + ';border-radius:10px;padding:12px 12px 11px">' +
      '<div style="font-size:11px;color:' + EK.muted + ';text-transform:uppercase;letter-spacing:.5px">' + summaryEscape(t.label) + '</div>' +
      '<div style="font-size:19px;font-weight:700;color:' + (t.tone ? ekTone(t.tone).fg : EK.navy) + ';margin:4px 0 2px;' +
      'white-space:nowrap">' + summaryEscape(t.value) + '</div>' +
      '<div style="font-size:12px;color:' + EK.muted + '">' + summaryEscape(t.sub || '') + '</div></div></td>').join('') +
    '</tr></table>';
}

/** Labelled horizontal bar: fraction 0..1 (clamped), colour, right-hand text. */
function ekBar(label, fraction, color, right, sub) {
  const pct = Math.max(0, Math.min(1, Number(fraction) || 0));
  const fill = pct > 0 ? '<div style="width:' + Math.max(2, Math.round(pct * 100)) + '%;height:8px;background:' + color +
    ';border-radius:999px;font-size:0;line-height:0">&nbsp;</div>' : '';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px">' +
    '<tr><td style="font-size:14px;color:' + EK.text + ';padding:0 0 5px">' + summaryEscape(label) + '</td>' +
    '<td align="right" style="font-size:14px;font-weight:600;color:' + EK.text + ';padding:0 0 5px;white-space:nowrap">' +
    summaryEscape(right) + '</td></tr>' +
    '<tr><td colspan="2" style="background:' + EK.track + ';border-radius:999px;height:8px;font-size:0;line-height:0">' +
    fill + '</td></tr>' + (sub ? '<tr><td colspan="2" style="font-size:12px;color:' + EK.muted + ';padding:4px 0 0">' + sub +
    '</td></tr>' : '') + '</table>';
}

/** Vertical mini columns: [{label, sub, value, highlight}] — max height 70 px. */
function ekColumns(cols) {
  const max = Math.max.apply(null, cols.map(c => c.value).concat([1]));
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' + cols.map(c => {
    const h = c.value > 0 ? Math.max(4, Math.round(c.value / max * 70)) : 2;
    const color = c.highlight ? EK.accent : (c.value > 0 ? '#B4CCF3' : EK.line);
    return '<td valign="bottom" align="center" style="padding:0 3px;height:92px">' +
      '<div style="font-size:10px;color:' + (c.highlight ? EK.navy : EK.faint) + ';font-weight:' + (c.highlight ? 700 : 400) +
      ';margin:0 0 3px;white-space:nowrap">' + summaryEscape(c.sub) + '</div>' +
      '<div style="height:' + h + 'px;background:' + color + ';border-radius:5px 5px 2px 2px;font-size:0;line-height:0">&nbsp;</div></td>';
  }).join('') + '</tr><tr>' + cols.map(c =>
    '<td align="center" style="font-size:11px;padding:6px 0 0;color:' + (c.highlight ? EK.navy : EK.muted) +
    ';font-weight:' + (c.highlight ? 700 : 400) + '">' + summaryEscape(c.label) + '</td>').join('') + '</tr></table>';
}

/** List rows: [{title, meta, right, rightTone}] */
function ekList(rows) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + rows.map((r, i) =>
    '<tr><td style="padding:9px 0;' + (i ? 'border-top:1px solid ' + EK.line + ';' : '') + '">' +
    '<div style="font-size:14px;font-weight:600;color:' + EK.text + '">' + summaryEscape(r.title) + '</div>' +
    (r.meta ? '<div style="font-size:12px;color:' + EK.muted + ';margin-top:2px">' + summaryEscape(r.meta) + '</div>' : '') +
    '</td><td align="right" valign="top" style="padding:9px 0 9px 12px;white-space:nowrap;font-size:14px;font-weight:700;color:' +
    (r.rightTone ? ekTone(r.rightTone).fg : EK.text) + ';' + (i ? 'border-top:1px solid ' + EK.line + ';' : '') + '">' +
    summaryEscape(r.right) + '</td></tr>').join('') + '</table>';
}

/**
 * v1.1.135: grouped promotions (groupPromotions) — per card its name (and the date they all end), then one box per rate
 * ("20% back") with a line per merchant: its name in bold, its days and terms in grey.
 */
function ekPromotionGroups(groups) {
  const t = ekTone('good');
  return groups.map(g => '<div style="font-size:13px;font-weight:700;color:' + EK.navy + ';margin:4px 0 6px">💳 ' + summaryEscape(g.card) +
    (g.until ? '<span style="font-weight:400;color:' + EK.muted + '"> &middot; all until ' + summaryEscape(promoShortDay(g.until)) + '</span>' : '') + '</div>' +
    g.tiers.map(tier => '<div style="border-left:4px solid ' + t.fg + ';background:' + t.bg + ';padding:8px 12px;border-radius:6px;margin:0 0 8px">' +
      '<div style="font-size:14px;font-weight:700;color:' + t.fg + ';margin:0 0 4px">' + t.icon + '&nbsp; ' + summaryEscape(summaryPct(tier.rate)) + ' back</div>' +
      tier.lines.map(l => '<div style="font-size:14px;line-height:1.45;color:' + EK.text + ';padding:1px 0 1px 22px"><b>' + summaryEscape(l.names) + '</b>' +
        (l.terms ? '<span style="color:' + EK.muted + ';font-size:13px"> &middot; ' + summaryEscape(l.terms) + '</span>' : '') + '</div>').join('') +
      '</div>').join('')).join('');
}

/** Coloured note cards: [{tone, text}] */
function ekNotes(notes) {
  return notes.map(n => {
    const t = ekTone(n.tone);
    return '<div style="border-left:4px solid ' + t.fg + ';background:' + t.bg + ';padding:10px 12px;border-radius:6px;' +
      'margin:0 0 8px;font-size:14px;line-height:1.45;color:' + EK.text + '">' + t.icon + '&nbsp; ' + summaryEscape(n.text) + '</div>';
  }).join('');
}

/** Buttons: [{text, url, primary}] (entries without a url are skipped). */
function ekButtons(buttons) {
  return buttons.filter(b => b.url).map(b =>
    '<a href="' + summaryEscape(b.url) + '" style="display:inline-block;margin:0 8px 8px 0;padding:11px 16px;border-radius:8px;' +
    'font-size:14px;font-weight:600;text-decoration:none;' + (b.primary
      ? 'background:' + EK.accent + ';color:#FFFFFF;border:1px solid ' + EK.accent
      : 'background:#FFFFFF;color:' + EK.accent + ';border:1px solid #C7D5EE') + '">' + summaryEscape(b.text) + '</a>').join('');
}

/** The whole email: hidden preheader, header band, content rows, footer. */
function ekShell(o) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light only"><title>' + summaryEscape(o.title) + '</title></head>' +
    '<body style="margin:0;padding:0;background:' + EK.page + '">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:' + EK.page + '">' + summaryEscape(o.preheader || '') +
    '&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + EK.page + '"><tr>' +
    '<td align="center" style="padding:24px 10px">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;' +
    'border-radius:14px;overflow:hidden;font-family:' + EK.font + ';color:' + EK.text + '">' +
    '<tr><td style="background:' + EK.navy + ';padding:22px 28px 20px">' +
    '<div style="font-size:12px;color:#B4CCF3;letter-spacing:.6px;text-transform:uppercase">' + summaryEscape(o.eyebrow) + '</div>' +
    '<div style="font-size:22px;font-weight:700;color:#FFFFFF;margin-top:4px">' + summaryEscape(o.title) + '</div>' +
    (o.subtitle ? '<div style="font-size:13px;color:#C9D6EE;margin-top:3px">' + summaryEscape(o.subtitle) + '</div>' : '') +
    '</td></tr>' + o.body +
    '<tr><td style="padding:22px 28px 26px">' + (o.buttons || '') + '</td></tr></table>' +
    '<div style="max-width:600px;font-family:' + EK.font + ';font-size:11px;line-height:1.5;color:' + EK.faint +
    ';padding:14px 12px 0">' + (o.footer || '') + '</div></td></tr></table></body></html>';
}

function summaryLongDate(d) {
  return SUMMARY_DAYS_FULL[d.getDay()] + ' ' + d.getDate() + ' ' + SUMMARY_MONTHS_FULL[d.getMonth()] + ' ' + d.getFullYear();
}
/** v1.1.74: "20 → 21 Oct" for the change of the day of `dayKey` (the end of the day before → its end). */
function summaryDayChangeLabel(dayKey) {
  const to = keyToDate(dayKey), from = keyToDate(addDaysKey(dayKey, -1));
  return from.getDate() + (from.getMonth() === to.getMonth() ? '' : ' ' + SUMMARY_MONTHS[from.getMonth()]) +
    ' → ' + to.getDate() + ' ' + SUMMARY_MONTHS[to.getMonth()];
}
/** v1.1.141: "1 purchase", "94 purchases". */
function summaryCount(n, word, plural) { return n + ' ' + (n === 1 ? word : plural || word + 's'); }
/** v1.1.143: "2025-06-30" → "Jun 30, 2025" (any other text as it is). */
function summaryKeyDate(key) {
  const k = String(key || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(k) ? SUMMARY_MONTHS[Number(k.slice(5, 7)) - 1] + ' ' + Number(k.slice(8, 10)) + ', ' + k.slice(0, 4) : k;
}
function summaryShortDate(d) {
  return SUMMARY_DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + SUMMARY_MONTHS[d.getMonth()];
}
function summaryTime(d) {
  const h = d.getHours(), m = d.getMinutes();
  return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' AM' : ' PM');
}
/** Compact money for small spaces: RD$1.2K, RD$45K, RD$1.3M. */
function summaryMoneyShort(n) {
  const a = Math.abs(Number(n) || 0);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e6) return sign + 'RD$' + (a / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (a >= 1e4) return sign + 'RD$' + Math.round(a / 1e3) + 'K';
  if (a >= 1e3) return sign + 'RD$' + (a / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return sign + 'RD$' + Math.round(a);
}
/** v1.1.32: US$ amounts for the investments section. */
function summaryUsd(n) {
  const v = Number(n) || 0;
  return (v < 0 ? '−' : '') + 'US$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function summarySignedUsd(n) { return (n > 0 ? '+' : '') + summaryUsd(n); }
/** Investment moves are mostly under 1% a day: two decimals (spending percentages stay whole numbers). */
function summarySignedPctFine(x) { const v = Number(x) || 0; return (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(2) + '%'; }

function summarySignedPct(x) {
  if (Math.round(Math.abs(x) * 100) === 0) return '±0%';   // v1.1.26: no "−0%"
  return (x >= 0 ? '+' : '−') + summaryPct(x);
}

/**
 * v1.1.26: one line about the morning update (written by runGmailMonitorCore()
 * into Script Properties) — so the email says when the data is stale or when
 * an email couldn't be read. Returns {tone, text}.
 */
function summaryDataHealth(lastRun, now) {
  if (!lastRun || !lastRun.at) {
    return { tone: 'note', text: 'Update status appears here after the next automatic morning update.' };
  }
  const at = new Date(lastRun.at);
  const hours = (now - at) / 3600000;
  const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  const when = (hours < 24 && sameDay ? 'today' : summaryShortDate(at)) + ' at ' + summaryTime(at);
  // v1.1.76: a run Apps Script stopped at its 6-minute limit (recorded as unfinished before its last steps)
  if (lastRun.unfinished) {
    if (hours * 60 < SUMMARY_RUN_LIMIT_MINUTES) {
      return { tone: 'note', text: 'An update started ' + when + ' is still running — numbers may change.' };
    }
    return { tone: 'warn', text: 'The update ' + when + ' did not finish: Apps Script stopped it at its 6-minute limit' +
      (lastRun.step ? ' during "' + lastRun.step + '"' : '') + ' · ' + summaryCount(lastRun.saved || 0, 'new transaction') + ' saved; ' +
      'what comes after that step (investments, the Dashboard) may be out of date. The next run finishes it, or run Monitor Gmail Now.' };
  }
  // v1.1.76: the summary is sent after the 6 AM update. Reported: the morning update died at the time limit and the
  // email showed the previous morning's "Data updated Sun 25 Oct at 6:39 AM" in green — only 25 hours, under 26.
  if (hours > 26 || (!sameDay && now.getHours() >= SUMMARY_MORNING_RUN_DONE_HOUR)) {
    return { tone: 'warn', text: 'No automatic update ' + (hours > 26 ? 'since ' : 'this morning — the last one was ') + when +
      ' — numbers may be incomplete. Check Extensions › Apps Script › Executions.' };
  }
  // v1.1.143: real plurals (was "1 new transaction(s) · 1 email(s)")
  let text = 'Data updated ' + when + ' · ' + summaryCount(lastRun.saved || 0, 'new transaction');
  if (lastRun.unparsed) text += ' · ' + summaryCount(lastRun.unparsed, 'email') + ' couldn\'t be read (left unread in Gmail)';
  if (lastRun.errors) text += ' · ' + summaryCount(lastRun.errors, 'error') + ' in the log';
  if (lastRun.unrecognized) text += ' · ' + summaryCount(lastRun.unrecognized, 'email') + ' in Unrecognized';   // v1.1.35
  const deferred = lastRun.deferred || [];
  if (deferred.length) text += ' · left for the next run (time limit): ' + deferred.join(', ');   // v1.1.76
  return { tone: lastRun.unparsed || lastRun.errors || lastRun.unrecognized || deferred.length ? 'warn' : 'good', text: text };
}
// v1.1.76: the daily update's trigger runs at 6 AM (createTrigger(), within the hour); by 7 it has started and, with
// Apps Script's limit, finished
const SUMMARY_MORNING_RUN_DONE_HOUR = 7;
const SUMMARY_RUN_LIMIT_MINUTES = 6;

/** Subject, HTML and plain-text bodies of the daily email. Pure — see tests/. */
function buildDailySummaryEmail(s, opts) {
  opts = opts || {};
  const sec = Object.assign({}, SUMMARY_SECTIONS_DEFAULT, opts.sections || {});
  const links = opts.links || { dashboard: opts.sheetUrl };
  const d = s.day;
  const view = summaryTypicalView(s);   // v1.1.64
  const subject = summaryShortDate(d) + ' ' + d.getFullYear() + ': ' + summaryMoney(s.spent) + ' spent' + view.subject;
  const rows = [], T = [];

  // ---- hero
  if (sec.totals) {
    // v1.1.80: money received toward a category that day, apart from what was spent
    const receivedText = s.received > 0 ? summaryMoney(s.received) + ' received toward ' + s.receivedCategories.join(', ') : '';
    const chip = ekChip(view.chip.text, view.chip.tone) + (view.line ? '<div style="font-size:13px;color:' + EK.muted +
      ';margin-top:8px">' + summaryEscape(view.line) + '</div>' : '') + (receivedText ? '<div style="font-size:13px;color:' +
      EK.muted + ';margin-top:6px">' + summaryEscape(receivedText) + ' (counted in the month, not as spending of the day)</div>' : '');
    rows.push('<tr><td style="padding:24px 28px 0">' +
      '<div style="font-size:13px;color:' + EK.muted + '">Spent yesterday · ' + summaryCount(s.purchases, 'purchase') + '</div>' +
      '<div style="font-size:40px;font-weight:800;color:' + EK.navy + ';line-height:1.15;margin:4px 0 10px">' +
      summaryMoney(s.spent) + '</div>' + chip + '</td></tr>');
    T.push('Yesterday (' + summaryLongDate(d) + '): ' + summaryMoney(s.spent) + ' · ' + summaryCount(s.purchases, 'purchase') +
      (s.typicalDay !== null && view.chip.text.indexOf('typical day (') === -1 ? ' · typical day ' + summaryMoney(s.typicalDay) : '') + ' · ' + view.chip.text);
    if (view.line) T.push(view.line);
    if (receivedText) T.push('Received toward your spending yesterday: ' + summaryMoney(s.received) + ' (' + s.receivedCategories.join(', ') + ')');
  }

  // ---- v1.1.104: card payments due in the next days (always: missing one costs interest)
  if ((s.dues || []).length) {
    rows.push(ekSection('Card payments due', ekNotes(s.dues)));
    T.push('', 'Card payments due:', ...s.dues.map(x => '  • ' + x.text));
  }

  // ---- v1.1.167: the statements that arrived, and the ones that didn't
  const st = s.statements || { received: [], late: [] };
  if (st.received.length || st.late.length) {
    rows.push(ekSection(st.received.length ? 'Statements received' : 'Statements', (st.received.length ? ekList(st.received) : '') +
      (st.late.length ? (st.received.length ? '<div style="height:8px"></div>' : '') + ekNotes(st.late) : '')));
    if (st.received.length) T.push('', 'Statements received:', ...st.received.map(x => '  • ' + x.title + (x.right ? ' — ' + x.right : '') + ' — ' + x.meta));
    if (st.late.length) T.push('', ...st.late.map(x => '⚠ ' + x.text));
  }

  // ---- month KPIs + pace
  if (sec.vsAverage) {
    // v1.1.145: against the month before at the same day (the share of net income is in the bar below)
    const prevSame = s.prevMonthName + ' 1–' + s.dayOfMonth;
    const tiles = [{ label: 'This month', value: summaryMoneyShort(s.mtd),
      sub: s.prevMonthAny ? prevSame + ': ' + summaryMoneyShort(s.prevMtd) : s.mtdPct !== null ? summaryPct(s.mtdPct) + ' of net income' : 'day ' + s.dayOfMonth + ' of ' + s.daysInMonth }];
    tiles.push({ label: 'Month-end pace', value: s.dayOfMonth >= SUMMARY_PACE_FROM_DAY ? summaryMoneyShort(s.projected) : '—',
      sub: s.dayOfMonth < SUMMARY_PACE_FROM_DAY ? 'from day ' + SUMMARY_PACE_FROM_DAY : (s.projectedPct !== null ? summaryPct(s.projectedPct) + ' of net income' : 'projected'),
      tone: s.projectedPct !== null && s.dayOfMonth >= SUMMARY_PACE_FROM_DAY ? (s.projectedPct > 1 ? 'bad' : s.projectedPct > 0.85 ? 'warn' : null) : null });
    // v1.1.145: the month's cashback so far (the typical day is in the chip above); without cards, the typical day as before
    if (s.hasCards) {
      tiles.push({ label: 'Cashback (est.)', value: summaryMoneyShort(s.cashbackEarned),
        sub: s.cashbackMissed >= 50 ? '≈ ' + summaryMoneyShort(s.cashbackMissed) + ' missed' : 'this month so far', tone: s.cashbackEarned > 0 ? 'good' : null });
    } else {
      tiles.push({ label: 'Typical day', value: s.typicalDay !== null ? summaryMoneyShort(s.typicalDay) : '—',
        sub: s.typicalDay !== null ? 'median of ' + s.historyDays + ' days' : 'not enough history yet' });
    }
    let inner = ekKpis(tiles);
    if (s.mtdPct !== null) {
      const used = s.mtdPct, elapsed = s.elapsedPct;
      const color = used > 1 ? ekTone('bad').fg : used > elapsed + 0.05 ? ekTone('warn').fg : ekTone('good').fg;
      inner += '<div style="height:14px;font-size:0">&nbsp;</div>' +
        ekBar('Net income used', used, color, summaryPct(used)) +
        ekBar('Month elapsed', elapsed, '#C7D5EE', summaryPct(elapsed));
    }
    rows.push(ekSection('This month', inner));
    T.push('', 'This month so far: ' + summaryMoney(s.mtd) + (s.mtdPct !== null ? ' (' + summaryPct(s.mtdPct) + ' of net income)' : '') +
      (s.prevMonthAny ? ' · ' + prevSame + ': ' + summaryMoney(s.prevMtd) : ''));
    if (s.hasCards) T.push('Cashback this month (estimated): ' + summaryMoney(s.cashbackEarned) + (s.cashbackMissed >= 50 ? ' (≈ ' + summaryMoney(s.cashbackMissed) + ' missed)' : ''));
    if (s.dayOfMonth >= SUMMARY_PACE_FROM_DAY) T.push('At this pace: ' + summaryMoney(s.projected) + (s.projectedPct !== null ? ' (' + summaryPct(s.projectedPct) + ' of net income)' : '') + ' by month-end');
    if (s.typicalDay === null) T.push('Typical day: not enough history yet (needs ' + SUMMARY_MIN_HISTORY_DAYS + ' days).');
  }

  // ---- v1.1.149: what a bank actually credited (the tile above is an estimate from your purchases)
  if (sec.cashback && (s.cashbackCredits || []).length) {
    rows.push(ekSection('Cashback credited', ekList(s.cashbackCredits.map(c => ({ title: c.bank, meta: c.text, right: summaryMoney(c.amount), rightTone: 'good' })))));
    T.push('', 'Cashback credited:', ...s.cashbackCredits.map(c => '  • ' + c.bank + ' — ' + summaryMoney(c.amount) + ' — ' + c.text));
  }

  // ---- last 7 days + purchases
  if (sec.totals) {
    if (s.last7.some(x => x.amount > 0)) rows.push(ekSection('Last 7 days', ekColumns(s.last7.map((x, i) => ({
      label: SUMMARY_DAYS[x.date.getDay()], sub: x.amount ? summaryMoneyShort(x.amount) : '·',
      value: Math.max(0, x.amount), highlight: i === s.last7.length - 1 })))));
    if (s.items.length) {
      const shown = s.items.slice(0, 6);
      let inner = ekList(shown.map(it => ({ title: it.merchant, meta: it.bank + ' · ' + it.category,
        right: summaryMoney(it.amount), rightTone: it.amount < 0 ? 'good' : null })));
      if (s.items.length > shown.length) {
        inner += '<div style="font-size:12px;color:' + EK.muted + ';padding-top:6px">+ ' + (s.items.length - shown.length) + ' more in Transactions</div>';
      }
      rows.push(ekSection('Yesterday\'s purchases', inner));
      shown.forEach(it => T.push('  • ' + it.merchant + ' — ' + it.bank + ' — ' + summaryMoney(it.amount)));
    }
  }

  // ---- categories this month vs usual
  if (sec.vsAverage && s.mtdTop.length) {
    const max = Math.max.apply(null, s.mtdTop.map(c => Math.max(c.mtd, c.usual || 0)).concat([1]));
    rows.push(ekSection('Where this month is going', s.mtdTop.map(c => {
      const over = isAboveUsual(c.mtd, c.usual);
      const sub = c.usual > 0 ? (over ? '<span style="color:' + ekTone('warn').fg + '">above usual ' +
        summaryEscape(summaryMoneyShort(c.usual)) + '</span>' : 'usual ' + summaryEscape(summaryMoneyShort(c.usual))) : '';
      return ekBar(c.cat, c.mtd / max, over ? ekTone('warn').fg : EK.accent, summaryMoney(c.mtd), sub);
    }).join('') + (s.mtdBills > 0 ? '<div style="font-size:12px;color:' + EK.muted + '">Plus bills and fixed costs: ' +
      summaryEscape(summaryMoney(s.mtdBills)) + ' (rent, gym, phone, subscriptions, electricity).</div>' : '')));
  }

  // ---- transfers to review
  if (sec.transfers && (s.openTransfers.length || s.mtdOpenCount)) {   // v1.1.104: nothing to review, no section
    let inner;
    if (s.openTransfers.length) {
      inner = ekList(s.openTransfers.map(t => ({ title: t.merchant, meta: t.bank + ' · no category', right: summaryMoney(t.amount) })));
    } else {
      inner = '<div style="font-size:14px;color:' + EK.muted + '">None yesterday.' +
        (s.mtdOpenCount ? ' ' + s.mtdOpenCount + ' still open this month (' + summaryMoney(s.mtdOpenTotal) + ').' : '') + '</div>';
    }
    rows.push(ekSection('Transfers to review', inner));
    T.push('', 'Transfers to review: ' + (s.openTransfers.length
      ? s.openTransfers.map(t => t.merchant + ' ' + summaryMoney(t.amount)).join(', ') : 'none yesterday'));
  }

  // ---- recommendations + tips
  if (sec.recommendations) {
    const tone = { '🟢': 'good', '🟠': 'warn', '🔴': 'bad', '📝': 'note' };
    const recs = s.recommendations.length ? s.recommendations : [{ icon: '🟢', text: 'Nothing to flag.' }];
    rows.push(ekSection('Recommendations', ekNotes(recs.map(r => ({ tone: tone[r.icon] || 'info', text: r.text })))));
    T.push('', 'Recommendations:', ...recs.map(r => '  • ' + r.text));
  }
  if (sec.cashback) {
    if ((s.publications || []).length) {   // v1.1.106
      rows.push(ekSection('New promotions published', ekNotes(s.publications)));
      T.push('', 'New promotions published:', ...s.publications.map(x => '  • ' + x.text));
    }
    // v1.1.104: on Mondays, the week's promotions (with their days) in place of today's
    if ((s.weekPromotions || []).length) {
      // v1.1.135: grouped by card and rate, a line per merchant (was a box per promotion)
      const groups = groupPromotions(s.weekPromotions.slice(0, PROMO_SUMMARY_MAX * 2));
      s.promotionsToday = [];
      rows.push(ekSection('Promotions this week', ekPromotionGroups(groups)));
      T.push('', 'Promotions this week:', ...promotionGroupsText(groups));
    }
    if ((s.promotionsToday || []).length) {   // v1.1.101; v1.1.103: one group per card; v1.1.135: grouped by rate too
      const has = g => g.promos && g.promos.length;
      const groups = groupPromotions([].concat.apply([], s.promotionsToday.filter(has).map(g => g.promos.map(p => ({ card: g.card, promo: p })))));
      const plain = s.promotionsToday.filter(g => !has(g));   // a group given as text only: as before
      rows.push(ekSection('Promotions today', ekPromotionGroups(groups) + plain.map(g => '<div style="font-size:13px;font-weight:700;color:' + EK.navy +
        ';margin:4px 0 6px">💳 ' + summaryEscape(g.card) + '</div>' + ekNotes(g.items.map(t => ({ tone: 'good', text: t })))).join('')));
      T.push('', 'Promotions today:', ...promotionGroupsText(groups));
      plain.forEach(g => T.push('  ' + g.card + ':', ...g.items.map(t => '    • ' + t)));
    }
    if ((s.progress || []).length) {   // v1.1.104: this month's minimums and caps (v1.1.128: calendar month, not cycle)
      rows.push(ekSection('Card rewards this month', ekNotes(s.progress)));
      T.push('', 'Card rewards this month:', ...s.progress.map(x => '  • ' + x.text));
    }
    if (s.tips.length) {   // v1.1.104: no tips, no section
      rows.push(ekSection('Card & cashback tips', ekNotes(s.tips.map(t => ({ tone: 'info', text: t.text })))));
      T.push('', 'Card tips:', ...s.tips.map(t => '  • ' + t.text));
    }
  }

  // ---- investments (v1.1.32)
  if (sec.investments && s.investments) {
    const iv = s.investments;
    // v1.1.74: the snapshot of a day holds the end of the day before, so on the 22nd the change is the end of the 20th
    // against the end of the 21st — named "20 → 21 Oct", not "Since Wed 21 Oct" (read as "from the 21st to today")
    const since = iv.prevDay ? summaryDayChangeLabel(iv.prevDay) : null;
    let inner = ekKpis([
      { label: 'Portfolio', value: summaryUsd(iv.total), sub: iv.totalDop ? summaryMoney(iv.totalDop) : '' },
      { label: since || 'Change', value: iv.change === null ? '—' : summarySignedUsd(iv.change),
        sub: iv.change === null ? (iv.missingDay ? 'no update on ' + summaryShortDate(keyToDate(iv.missingDay)) : 'first day recorded') :
          summarySignedPctFine(iv.changePct || 0) + (iv.deposits ? ' · deposits left out' : '') +
          (iv.added && iv.added.length ? ' · new account(s) not counted' : ''),
        tone: iv.change > 0 ? 'good' : iv.change < 0 ? 'bad' : null },
      { label: 'Since tracking began', value: iv.returns && iv.returns.periodReturn !== null ? summarySignedPctFine(iv.returns.periodReturn) : '—',
        sub: iv.returns ? summarySignedUsd(iv.returns.gain) : '' }
    ]);
    if (iv.movers.length) {
      inner += '<div style="height:10px;font-size:0">&nbsp;</div>' + ekList(iv.movers.map(m => ({
        title: m.ticker, meta: m.account + (m.session ? ' · last session' : ' · ' + since),   // v1.1.56; a price move needs the day before (v1.1.74)
        right: summarySignedPctFine(m.change), rightTone: m.change >= 0 ? 'good' : 'bad' })));
    }
    if (iv.stale) {   // v1.1.56
      inner += '<div style="font-size:12px;color:' + EK.muted + ';margin-top:8px">' + iv.stale +
        ' position(s) had no live price at the update — valued at their last known price.</div>';
    }
    // v1.1.75: no market session that day (a weekend, a holiday): the stocks are said not to move
    const stocksNote = iv.stocksClosed ? 'stocks unchanged (no market session).' : 'stocks at their last close.';
    if (iv.cryptoAt && (iv.cryptoAt.repriced || iv.cryptoAt.missing)) {   // v1.1.73
      const end = keyToDate(iv.day);
      const dayBefore = summaryShortDate(new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1, 12));
      inner += '<div style="font-size:12px;color:' + EK.muted + ';margin-top:8px">' +
        (iv.cryptoAt.repriced ? 'Crypto at its 12:00 AM price (end of ' + dayBefore + '), ' + stocksNote : '') +
        (iv.cryptoAt.missing ? (iv.cryptoAt.repriced ? ' ' : '') + iv.cryptoAt.missing +
          ' crypto position(s) without a 12:00 AM price — valued at the update\'s price.' : '') +
        (iv.stocksClosed && !iv.cryptoAt.repriced ? ' Stocks unchanged (no market session).' : '') + '</div>';
    } else if (iv.stocksClosed) {
      inner += '<div style="font-size:12px;color:' + EK.muted + ';margin-top:8px">Stocks unchanged (no market session).</div>';
    }
    // v1.1.81: a change like 1/n with no Split row in the ledger — left out of the change and the moves, and said
    const splitLines = (iv.possibleSplits || []).map(p => p.ticker + ' (' + p.account + '): ' + summarySignedPctFine(p.change) +
      ' looks like a ' + splitRatioLabel(p.ratio) + ' split, not a market move — left out of the change. Add a Split row to the ' +
      'Investment Ledger (Quantity ' + +p.ratio.toFixed(6) + ', dated the split day).');
    if (splitLines.length) {
      inner += '<div style="font-size:12px;color:' + ekTone('warn').fg + ';background:' + ekTone('warn').bg +
        ';border-radius:8px;padding:9px 12px;margin-top:8px">' + splitLines.map(summaryEscape).join('<br>') + '</div>';
    }
    rows.push(ekSection('Investments', inner));
    T.push('', 'Investments: ' + summaryUsd(iv.total) + (iv.change !== null ? ' (' + summarySignedUsd(iv.change) + ', ' + since + ')' : ''));
    splitLines.forEach(l => T.push('  ⚠️ ' + l));
  }

  // ---- v1.1.89: IBKR's token (always, whatever sections are on: once it expires, investments stop updating)
  if (s.ibkrToken) {
    const tone = ekTone(s.ibkrToken.tone === 'error' ? 'bad' : 'warn');
    rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + tone.fg + ';background:' + tone.bg +
      ';border-radius:8px;padding:9px 12px">' + summaryEscape(s.ibkrToken.text) + '</div></td></tr>');
    T.push('', s.ibkrToken.text);
  }

  // ---- v1.1.90: the previous summary wasn't sent (always, whatever sections are on)
  if (s.notSent) {
    rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + ekTone('warn').fg + ';background:' +
      ekTone('warn').bg + ';border-radius:8px;padding:9px 12px">' + summaryEscape(s.notSent.text) + '</div></td></tr>');
    T.push('', s.notSent.text);
  }

  // ---- data health (always)
  const health = summaryDataHealth(s.lastRun, s.now || new Date());
  rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + ekTone(health.tone).fg + ';background:' +
    ekTone(health.tone).bg + ';border-radius:8px;padding:9px 12px">' + summaryEscape(health.text) + '</div></td></tr>');
  T.push('', health.text);

  const name = opts.sheetName || 'the spreadsheet';
  const buttons = ekButtons([
    { text: 'Open ' + name + ' →', url: links.dashboard, primary: true },
    { text: 'Transactions', url: links.transactions },
    { text: 'Custom Rules', url: sec.transfers && s.mtdOpenCount ? links.rules : null }
  ]);
  if (links.dashboard) T.push('', 'Open ' + name + ': ' + links.dashboard);

  const preheader = summaryMoney(s.spent) + ' yesterday' + (s.mtdPct !== null
    ? ' · ' + summaryPct(s.mtdPct) + ' of net income used with ' + summaryPct(s.elapsedPct) + ' of the month gone' : '');
  const html = ekShell({
    eyebrow: 'Daily summary', title: summaryLongDate(d), subtitle: 'Amounts in DOP-equivalent',
    preheader: preheader, body: rows.join(''), buttons: buttons,
    footer: 'Financial Tracker · amounts converted at the Dashboard\'s exchange rates. ' +
      'Change what this email includes, or turn it off, in 📊 Tracker › Setup Wizard.'
  });
  return { subject: stripAstral(subject), html: toAsciiHtml(html), text: stripAstral(T.join('\n')), preheader: preheader };
}

/** Exchange rates as set on the Dashboard (defaults before the Dashboard exists). */
function readDashboardRates(ss) {
  const get = (name, key) => {
    const r = ss.getRangeByName(name);
    const v = r ? Number(r.getValue()) : 0;
    return v > 0 ? v : DASH_DEFAULT_RATES[key];
  };
  return { USD: get('RATE_USD', 'usd'), EUR: get('RATE_EUR', 'eur'), COP: get('RATE_COP', 'cop') };
}

/**
 * The user's cards: [{bank, rate, name}]. v1.1.27: from the Setup Wizard
 * (Configuration "cards" + the card catalogue); before the wizard has cards, from
 * an older Dashboard's card table.
 */
function readDashboardCards(ss) {
  const config = getConfig();
  if (config && Array.isArray(config.cards)) {
    return resolveCards(config.cards).map(c => ({ bank: c.bank, rate: c.cashback, name: c.name, product: c.product,   // v1.1.104
      closeDay: c.closeDay, dueDay: c.dueDay }));
  }
  const r = ss.getRangeByName('DASH_CARDS');
  if (!r) return [];
  return r.getValues()
    .map(row => ({ bank: String(row[0] || '').trim().toUpperCase(), rate: Number(row[1]) || 0 }))
    .filter(c => c.bank);
}

/** v1.1.26: deep links to the sheets the emails point at (missing sheets are left out). */
function summaryLinks(ss) {
  const url = ss.getUrl();
  const gid = name => { const sh = ss.getSheetByName(name); return sh ? url + '#gid=' + sh.getSheetId() : null; };
  return { dashboard: gid('Dashboard') || url, transactions: gid(TRANSACTIONS_SHEET), transfers: gid('Bank Transfers'),
           rules: gid(CUSTOM_RULES_SHEET) };
}

/** v1.1.26: outcome of the last monitor run, saved by runGmailMonitorCore(). */
const LAST_RUN_PROPERTY = 'FT_LAST_RUN';
function recordLastRun(info) {
  try {
    PropertiesService.getScriptProperties().setProperty(LAST_RUN_PROPERTY, JSON.stringify(info));
  } catch (error) {
    Logger.log('Could not record the run status: ' + error);
  }
}
function readLastRun() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(LAST_RUN_PROPERTY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

/**
 * v1.1.90: the progress of the daily summary. Reported: the 7:47 AM summary of Nov 20 was stopped at Apps Script's
 * 6-minute limit (no email; sent by hand the same morning it took 24 s), and its log held nothing but the error — the
 * summary logged nothing before sending. Now each step is recorded before it starts (a cut-off runs no catch) and timed
 * in the log ("⏱ summary › investments: crypto prices: 3 s"); the next summary and 📘 Start here say when one wasn't sent.
 */
const SUMMARY_RUN_PROPERTY = 'FT_SUMMARY_RUN';
function recordSummaryRun(info) {
  try {
    PropertiesService.getScriptProperties().setProperty(SUMMARY_RUN_PROPERTY, JSON.stringify(info));
  } catch (error) {
    Logger.log('Could not record the summary status: ' + error);
  }
}
function readSummaryRun() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(SUMMARY_RUN_PROPERTY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}
/** {tone, title, text} when the last summary wasn't sent (it failed, or was cut off at the limit); otherwise null. Pure. */
function summaryNotSentNotice(prev, now) {
  if (!prev || !prev.started || prev.sent) return null;
  const at = new Date(prev.started);
  if (isNaN(at.getTime())) return null;
  const minutes = (now - at) / 60000;
  if (!prev.error && minutes < SUMMARY_RUN_LIMIT_MINUTES) return null;   // still being sent
  const when = summaryShortDate(at) + ' at ' + summaryTime(at);
  const why = prev.error ? 'it failed' + (prev.step ? ' during "' + prev.step + '"' : '') + ': ' + prev.error
    : 'Apps Script stopped it at its 6-minute limit' + (prev.step ? ' during "' + prev.step + '"' : '');
  return { tone: 'warn', title: 'The daily summary of ' + when + ' was not sent',
    text: 'The daily summary of ' + when + ' was not sent: ' + why + '. If it happens again, send the Executions log ' +
      '(Extensions › Apps Script › Executions): its "⏱ summary" lines say which step took the time.' };
}

/**
 * v1.1.149: when the last summary that WAS sent started — what was saved after it is news. Its start, not its end: a row
 * saved while it was being built was not in it. A failed or cut-off summary carries the one before it (lastSent).
 * v1.1.151: only a summary that could say it counts (`cashback` in its record, v1.1.151 on): after one from an older
 * version, or with none, the last week — the cashback read before that older summary was never announced. Pure.
 */
const CASHBACK_FIRST_DAYS = 7;
function lastSummarySentAt(prev, now) {
  const at = prev && prev.cashback && (prev.sent ? prev.started : prev.lastSent);
  return at && !isNaN(new Date(at).getTime()) ? at : new Date(now.getTime() - CASHBACK_FIRST_DAYS * 86400000).toISOString();
}

/** Builds and sends the email. Returns { to, subject }. */
function deliverDailySummary(now) {
  const previous = readSummaryRun();   // v1.1.90: read before this one replaces it
  const run = { started: new Date().toISOString(), step: '', cashback: true, lastSent: lastSummarySentAt(previous, new Date()) };   // v1.1.149: lastSent
  const lap = lapTimer('summary');
  const step = name => { run.step = name; recordSummaryRun(run); };
  try {
    step('settings');
    refreshAutoDeductions();
    const config = getConfig();
    if (!config) throw new Error('Setup not completed.');
    lap('settings');
    step('transactions');
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(TRANSACTIONS_SHEET);
    const values = sheet ? sheet.getDataRange().getValues() : [[]];
    const rates = readDashboardRates(ss);
    lap('transactions');
    step('investments');
    let investments = null;   // v1.1.32
    try {
      investments = investmentsReportData('daily', { rates: rates, step: name => { lap(run.step); step(name); } });
    } catch (error) { Logger.log('Investments brief: ' + error); }
    lap(run.step);
    step('build');
    const summary = computeDailySummary(values, {
      today: now || new Date(), rates: rates, netIncomeDop: computeNetIncomeDop(config, rates), cards: readDashboardCards(ss),
      lastRun: readLastRun(), now: now || new Date(), investments: investments,
      promotions: (() => { try { return allPromotions(ss); } catch (error) { Logger.log('Promotions: ' + error); return []; } })(),   // v1.1.101-102
      sharedBanks: fetchSharedList().banks, publishedSeen: readPublishedSeen(),   // v1.1.106 (the list is fetched once)
      cardDues: readCardDues(),   // v1.1.104
      cashbackSince: run.lastSent,   // v1.1.149
      ibkrToken: ibkrTokenWarning(now || new Date()),   // v1.1.89
      notSent: summaryNotSentNotice(previous, now || new Date())   // v1.1.90
    });
    try {   // v1.1.167
      const minimums = {};
      savingsAccounts().forEach(a => { minimums[a.account.toLowerCase()] = a.minimum; });
      summary.statements = statementNotices(readStatementLog(), run.lastSent, now || new Date(), { usdRate: rates.USD, minimums: minimums });
    } catch (error) { Logger.log('Statements: ' + error); }
    const mail = buildDailySummaryEmail(summary, {
      sections: config.notifySections, sheetName: ss.getName(), links: summaryLinks(ss)
    });
    lap('build');
    step('send');
    const to = config.notifyEmail || config.email;
    GmailApp.sendEmail(to, mail.subject, mail.text, { htmlBody: mail.html, name: 'Financial Tracker' });
    lap('send');
    recordSummaryRun({ started: run.started, sent: new Date().toISOString(), cashback: true });
    rememberPublished(fetchSharedList().banks);   // v1.1.106: announced once — and the first time, only noted
    if (summary.statements) rememberLateStatements(summary.statements.late);   // v1.1.167
    Logger.log('📬 Daily summary sent to ' + to + ' — ' + mail.subject);
    return { to: to, subject: mail.subject };
  } catch (error) {
    run.error = String(error && error.message || error);
    recordSummaryRun(run);
    throw error;
  }
}

/** Trigger handler (daily, at the hour chosen in the Setup Wizard). */
function sendDailySummary() {
  try {
    const config = getConfig();
    if (!config || !config.notifyEnabled) {
      Logger.log('Daily summary is turned off — nothing sent.');
      return;
    }
    deliverDailySummary();
  } catch (error) {
    Logger.log('❌ Daily summary failed: ' + error);
  }
}

/** Menu "📬 Send Daily Summary Now" — works even when the daily email is turned off. */
function sendDailySummaryNow() {
  const config = requireConfig();
  if (!config) return;
  try {
    const sent = deliverDailySummary();
    safeAlert('📬 Sent to ' + sent.to + '\n' + sent.subject);
  } catch (error) {
    safeAlert('❌ Could not send the summary: ' + error);
  }
}

// ====================================================================================================
// 06_monthlySummary.gs
// ====================================================================================================

/**
 * MONTHLY SUMMARY EMAIL — v1.1.26
 *
 * Sent on the 1st of each month about the PREVIOUS calendar month — the same
 * period as the Dashboard's month columns and as a monthly salary. By the
 * time it runs (the hour chosen in the Setup Wizard), the 6 AM update of the
 * 1st has already swept the whole previous month (see computeDailyWindow()),
 * so the month's last day is included.
 *
 * Same rules as the Dashboard and the daily email: spending = Transaction and
 * Transfer rows with a category other than "Exclude" (or Investments & savings, v1.1.70), in DOP-equivalent at
 * the Dashboard's rates. Uses the email kit in 05_dailySummary.gs.
 *
 * Menu "🗓️ Send Monthly Summary Now" sends the last complete month on demand.
 */
const SUMMARY_SUBSCRIPTIONS_CATEGORY = 'Subscriptions';   // v1.1.70 (was 'Streaming & Subscriptions')
const MONTHLY_TOP_DAYS = 3;          // v1.1.141: the highest days named under the calendar
const MONTHLY_HEAT_PERCENTILE = 0.9; // v1.1.141: the calendar's darkest shade starts here, not at the single highest day
const MONTHLY_WAS_RATIO = 2;         // v1.1.141: a category at 2× (or ½) last month's says "was RD$…", not "+900%"


/** Everything the monthly email needs. Pure — see tests/. opts as computeDailySummary() plus optional `month` (a Date in it). */
function computeMonthlySummary(values, opts) {
  const rates = opts.rates;
  const ref = opts.today;
  const month = opts.month
    ? new Date(opts.month.getFullYear(), opts.month.getMonth(), 1, 12)
    : new Date(ref.getFullYear(), ref.getMonth() - 1, 1, 12);
  const monthKeyOf = d => normalizeDateForCompare(d).slice(0, 7);
  const monthKey = monthKeyOf(month);
  const prevMonth = new Date(month.getFullYear(), month.getMonth() - 1, 1, 12);
  const prevKey = monthKeyOf(prevMonth);
  const usualKeys = [1, 2, 3].map(k => monthKeyOf(new Date(month.getFullYear(), month.getMonth() - k, 1, 12)));
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const toDop = (amount, cur) => (Number(amount) || 0) * ({ USD: rates.USD, EUR: rates.EUR, COP: rates.COP }[cur] || 1);

  const m = {
    month: month, monthKey: monthKey, prevMonth: prevMonth, daysInMonth: daysInMonth,
    netIncomeDop: Number(opts.netIncomeDop) || 0,
    spent: 0, byCategory: {}, byDay: new Array(daysInMonth + 1).fill(0), byDayToDay: new Array(daysInMonth + 1).fill(0),
    byBank: {}, merchants: {}, subs: {},
    prevSubs: {}, prevByCategory: {}, usualCatSums: {}, monthTotals: {}, dayToDayTotals: {}, dayMerchants: {},
    fixed: 0, variable: 0, transfersOut: 0, transfersCount: 0, openCount: 0, openTotal: 0,
    placeholders: 0, unmatchedReversals: 0, purchases: 0, biggest: null,
    missed: { total: 0 }
  };

  const monthRows = [], recentRows = [];   // v1.1.104: for the cashback left on the table and the recurring charges
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[TX_COL.DATE]) continue;
    const key = normalizeDateForCompare(r[TX_COL.DATE]);
    const mk = key.slice(0, 7);
    const type = r[TX_COL.TYPE] || 'Transaction';
    const saved = canonicalCategory(r[TX_COL.CATEGORY]);   // v1.1.144: case and spaces as the Dashboard's SUMIFS
    const open = type === 'Transfer' && saved === '', cat = open ? OPEN_TRANSFERS_LABEL : saved;   // v1.1.175: counted, as in the Dashboard
    const amt = toDop(r[TX_COL.AMOUNT], r[TX_COL.CURRENCY]);
    const merchant = String(r[TX_COL.MERCHANT] || '');
    const bank = String(r[TX_COL.BANK] || '');
    const spend = (type === 'Transaction' || type === 'Transfer' || type === 'Incoming') && isSpendingCategory(cat);   // v1.1.51; v1.1.70: nor Investments & savings
    if (spend) m.monthTotals[mk] = (m.monthTotals[mk] || 0) + amt;
    if (spend && !isBillCategory(cat)) m.dayToDayTotals[mk] = (m.dayToDayTotals[mk] || 0) + amt;   // v1.1.141

    if (mk === monthKey) {
      if (spend) {
        m.spent += amt;
        m.byCategory[cat] = (m.byCategory[cat] || 0) + amt;
        m.byDay[Number(key.slice(8, 10))] += amt;
        if (!isBillCategory(cat)) {   // calendar colours: no rent/bill spikes
          const d = Number(key.slice(8, 10));
          m.byDayToDay[d] += amt;
          const dm = m.dayMerchants[d] || (m.dayMerchants[d] = {});   // v1.1.141: what made a day high
          dm[merchant] = (dm[merchant] || 0) + amt;
        }
        m.byBank[bank] = (m.byBank[bank] || 0) + amt;
        const g = m.merchants[merchant] || (m.merchants[merchant] = { merchant: merchant, total: 0, count: 0 });
        g.total += amt; g.count++;
        if (isFixedCategory(cat)) m.fixed += amt; else if (!open) m.variable += amt;   // v1.1.70: one list of fixed categories
        if (amt > 0 && type === 'Transaction') {
          m.purchases++;
          if (!m.biggest || amt > m.biggest.amount) m.biggest = { merchant: merchant, amount: amt, bank: bank, date: key };
        }
        if (cat === SUMMARY_SUBSCRIPTIONS_CATEGORY) {
          const sg = m.subs[merchant] || (m.subs[merchant] = { merchant: merchant, total: 0, count: 0 });
          sg.total += amt; sg.count++;
        }
        if (!open) monthRows.push({ day: key, bank: bank, merchant: merchant, category: cat, amount: amt, type: type });   // v1.1.104
      }
      if (type === 'Transfer' && !isReservedCategory(cat)) { m.transfersOut += amt; m.transfersCount++; }
      if (open) { m.openCount++; m.openTotal += amt; }
      if (merchant === GARBLED_PLACEHOLDER) m.placeholders++;
      if (merchant === REVERSAL_UNMATCHED) m.unmatchedReversals++;
    }
    if (spend && mk === prevKey) {
      m.prevByCategory[cat] = (m.prevByCategory[cat] || 0) + amt;
      if (cat === SUMMARY_SUBSCRIPTIONS_CATEGORY) m.prevSubs[merchant] = true;
    }
    if (spend && usualKeys.indexOf(mk) !== -1) m.usualCatSums[cat] = (m.usualCatSums[cat] || 0) + amt;
    if (spend && !open && (mk === monthKey || usualKeys.indexOf(mk) !== -1)) recentRows.push({ day: key, bank: bank, merchant: merchant, category: cat, amount: amt, type: type });
  }

  // comparisons
  m.prevTotal = m.monthTotals[prevKey] || 0;
  const usualWithData = usualKeys.filter(k => (m.monthTotals[k] || 0) > 0);
  m.usualTotal = usualWithData.length ? usualWithData.reduce((a, k) => a + m.monthTotals[k], 0) / usualWithData.length : 0;
  m.usualMonths = usualWithData.length;
  m.vsPrev = m.prevTotal > 0 ? m.spent / m.prevTotal - 1 : null;
  m.vsUsual = m.usualTotal > 0 ? m.spent / m.usualTotal - 1 : null;
  m.leftOver = m.netIncomeDop > 0 ? m.netIncomeDop - m.spent : null;
  m.savingsRate = m.netIncomeDop > 0 ? m.leftOver / m.netIncomeDop : null;
  m.incomeUsed = m.netIncomeDop > 0 ? m.spent / m.netIncomeDop : null;
  // v1.1.141: day-to-day spending (no fixed categories) per day, against the usual months' (each over its own days)
  m.perDay = m.byDayToDay.reduce((a, v) => a + v, 0) / daysInMonth;
  const usualDays = usualWithData.reduce((a, k) => a + new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 0).getDate(), 0);
  m.usualPerDay = usualDays ? usualWithData.reduce((a, k) => a + (m.dayToDayTotals[k] || 0), 0) / usualDays : null;
  // v1.1.141: the highest days, each with what weighed most that day (an email has no hover to tell)
  m.topDays = m.byDayToDay.map((v, d) => ({ day: d, amount: v })).filter(x => x.day > 0 && x.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.day - b.day).slice(0, MONTHLY_TOP_DAYS).map(x => {
      const dm = m.dayMerchants[x.day] || {};
      const top = Object.keys(dm).sort((a, b) => dm[b] - dm[a])[0] || '';
      return { day: x.day, amount: x.amount, merchant: top, merchantAmount: dm[top] || 0 };
    });

  m.categories = Object.keys(m.byCategory).map(c => ({
    cat: c, amount: m.byCategory[c], share: m.spent > 0 ? m.byCategory[c] / m.spent : 0,
    prev: m.prevByCategory[c] || 0, usual: m.usualMonths ? (m.usualCatSums[c] || 0) / m.usualMonths : 0,
    fixed: isFixedCategory(c)
  })).sort((a, b) => b.amount - a.amount);
  m.topMerchants = Object.keys(m.merchants).map(k => m.merchants[k]).sort((a, b) => b.total - a.total).slice(0, 8);
  m.subscriptions = Object.keys(m.subs).map(k => Object.assign({ recurring: !!m.prevSubs[k] }, m.subs[k]))
    .sort((a, b) => b.total - a.total);
  m.subscriptionsTotal = m.subscriptions.reduce((a, x) => a + x.total, 0);
  m.banks = Object.keys(m.byBank).map(b => ({ bank: b, amount: m.byBank[b] })).sort((a, b) => b.amount - a.amount);
  // v1.1.104: each purchase against the best of your cards that day — its program's rules and the day's promotions
  const missed = missedCashback(monthRows, opts.cards || [], opts.promotions || []);
  m.missed = { total: missed.total };
  m.cashbackEarned = missed.earned;   // v1.1.141
  m.hasCards = (opts.cards || []).length > 0;
  m.missedList = missed.list;
  m.recurring = recurringCharges(recentRows, monthKey);
  // v1.1.106: the promotions of your cards in the month that starts (the email goes out on its 1st), to plan with
  const nextStart = rewardsDayKey(new Date(month.getFullYear(), month.getMonth() + 1, 1, 12));
  m.monthPromotions = periodPromotions(opts.promotions || [], nextStart, promoMonthEnd(nextStart), opts.cards || []);
  m.nextMonth = new Date(month.getFullYear(), month.getMonth() + 1, 1, 12);

  // year to date (same year, up to this month)
  const year = String(month.getFullYear());
  const ytdKeys = Object.keys(m.monthTotals).filter(k => k.slice(0, 4) === year && k <= monthKey && m.monthTotals[k] > 0);
  m.ytdTotal = ytdKeys.reduce((a, k) => a + m.monthTotals[k], 0);
  m.ytdMonths = ytdKeys.length;
  m.ytdAverage = m.ytdMonths ? m.ytdTotal / m.ytdMonths : 0;
  m.ytdSavingsRate = m.netIncomeDop > 0 && m.ytdMonths ? 1 - m.ytdTotal / (m.netIncomeDop * m.ytdMonths) : null;

  m.recommendations = monthlyRecommendations(m);
  m.investments = opts.investments || null;   // v1.1.32
  m.lastRun = opts.lastRun || null;
  m.now = opts.now || ref;
  return m;
}

/** Fixed rules → [{tone, text}]. */
function monthlyRecommendations(m) {
  const out = [];
  const name = SUMMARY_MONTHS_FULL[m.month.getMonth()];
  const prevName = SUMMARY_MONTHS_FULL[m.prevMonth.getMonth()];
  if (m.savingsRate !== null) {
    if (m.savingsRate < 0) out.push({ tone: 'bad', text: 'You spent ' + summaryMoney(-m.leftOver) + ' more than your net income in ' + name + '.' });
    else if (m.savingsRate < 0.1) out.push({ tone: 'warn', text: 'Only ' + summaryPct(m.savingsRate) + ' of your net income was left over (' + summaryMoney(m.leftOver) + ').' });
    else out.push({ tone: 'good', text: 'You kept ' + summaryPct(m.savingsRate) + ' of your net income — ' + summaryMoney(m.leftOver) + '.' });
  }
  if (m.vsPrev !== null && m.vsPrev > 0.15) {
    const driver = m.categories.map(c => ({ cat: c.cat, diff: c.amount - c.prev })).sort((a, b) => b.diff - a.diff)[0];
    out.push({ tone: 'warn', text: 'Spending was up ' + summaryPct(m.vsPrev) + ' vs. ' + prevName +
      (driver && driver.diff > 0 ? ', mostly ' + driver.cat + ' (+' + summaryMoney(driver.diff) + ')' : '') + '.' });
  } else if (m.vsPrev !== null && m.vsPrev < -0.1) {
    out.push({ tone: 'good', text: 'Spending was down ' + summaryPct(m.vsPrev) + ' vs. ' + prevName + '.' });
  }
  m.categories.filter(c => !c.fixed && c.usual > 0 && c.amount > c.usual * 1.15 && c.amount - c.usual > 1000)
    .sort((a, b) => (b.amount - b.usual) - (a.amount - a.usual)).slice(0, 2)
    // v1.1.143: at 2× the usual or more, the usual amount says it ("9000% above" said little)
    .forEach(c => out.push({ tone: 'warn', text: c.cat + ': ' + summaryMoney(c.amount) + (c.amount >= c.usual * MONTHLY_WAS_RATIO
      ? ', usually ' + summaryMoney(c.usual) + ' a month.' : ', ' + summaryPct(c.amount / c.usual - 1) + ' above your usual month (' + summaryMoney(c.usual) + ').') }));
  if (m.subscriptions.length) {
    out.push({ tone: 'info', text: summaryCount(m.subscriptions.length, 'subscription') + (m.subscriptions.length === 1 ? ' costs ' : ' cost ') + summaryMoney(m.subscriptionsTotal) +
      ' this month — about ' + summaryMoney(m.subscriptionsTotal * 12) + ' a year. Worth a quick check that you still use them all.' });
  }
  if (m.missed.total >= 50) {
    const top = m.missedList[0];
    out.push({ tone: 'info', text: 'About ' + summaryMoney(m.missed.total) + ' more cashback with the best of your cards in each purchase — ' +
      'the biggest: ' + top.label + ' (' + summaryMoney(top.spent) + ' on ' + top.paidWith + '), ' + summaryMoney(top.cashback) + ' more with your ' + top.best + '.' });
  }
  // v1.1.104: a repeating charge that is new or changed price
  const changed = (m.recurring || []).filter(x => x.change || x.isNew);
  if (changed.length) {
    out.push({ tone: 'warn', text: changed.slice(0, 3).map(x => x.merchant + (x.isNew ? ': new, ' + summaryMoney(x.amount) + ' a month' :
      ': ' + summaryMoney(x.previous) + ' → ' + summaryMoney(x.amount))).join('; ') + '. Check that each is still worth it.' });
  }
  if (m.openCount) {
    out.push({ tone: 'note', text: summaryCount(m.openCount, 'transfer') + (m.openCount === 1 ? ' has' : ' have') + ' no category (' + summaryMoney(m.openTotal) +
      ') — counted in the total; add a Custom Rule to say what ' + (m.openCount === 1 ? 'it is' : 'they are') + ', or "Exclude" for your own accounts.' });
  }
  if (m.placeholders || m.unmatchedReversals) {
    out.push({ tone: 'note', text: 'Data to check: ' + [m.placeholders ? summaryCount(m.placeholders, 'row') + ' with an unreadable merchant' : '',
      m.unmatchedReversals ? summaryCount(m.unmatchedReversals, 'reversal') + ' without their original purchase' : ''].filter(Boolean).join(' and ') + '.' });
  }
  return out;
}

/**
 * Month calendar (Mon–Sun rows) coloured by the day's spending. v1.1.141 (requested, screenshot: one big day left every
 * other day in the lightest shade): the darkest shade starts at the 90th percentile of the days with spending, so one
 * day can't flatten the rest. Pure.
 */
function calendarHeatTop(byDay) {
  const v = byDay.slice(1).filter(x => x > 0).sort((a, b) => a - b);
  if (!v.length) return 1;
  return v[Math.min(v.length - 1, Math.floor((v.length - 1) * MONTHLY_HEAT_PERCENTILE))] || 1;
}
function ekCalendar(month, byDay) {
  const days = byDay.length - 1;
  const max = calendarHeatTop(byDay);
  const level = v => v <= 0 ? 0 : Math.min(5, 1 + Math.floor(Math.min(1, v / max) * 4.999));
  const first = (new Date(month.getFullYear(), month.getMonth(), 1, 12).getDay() + 6) % 7;   // Monday = 0
  let html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:4px">' +
    '<tr>' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d =>
      '<td width="14%" align="center" style="font-size:10px;color:' + EK.faint + '">' + d + '</td>').join('') + '</tr><tr>';
  let col = 0;
  for (let i = 0; i < first; i++, col++) html += '<td></td>';
  for (let d = 1; d <= days; d++, col++) {
    if (col && col % 7 === 0) html += '</tr><tr>';
    const lv = level(byDay[d]);
    html += '<td width="14%" align="center" style="height:34px;border-radius:6px;background:' + EK.heat[lv] + ';font-size:11px;color:' +
      (lv >= 4 ? '#FFFFFF' : EK.muted) + '">' + d + '</td>';
  }
  while (col % 7) { html += '<td></td>'; col++; }
  html += '</tr></table><div style="font-size:11px;color:' + EK.faint + ';padding:4px 4px 0">Less ' +
    EK.heat.map(c => '<span style="display:inline-block;width:12px;height:10px;border-radius:3px;background:' + c +
      ';vertical-align:middle"></span>').join('&nbsp;') + ' More</div>';
  return html;
}

/** Subject, HTML and plain-text bodies of the monthly email. Pure — see tests/. */
function buildMonthlySummaryEmail(m, opts) {
  opts = opts || {};
  const links = opts.links || { dashboard: opts.sheetUrl };
  const name = SUMMARY_MONTHS_FULL[m.month.getMonth()] + ' ' + m.month.getFullYear();
  const prevName = SUMMARY_MONTHS_FULL[m.prevMonth.getMonth()];
  const subject = name + ': ' + summaryMoney(m.spent) + ' spent' +
    (m.savingsRate !== null ? ' · ' + summaryPct(m.savingsRate) + (m.savingsRate < 0 ? ' over income' : ' left over')
      : (m.vsPrev !== null ? ' (' + summarySignedPct(m.vsPrev) + ' vs. ' + prevName + ')' : ''));
  const rows = [], T = [];

  // hero
  const chips = [];
  if (m.vsPrev !== null) chips.push(ekChip(summarySignedPct(m.vsPrev) + ' vs. ' + prevName, m.vsPrev > 0.15 ? 'warn' : m.vsPrev < -0.05 ? 'good' : 'info'));
  // v1.1.141: the share of net income is in the tiles and the bar below (it was said three times)
  rows.push('<tr><td style="padding:24px 28px 0"><div style="font-size:13px;color:' + EK.muted + '">Spent in ' +
    SUMMARY_MONTHS_FULL[m.month.getMonth()] + ' · ' + summaryCount(m.purchases, 'purchase') + '</div>' +
    '<div style="font-size:40px;font-weight:800;color:' + EK.navy + ';line-height:1.15;margin:4px 0 10px">' + summaryMoney(m.spent) +
    '</div>' + chips.join('&nbsp; ') + '</td></tr>');
  T.push(name + ': ' + summaryMoney(m.spent) + ' spent · ' + summaryCount(m.purchases, 'purchase'));

  // KPIs + income used
  const tiles = [
    { label: 'Left over', value: m.leftOver !== null ? summaryMoneyShort(m.leftOver) : '—',
      sub: m.savingsRate !== null ? summaryPct(m.savingsRate) + ' of net income' : 'set income in the wizard',
      tone: m.savingsRate === null ? null : m.savingsRate < 0 ? 'bad' : m.savingsRate < 0.1 ? 'warn' : 'good' },
    // v1.1.141: the cashback the cards used earned (was "vs. <month>", already in the chip above)
    { label: 'Cashback', value: m.hasCards ? summaryMoneyShort(m.cashbackEarned) : '—',
      sub: !m.hasCards ? 'set your cards in the wizard' : m.missed.total >= 50 ? '≈ ' + summaryMoneyShort(m.missed.total) + ' missed' : 'best card each time',
      tone: m.hasCards && m.cashbackEarned > 0 ? 'good' : null },   // v1.1.142: what was earned is good news; the missed part is the line under it
    { label: 'Usual month', value: m.usualTotal ? summaryMoneyShort(m.usualTotal) : '—',
      sub: m.usualMonths ? 'avg. of ' + summaryCount(m.usualMonths, 'month') : 'no history yet' }
  ];
  let inner = ekKpis(tiles);
  if (m.incomeUsed !== null) {
    inner += '<div style="height:14px;font-size:0">&nbsp;</div>' + ekBar('Net income used', m.incomeUsed,
      m.incomeUsed > 1 ? ekTone('bad').fg : m.incomeUsed > 0.9 ? ekTone('warn').fg : ekTone('good').fg, summaryPct(m.incomeUsed),
      summaryEscape(summaryMoney(m.spent) + ' of ' + summaryMoney(m.netIncomeDop)));
  }
  const fixedShare = m.fixed + m.variable > 0 ? m.fixed / (m.fixed + m.variable) : 0;   // v1.1.175: transfers without a category are neither
  inner += '<div style="font-size:13px;color:' + EK.text + ';margin:4px 0 6px">Fixed vs. variable</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:999px;overflow:hidden"><tr>' +
    (m.fixed > 0 ? '<td width="' + Math.max(1, Math.round(fixedShare * 100)) + '%" style="background:' + EK.navy + ';height:10px;font-size:0">&nbsp;</td>' : '') +
    (m.variable > 0 ? '<td style="background:#7FA6E8;height:10px;font-size:0">&nbsp;</td>' : '') + '</tr></table>' +
    '<div style="font-size:12px;color:' + EK.muted + ';padding-top:5px"><span style="color:' + EK.navy + '">■</span> Fixed ' +
    summaryEscape(summaryMoney(m.fixed)) + ' (' + summaryPct(fixedShare) + ') &nbsp; <span style="color:#7FA6E8">■</span> Variable ' +
    summaryEscape(summaryMoney(m.variable)) + '</div>';
  rows.push(ekSection('The month in numbers', inner));
  if (m.leftOver !== null) T.push('Left over: ' + summaryMoney(m.leftOver) + ' (' + summaryPct(m.savingsRate) + ' of net income)');
  if (m.vsPrev !== null) T.push('vs. ' + prevName + ': ' + summarySignedPct(m.vsPrev));
  if (m.hasCards) T.push('Cashback: ' + summaryMoney(m.cashbackEarned) + (m.missed.total >= 50 ? ' (≈ ' + summaryMoney(m.missed.total) + ' missed)' : ''));

  // v1.1.141: the calendar, then the day-to-day pace against the usual and the highest days (what weighed most in each)
  const monthShort = SUMMARY_MONTHS_FULL[m.month.getMonth()].slice(0, 3);
  const pace = summaryMoney(m.perDay) + ' a day' + (m.usualPerDay ? ' · usual ' + summaryMoney(m.usualPerDay) +
    ' (' + summarySignedPct(m.perDay / m.usualPerDay - 1) + ')' : '');
  const dayLine = x => monthShort + ' ' + x.day + ': ' + summaryMoney(x.amount) +
    (x.merchant ? ' — ' + x.merchant + (x.merchantAmount < x.amount - 0.5 ? ' ' + summaryMoney(x.merchantAmount) : '') : '');
  const paceTone = m.usualPerDay && m.perDay > m.usualPerDay * 1.15 ? ekTone('warn').fg : EK.text;
  rows.push(ekSection('Day by day · day-to-day spending', ekCalendar(m.month, m.byDayToDay) +
    (m.perDay > 0 ? '<div style="font-size:14px;color:' + paceTone + ';padding:10px 4px 0"><b>' + summaryEscape(pace) + '</b></div>' : '') +
    (m.topDays.length ? '<div style="font-size:13px;color:' + EK.muted + ';padding:4px 4px 0;line-height:1.5">Highest days:<br>' +
      m.topDays.map(x => summaryEscape(dayLine(x))).join('<br>') + '</div>' : '')));
  if (m.perDay > 0) T.push('', 'Day-to-day: ' + pace);
  if (m.topDays.length) T.push('Highest days:', ...m.topDays.map(x => '  • ' + dayLine(x)));

  // categories
  const maxCat = Math.max.apply(null, m.categories.map(c => c.amount).concat([1]));
  rows.push(ekSection('Categories', m.categories.map(c => {
    const parts = [summaryPct(c.share) + ' of the month'];
    if (c.prev > 0) {
      const d = c.amount / c.prev - 1;
      const col = d > 0.15 ? ekTone('warn').fg : d < -0.1 ? ekTone('good').fg : EK.muted;
      // v1.1.141: a big change reads better as the amount before ("+900%" said little)
      const big = c.amount >= c.prev * MONTHLY_WAS_RATIO || c.amount * MONTHLY_WAS_RATIO <= c.prev;
      parts.push('<span style="color:' + col + '">' + (big ? 'was ' + summaryEscape(summaryMoney(c.prev)) + ' in ' + summaryEscape(prevName)
        : summarySignedPct(d) + ' vs. ' + summaryEscape(prevName)) + '</span>');
    } else if (!c.fixed) {
      parts.push('new vs. ' + summaryEscape(prevName));
    }
    return ekBar(c.cat, c.amount / maxCat, c.fixed ? EK.navy : EK.accent, summaryMoney(c.amount), parts.join(' · '));
  }).join('')));
  if (m.categories.length) T.push('', 'Categories:');   // v1.1.141: they followed the highest days without a heading
  m.categories.forEach(c => T.push('  • ' + c.cat + ': ' + summaryMoney(c.amount)));

  if (m.topMerchants.length) {
    rows.push(ekSection('Top merchants', ekList(m.topMerchants.map(g => ({
      title: g.merchant, meta: g.count + (g.count === 1 ? ' payment' : ' payments'), right: summaryMoney(g.total) })))));
  }
  if (m.subscriptions.length) {
    rows.push(ekSection('Subscriptions', ekList(m.subscriptions.map(x => ({
      title: x.merchant, meta: x.recurring ? 'also last month' : 'new this month', right: summaryMoney(x.total) }))) +
      '<div style="font-size:12px;color:' + EK.muted + ';padding-top:6px">≈ ' + summaryEscape(summaryMoney(m.subscriptionsTotal * 12)) +
      ' a year at this rate.</div>'));
    T.push('', 'Subscriptions: ' + summaryMoney(m.subscriptionsTotal) + ' (' + m.subscriptions.map(x => x.merchant).join(', ') + ')');
  }

  // v1.1.106: the promotions of your cards in the month that starts; v1.1.140 (requested): grouped by card and rate like
  // the daily summary (groupPromotions) — one box per rate, a line per merchant in bold with its days or dates and terms
  if ((m.monthPromotions || []).length) {
    const groups = groupPromotions(m.monthPromotions.map(w => ({ card: w.card, promo: w.promo, days: w.when, dated: true })));
    const title = 'Promotions in ' + SUMMARY_MONTHS_FULL[m.nextMonth.getMonth()];
    rows.push(ekSection(title, ekPromotionGroups(groups)));
    T.push('', title + ':', ...promotionGroupsText(groups));
  }

  // v1.1.104: charges that repeat every month (any category), new ones and price changes marked
  if ((m.recurring || []).length) {
    const yearly = m.recurring.reduce((a, x) => a + x.amount, 0) * 12;
    rows.push(ekSection('Recurring charges', ekList(m.recurring.slice(0, 10).map(x => ({ title: x.merchant,
      meta: x.isNew ? 'new since last month' : x.change ? 'was ' + summaryMoney(x.previous) : 'every month',
      right: summaryMoney(x.amount), rightTone: x.isNew || x.change > 0 ? 'bad' : null }))) +
      '<div style="font-size:12px;color:' + EK.muted + ';padding-top:6px">≈ ' + summaryEscape(summaryMoney(yearly)) + ' a year.</div>'));
    T.push('', 'Recurring charges: ' + m.recurring.map(x => x.merchant + ' ' + summaryMoney(x.amount) + (x.isNew ? ' (new)' : x.change ? ' (was ' +
      summaryMoney(x.previous) + ')' : '')).join(', '));
  }

  // banks + cashback left on the table
  if (m.banks.length) {
    const maxBank = Math.max.apply(null, m.banks.map(b => b.amount).concat([1]));
    let bankHtml = m.banks.map(b => ekBar(b.bank, b.amount / maxBank, '#7FA6E8', summaryMoney(b.amount))).join('');
    if (m.missedList.length) {
      bankHtml += '<div style="height:6px;font-size:0">&nbsp;</div>' + ekNotes(m.missedList.slice(0, 3).map(e => ({ tone: 'info',
        text: e.label + ' paid with ' + e.paidWith + ' (' + summaryMoney(e.spent) + '): about ' + summaryMoney(e.cashback) +
          ' more with your ' + e.best + '.' })));
    }
    rows.push(ekSection('By bank', bankHtml));
  }

  // transfers + year to date
  rows.push(ekSection('Transfers', '<div style="font-size:14px;color:' + EK.text + '">' + summaryCount(m.transfersCount, 'transfer') + ' out · ' +
    summaryEscape(summaryMoney(m.transfersOut)) + (m.openCount ? ' · <span style="color:' + ekTone('warn').fg + '">' + m.openCount +
      ' without a category (' + summaryEscape(summaryMoney(m.openTotal)) + ')</span>' : '') + '</div>'));
  rows.push(ekSection(m.month.getFullYear() + ' so far', ekKpis([
    { label: 'Spent', value: summaryMoneyShort(m.ytdTotal), sub: summaryCount(m.ytdMonths, 'month') },
    { label: 'Per month', value: summaryMoneyShort(m.ytdAverage), sub: 'average' },
    { label: 'Kept', value: m.ytdSavingsRate !== null ? summaryPct(m.ytdSavingsRate) : '—', sub: 'of net income',
      tone: m.ytdSavingsRate === null ? null : m.ytdSavingsRate < 0 ? 'bad' : m.ytdSavingsRate < 0.1 ? 'warn' : 'good' }
  ])));
  T.push('', m.month.getFullYear() + ' so far: ' + summaryMoney(m.ytdTotal) + ' in ' + summaryCount(m.ytdMonths, 'month'));

  // investments (v1.1.32)
  if (m.investments && m.investments.none) {   // v1.1.49: the history starts after this month
    rows.push(ekSection('Investments', '<div style="font-size:13px;color:' + EK.muted + '">Your investment history starts on ' +
      summaryEscape(m.investments.firstDay) + ' — this section fills in from that month\'s summary, sent on ' +
      summaryEscape(m.investments.firstReport) + '.</div>'));
    T.push('', 'Investments: history starts on ' + m.investments.firstDay + ' — first monthly figures on ' + m.investments.firstReport);
  } else if (m.investments) {
    const iv = m.investments;
    let inner = ekKpis([
      { label: 'Value at month end', value: summaryUsd(iv.endValue), sub: iv.partial ? 'tracking began this month'
        : iv.added && iv.added.length ? 'added this month: ' + iv.added.join(', ') : 'from ' + summaryUsd(iv.startValue) },
      { label: 'Gain in ' + SUMMARY_MONTHS[m.month.getMonth()], value: summarySignedUsd(iv.gain),
        sub: (iv.gainPct !== null ? summarySignedPctFine(iv.gainPct) + ' · ' : '') + 'deposits left out', tone: iv.gain > 0 ? 'good' : iv.gain < 0 ? 'bad' : null },
      { label: 'Deposited', value: summaryUsd(iv.deposits), sub: 'dividends ' + summaryUsd(iv.dividends) + ' · fees ' + summaryUsd(iv.fees) }
    ]);
    if (iv.allocation.length) {
      inner += '<div style="height:12px;font-size:0">&nbsp;</div>' + iv.allocation.map(a =>
        ekBar(a.account, a.share, '#0F766E', summaryUsd(a.value), summaryEscape(summaryPct(a.share) + ' of the portfolio'))).join('');
    }
    if (iv.returns && iv.returns.periodReturn !== null) {
      inner += '<div style="font-size:12px;color:' + EK.muted + '">Since tracking began (' + summaryEscape(summaryKeyDate(iv.returns.start)) + '): ' +
        summaryEscape(summarySignedPctFine(iv.returns.periodReturn) + ' · ' + summarySignedUsd(iv.returns.gain)) +
        (iv.returns.annualized !== null ? ' · ' + summaryEscape(summarySignedPctFine(iv.returns.annualized)) + ' a year' : '') + '</div>';
    }
    rows.push(ekSection('Investments', inner));
    T.push('', 'Investments: ' + summaryUsd(iv.endValue) + ' at month end · gain ' + summarySignedUsd(iv.gain));
  }

  const recs = m.recommendations.length ? m.recommendations : [{ tone: 'good', text: 'Nothing to flag.' }];
  rows.push(ekSection('Recommendations', ekNotes(recs)));
  T.push('', 'Recommendations:', ...recs.map(r => '  • ' + r.text));

  const health = summaryDataHealth(m.lastRun, m.now || new Date());
  rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + ekTone(health.tone).fg + ';background:' +
    ekTone(health.tone).bg + ';border-radius:8px;padding:9px 12px">' + summaryEscape(health.text) + '</div></td></tr>');

  const sheetName = opts.sheetName || 'the spreadsheet';
  const buttons = ekButtons([
    { text: 'Open ' + sheetName + ' →', url: links.dashboard, primary: true },
    { text: 'Transactions', url: links.transactions },
    { text: 'Custom Rules', url: m.openCount ? links.rules : null }
  ]);
  if (links.dashboard) T.push('', 'Open ' + sheetName + ': ' + links.dashboard);
  const preheader = summaryMoney(m.spent) + ' spent' + (m.leftOver !== null ? ' · ' + summaryMoney(m.leftOver) + ' left over' : '') +
    (m.vsPrev !== null ? ' · ' + summarySignedPct(m.vsPrev) + ' vs. ' + prevName : '');
  const html = ekShell({
    eyebrow: 'Monthly summary', title: name,
    subtitle: '1–' + m.daysInMonth + ' ' + SUMMARY_MONTHS[m.month.getMonth()] + ' · amounts in DOP-equivalent',
    preheader: preheader, body: rows.join(''), buttons: buttons,
    footer: 'Financial Tracker · amounts converted at the Dashboard\'s exchange rates. ' +
      'Turn this email off in 📊 Tracker › Setup Wizard.'
  });
  return { subject: stripAstral(subject), html: toAsciiHtml(html), text: stripAstral(T.join('\n')), preheader: preheader };
}

/** Builds and sends the monthly email for the month before `now`. Returns { to, subject }. */
function deliverMonthlySummary(now) {
  refreshAutoDeductions();
  const config = getConfig();
  if (!config) throw new Error('Setup not completed.');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(TRANSACTIONS_SHEET);
  const values = sheet ? sheet.getDataRange().getValues() : [[]];
  const rates = readDashboardRates(ss);
  const ref = now || new Date();
  let investments = null;   // v1.1.32
  try {
    investments = investmentsReportData('monthly', { rates: rates, month: new Date(ref.getFullYear(), ref.getMonth() - 1, 1, 12) });
  } catch (error) { Logger.log('Investments brief: ' + error); }
  const summary = computeMonthlySummary(values, {
    today: ref, rates: rates, netIncomeDop: computeNetIncomeDop(config, rates),
    cards: readDashboardCards(ss), lastRun: readLastRun(), now: ref, investments: investments,
    promotions: (() => { try { return allPromotions(ss); } catch (error) { Logger.log('Promotions: ' + error); return []; } })()   // v1.1.104
  });
  const mail = buildMonthlySummaryEmail(summary, { sheetName: ss.getName(), links: summaryLinks(ss) });
  const to = config.notifyEmail || config.email;
  GmailApp.sendEmail(to, mail.subject, mail.text, { htmlBody: mail.html, name: 'Financial Tracker' });
  Logger.log('🗓️ Monthly summary sent to ' + to + ' — ' + mail.subject);
  return { to: to, subject: mail.subject };
}

/** Trigger handler (1st of each month, at the hour chosen in the Setup Wizard). */
function sendMonthlySummary() {
  try {
    const config = getConfig();
    if (!config || !config.notifyMonthly) {
      Logger.log('Monthly summary is turned off — nothing sent.');
      return;
    }
    deliverMonthlySummary();
  } catch (error) {
    Logger.log('❌ Monthly summary failed: ' + error);
  }
}

/** Menu "🗓️ Send Monthly Summary Now" — last complete month, even when the monthly email is off. */
function sendMonthlySummaryNow() {
  const config = requireConfig();
  if (!config) return;
  try {
    const sent = deliverMonthlySummary();
    safeAlert('🗓️ Sent to ' + sent.to + '\n' + sent.subject);
  } catch (error) {
    safeAlert('❌ Could not send the summary: ' + error);
  }
}

// ====================================================================================================
// 07_investments.gs
// ====================================================================================================

/**
 * INVESTMENTS — v1.1.29
 *
 * The same idea as the bank side: every movement becomes a row of a ledger,
 * whatever its source, and values are computed from it.
 *
 *   Investment Ledger  every movement: Buy / Sell / Dividend / Deposit /
 *                      Withdrawal / Fee, plus Snapshot (positions as shown by
 *                      the broker on a date) and Valuation (the value of an
 *                      account tracked by balance, e.g. a fund or pension)
 *   Holdings           positions computed from the ledger and valued with
 *                      GOOGLEFINANCE, plus the other accounts and a total
 *   Investment Accounts  accounts, and the keyword that identifies the bank
 *                      transfers that fund each one
 *
 * Sources:
 *   · HAPI emails (no-reply@hapi.trade): executed orders (ticker, quantity,
 *     average price, cost and the per-order fee) and dividends (net amount).
 *     "Deposit Completed" has no amount — deposits come from the bank side.
 *     v1.1.93: "Your deposit arrived" has it — a Deposit unless a bank transfer already counts it.
 *   · Bank transfers already in Transactions whose beneficiary contains an
 *     account's deposit keyword → Deposit rows (the transfer itself stays in
 *     whatever category you give it, e.g. "Exclude", so it isn't spending).
 *   · Rows you type: Snapshot, Valuation, anything a broker doesn't email.
 *
 * Positions start from each account's most recent Snapshot and apply the
 * movements dated AFTER that day — so re-reading old emails never counts a
 * trade twice. Earlier movements stay in the ledger as history (dividends,
 * fees and contributions of the year still count them).
 */
const INVESTMENT_LEDGER_SHEET = 'Investment Ledger';
const HOLDINGS_SHEET = 'Holdings';
const INVESTMENT_ACCOUNTS_SHEET = 'Investment Accounts';
const LEDGER_HEADERS = ['Date', 'Account', 'Type', 'Ticker', 'Quantity', 'Price', 'Amount', 'Fee', 'Currency', 'Source', 'Notes', 'Id'];
const LG = { DATE: 0, ACCOUNT: 1, TYPE: 2, TICKER: 3, QTY: 4, PRICE: 5, AMOUNT: 6, FEE: 7, CURRENCY: 8, SOURCE: 9, NOTES: 10, ID: 11 };
// v1.1.42: Notice — a broker said a deposit happened but not how much (HAPI's "Deposit Completed"); it moves nothing
// v1.1.81: Split — a stock split, typed by hand (brokers don't email them): Quantity = new shares per old share (3 for a
// 3-for-1 split, 0.1 for a 1-for-10 reverse split), dated the first day the stock trades split (the ex-date)
const LEDGER_TYPES = ['Buy', 'Sell', 'Dividend', 'Deposit', 'Withdrawal', 'Fee', 'Snapshot', 'Valuation', 'Notice', 'Split'];
// v1.1.93: the Notes of a row read from HAPI's "Your deposit arrived" (it has the amount). settleDepositNotices finds these
// rows by it and switches them between Notice and Deposit; a row you typed never carries it, so it is never switched.
// v1.1.94: shortened (the v1.1.93 text spilled over the next columns). The old text is still recognized, and the rows that
// carry it are rewritten with the short one on the next refresh (applyDepositNoticeTypes).
const HAPI_ARRIVED_NOTE = 'Deposit arrived (HAPI email)';
const HAPI_ARRIVED_OLD_NOTES = ['Deposit arrived (HAPI email) — a Deposit unless a bank transfer near its date already counts it'];
function isHapiArrivedNote(notes) {
  const s = String(notes || '');
  return s === HAPI_ARRIVED_NOTE || HAPI_ARRIVED_OLD_NOTES.indexOf(s) !== -1;
}
// v1.1.165: the minimum, for a savings account (Kind = Savings): its balance is in Holdings, apart from the investments
const ACCOUNTS_HEADERS = ['Account', 'Kind', 'Deposit keyword', 'Notes', 'Minimum (US$)'];
const SAVINGS_KIND = 'Savings';
const DEFAULT_INVESTMENT_ACCOUNTS = [
  ['HAPI', 'Broker', 'OUROSR', "Orders and dividends come from HAPI's emails; deposits from bank transfers whose " +
    "beneficiary contains the keyword (HAPI's collection account in the DR).", '']
];
const BROKER_PATTERNS = {
  HAPI: { searchQuery: 'from:no-reply@hapi.trade', sender: 'hapi.trade', parse: parseHapiMessage }
};
// GOOGLEFINANCE symbols for tickers it doesn't know as they are. v1.1.30: any crypto pair — 6+ letters ending in USD
// (ETHUSD, SHIBUSD…) — is CURRENCY:<pair>; US stock tickers have at most 5 letters, so none is caught by mistake.
const PRICE_SYMBOLS = {};
function priceSymbol(ticker) {
  if (PRICE_SYMBOLS[ticker]) return PRICE_SYMBOLS[ticker];
  return /^[A-Z]{3,}USD$/.test(ticker) && ticker.length >= 6 ? 'CURRENCY:' + ticker : ticker;
}
/**
 * v1.1.31: GOOGLEFINANCE doesn't price crypto pairs — ETHUSD and SHIBUSD returned errors in a live sheet (a known
 * limitation). Crypto comes from Coinbase's public spot price (no key), fetched by the script on every refresh;
 * stocks and ETFs stay on GOOGLEFINANCE. Crypto prices therefore update when the tracker runs, not continuously.
 */
const CRYPTO_PRICE_URL = pair => 'https://api.coinbase.com/v2/prices/' + pair + '/spot';
function isCryptoPair(ticker) { return /^[A-Z]{3,}USD$/.test(ticker) && ticker.length >= 6; }
// v1.1.31: the sanity check only trusts a RECENT last known price — after months without trades a 50%+ move is real
// (the first version would have frozen such a position at its old price, labelled "check symbol").
const SANITY_MAX_AGE_DAYS = 90;
// v1.1.153: the same when the last known price comes from Portfolio History: that symbol already gave a right price once, so
// a 50%+ jump is a split or a real move. Time enough to add the Split row; then the live price is trusted.
const SANITY_HISTORY_MAX_AGE_DAYS = 30;
function daysBetween(fromKey, toKey) {
  const d = k => { const p = String(k).split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); };
  return Math.round((d(toKey) - d(fromKey)) / 86400000);
}
function addDaysKey(key, n) {
  const p = String(key).split('-').map(Number);
  return normalizeDateForCompare(new Date(p[0], p[1] - 1, p[2] + n, 12));
}

/** Coinbase spot prices for the crypto pairs among `tickers` → { TICKER: price }; missing on any failure. */
function fetchCryptoPrices(tickers) {
  const pairs = tickers.filter(isCryptoPair).filter((t, i, a) => a.indexOf(t) === i);
  const out = {};
  if (!pairs.length) return out;
  let responses;
  try {
    responses = UrlFetchApp.fetchAll(pairs.map(t => ({ url: CRYPTO_PRICE_URL(t.slice(0, -3) + '-USD'), muteHttpExceptions: true })));
  } catch (error) {
    Logger.log('Crypto prices unavailable: ' + error);
    return out;
  }
  responses.forEach((response, i) => {
    try {
      if (response.getResponseCode() !== 200) return;
      const amount = Number(JSON.parse(response.getContentText()).data.amount);
      if (amount > 0) out[pairs[i]] = amount;
    } catch (error) {
      Logger.log('Crypto price for ' + pairs[i] + ' unreadable: ' + error);
    }
  });
  return out;
}

/*
 * v1.1.73: the daily summary reports yesterday as it ended, at 12:00 AM. Stocks already are: the 6 AM snapshot has
 * their last close. Crypto trades around the clock, so its 6 AM spot price had six hours of today in it. For the
 * summary, each snapshot's crypto is valued at 12:00 AM of the snapshot's day (the end of the day before), with the
 * open of Coinbase's hourly candle that starts then (public, no key). Portfolio History itself keeps the spot price.
 */
const CRYPTO_CANDLE_URL = (pair, startMs) => 'https://api.exchange.coinbase.com/products/' + pair +
  '/candles?granularity=3600&start=' + new Date(startMs).toISOString() + '&end=' + new Date(startMs + 3600000).toISOString();
function localMidnightMs(dayKey) {
  const p = String(dayKey).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2], 0, 0, 0).getTime();
}

/** Coinbase prices at 12:00 AM of each day in `dayKeys` → { dayKey: { TICKER: price } }; missing on any failure. */
function fetchCryptoMidnightPrices(tickers, dayKeys) {
  const pairs = tickers.filter(isCryptoPair).filter((t, i, a) => a.indexOf(t) === i);
  const out = {};
  const asks = [];
  dayKeys.forEach(day => { out[day] = {}; pairs.forEach(t => asks.push({ day: day, ticker: t, start: localMidnightMs(day) })); });
  if (!asks.length) return out;
  let responses;
  try {
    responses = UrlFetchApp.fetchAll(asks.map(a => ({ url: CRYPTO_CANDLE_URL(a.ticker.slice(0, -3) + '-USD', a.start), muteHttpExceptions: true })));
  } catch (error) {
    Logger.log('Crypto prices at 12:00 AM unavailable: ' + error);
    return out;
  }
  responses.forEach((response, i) => {
    const a = asks[i];
    try {
      if (response.getResponseCode() !== 200) return;
      // each candle is [time, low, high, open, close, volume]; the one that starts at midnight opens at its price
      const candle = JSON.parse(response.getContentText()).filter(c => c[0] * 1000 === a.start)[0];
      if (candle && Number(candle[3]) > 0) out[a.day][a.ticker] = Number(candle[3]);
    } catch (error) {
      Logger.log('Crypto price at 12:00 AM for ' + a.ticker + ' unreadable: ' + error);
    }
  });
  return out;
}

/**
 * v1.1.134 (requested: crypto had no "Day" nor "30 days" — GOOGLEFINANCE has no crypto history): Coinbase's daily
 * candles (public, no key; one request per pair, all at once) → { TICKER: [close, …] }, oldest first, the last
 * CRYPTO_SPARK_DAYS. Missing on any failure.
 */
const CRYPTO_SPARK_DAYS = 30;
const CRYPTO_DAILY_URL = (pair, endMs) => 'https://api.exchange.coinbase.com/products/' + pair + '/candles?granularity=86400&start=' +
  new Date(endMs - CRYPTO_SPARK_DAYS * 86400000).toISOString() + '&end=' + new Date(endMs).toISOString();
function fetchCryptoDailyCloses(tickers, nowMs) {
  const pairs = tickers.filter(isCryptoPair).filter((t, i, a) => a.indexOf(t) === i);
  const out = {};
  if (!pairs.length) return out;
  let responses;
  try {
    responses = UrlFetchApp.fetchAll(pairs.map(t => ({ url: CRYPTO_DAILY_URL(t.slice(0, -3) + '-USD', nowMs), muteHttpExceptions: true })));
  } catch (error) {
    Logger.log('Crypto daily prices unavailable: ' + error);
    return out;
  }
  responses.forEach((response, i) => {
    try {
      if (response.getResponseCode() !== 200) return;
      // each candle is [time, low, high, open, close, volume], newest first
      const closes = JSON.parse(response.getContentText()).filter(c => Number(c[4]) > 0)
        .sort((a, b) => a[0] - b[0]).map(c => Number(c[4])).slice(-CRYPTO_SPARK_DAYS);
      if (closes.length >= 2) out[pairs[i]] = closes;
    } catch (error) {
      Logger.log('Crypto daily prices for ' + pairs[i] + ' unreadable: ' + error);
    }
  });
  return out;
}

/** v1.1.134: a crypto's change today — its price now against 12:00 AM's (the summary's day too) → a fraction, or ''. Pure. */
function cryptoDayChange(now, midnight) {
  return Number(now) > 0 && Number(midnight) > 0 ? Number(now) / Number(midnight) - 1 : '';
}

/** v1.1.134: the 30 days of a crypto as a SPARKLINE of the closes written in the formula. Pure. */
function cryptoSparkFormula(closes, color) {
  if (!closes || closes.length < 2) return '';
  return '=SPARKLINE({' + closes.map(x => +Number(x).toPrecision(6)).join(',') + '},{"charttype","line";"color","' + color + '";"linewidth",1.5})';
}

/**
 * Portfolio History with the crypto rows of the days in `prices` revalued at those prices, and their TOTAL rows
 * adjusted. Returns { history, repriced, missing } — the counts are for `countDay`. Pure.
 */
function valueCryptoAtMidnight(historyValues, prices, countDay) {
  const delta = {};
  let repriced = 0, missing = 0;
  const out = historyValues.map((r, i) => {
    if (i === 0 || !r[0] || !isCryptoPair(String(r[2] || '')) || r[1] === HISTORY_TOTAL) return r;
    const day = normalizeDateForCompare(r[0]);
    if (!(day in prices)) return r;
    const qty = invNumber(r[3]);
    if (!(qty > 0)) return r;
    const price = prices[day][String(r[2])];
    if (!(price > 0)) { if (day === countDay) missing++; return r; }
    if (day === countDay) repriced++;
    const value = +(qty * price).toFixed(2);
    delta[day] = (delta[day] || 0) + value - invNumber(r[5]);
    const row = r.slice();
    row[4] = +Number(price).toPrecision(10);
    row[5] = value;
    return row;
  });
  const history = out.map((r, i) => {
    if (i === 0 || !r[0] || r[1] !== HISTORY_TOTAL) return r;
    const day = normalizeDateForCompare(r[0]);
    if (!delta[day]) return r;
    const row = r.slice();
    row[5] = +(invNumber(r[5]) + delta[day]).toFixed(2);
    return row;
  });
  return { history: history, repriced: repriced, missing: missing };
}

// prices under a cent (e.g. SHIB) keep 8 decimals instead of showing US$0.00
const USD_PRICE_FORMAT = '[<0.01]"US$"0.00000000;"US$"#,##0.00';
// A live price this far from the last known one is treated as a wrong symbol (e.g. a ticker Google maps to another security)
const PRICE_SANITY = 0.5;
// v1.1.81: stock splits. A price (or a day's change) within 12% of 1/n of the one before, n a whole number from 2 to
// SPLIT_MAX_RATIO, is read as a possible n-for-1 split; a Split row in the ledger this many days around confirms it.
const SPLIT_TOLERANCE = 0.1;
const SPLIT_MAX_RATIO = 50;
const SPLIT_LEDGER_WINDOW_DAYS = 7;

const invNumber = value => {
  if (typeof value === 'number') return value;
  const n = Number(String(value || '').replace(/[,$\s]/g, ''));
  return isNaN(n) ? 0 : n;
};

/** Visible text of an email, whitespace collapsed (plain part, or the HTML stripped). */
function investmentMessageText(message) {
  let text = '';
  try { text = message.getPlainBody() || ''; } catch (error) { text = ''; }
  if (!/[A-Za-z]{3}/.test(text) && typeof message.getBody === 'function') {
    text = String(message.getBody() || '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  }
  return text.replace(/[\u200b\u200c\u034f\u00a0]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * One HAPI email → { kind: 'event', event } | { kind: 'skipped', reason } |
 * { kind: 'unparsed', reason }. An order is only accepted when its own numbers
 * agree (quantity × average price = cost), so a changed template can't write
 * a wrong position silently. Pure — see tests/.
 */
function parseHapiMessage(message) {
  const subject = String(message.getSubject() || '');
  const text = investmentMessageText(message);
  const base = { account: 'HAPI', currency: 'USD', source: 'email', id: 'gmail:' + message.getId(), fee: 0, notes: '' };

  if (/Order Executed/i.test(subject) || /Your order has been executed/i.test(text)) {
    const side = (text.match(/Buy\/Sell:\s*(Buy|Sell)\b/i) || [])[1];
    const ticker = (text.match(/Ticker:\s*([A-Z0-9.\-]{1,12})\b/) || [])[1];
    // the quantity is followed by the order fee, in a row whose label HAPI's template leaves empty
    const qty = text.match(/Quantity(?: Shares)?:\s*([\d,]*\.?\d+)(?:\s*US\$\s*([\d,]*\.?\d+))?/i);
    const price = (text.match(/Average price:\s*US\$\s*([\d,]*\.?\d+)/i) || [])[1];
    const cost = (text.match(/Cost:\s*US\$\s*([\d,]*\.?\d+)/i) || [])[1];
    const status = ((text.match(/Status:\s*(.*?)(?:\s+(?:Your funds|Any questions)\b|$)/i) || [])[1] || '').trim();
    if (!side || !ticker || !qty || !price || !cost) {
      return { kind: 'unparsed', reason: 'order email without side, ticker, quantity, price or cost' };
    }
    if (!/completed/i.test(status)) return { kind: 'unparsed', reason: 'order status "' + status + '"' };
    const q = invNumber(qty[1]), p = invNumber(price), cost$ = invNumber(cost), fee = qty[2] ? invNumber(qty[2]) : 0;
    const tolerance = Math.max(0.05, cost$ * 0.005), gross = q * p;
    // v1.1.38: a market order's Cost is quantity × price (the fee apart); a LIMIT order's Cost includes the fee
    // (e.g. 2 × 150.25 + 2.99 = 303.49 — the rule seen in a live email). Either way the cost basis is quantity × price, as HAPI shows it.
    // v1.1.153: the tolerance is wider than a fee of cents, so both can hold: the closest one is the Cost's (with the fee
    // in it, a US$0.10 fee was counted twice, in the cost basis and in the fee)
    const apartBy = Math.abs(gross - cost$), withFeeBy = fee > 0 ? Math.min(Math.abs(gross + fee - cost$), Math.abs(gross - fee - cost$)) : Infinity;
    const feeIncluded = withFeeBy <= tolerance && withFeeBy < apartBy, feeApart = !feeIncluded && apartBy <= tolerance;
    if (!(q > 0) || !(p > 0) || !(feeApart || feeIncluded)) {
      return { kind: 'unparsed', reason: 'quantity × average price does not match the cost' };
    }
    const orderType = ((text.match(/Order type:\s*(.+?)\s+Buy\/Sell:/i) || [])[1] || '').trim();
    return { kind: 'event', event: Object.assign(base, {
      date: message.getDate(), type: side.charAt(0).toUpperCase() + side.slice(1).toLowerCase(), ticker: ticker,
      qty: q, price: p, amount: feeApart ? cost$ : +gross.toFixed(2), fee: fee,
      notes: /limit/i.test(orderType) ? 'Limit order' : ''
    }) };
  }
  if (/Dividend/i.test(subject)) {
    const ticker = (subject.match(/Dividend from ([A-Z0-9.\-]{1,12})\b/i) ||
      text.match(/dividends? from (?:your shares in )?([A-Z0-9.\-]{1,12})\b/) || [])[1];
    const amount = (text.match(/Net amount received:\s*(?:US)?\$\s*([\d,]*\.?\d+)/i) || [])[1];
    if (!ticker || !amount) return { kind: 'unparsed', reason: 'dividend email without ticker or amount' };
    const paid = text.match(/Payment date:\s*(\d{4})-(\d{2})-(\d{2})/);
    const date = paid ? new Date(Number(paid[1]), Number(paid[2]) - 1, Number(paid[3]), 12) : message.getDate();
    return { kind: 'event', event: Object.assign(base, {
      date: date, type: 'Dividend', ticker: ticker.toUpperCase(), qty: '', price: '', amount: invNumber(amount),
      notes: 'net amount received'
    }) };
  }
  if (/deposit arrived/i.test(subject) || /is now in your buying power/i.test(text)) {
    // v1.1.93: HAPI's newer template says how much arrived. Kept as a Notice WITH its amount: settleDepositNotices makes it
    // the Deposit unless a bank transfer to HAPI near its date already counts that money (deposits through Airtm have none)
    const m = text.match(/(?:USD|US\$)\s*([\d,]*\.?\d+)\s+is now in your buying power/i) ||
      text.match(/([\d,]*\.?\d+)\s*USD\s+is now in your buying power/i);
    const amount = m ? invNumber(m[1]) : 0;
    if (!(amount > 0)) return { kind: 'unparsed', reason: 'deposit email without amount' };
    return { kind: 'event', event: Object.assign(base, { date: message.getDate(), type: 'Notice', ticker: '', qty: '', price: '',
      amount: amount, notes: HAPI_ARRIVED_NOTE }) };
  }
  if (/Deposit Completed/i.test(subject)) {
    // v1.1.42: no amount, but the date says a deposit happened — kept as a Notice, checked against recorded deposits
    return { kind: 'event', event: Object.assign(base, { date: message.getDate(), type: 'Notice', ticker: '', qty: '', price: '',
      amount: '', notes: 'Deposit completed — HAPI sends no amount' }) };
  }
  return { kind: 'skipped', reason: 'not an order or a dividend' };
}

/** Broker emails in the run's range → { events, parsed, skipped, unparsed, threads, failedThreadIds }. */
function captureBrokerEmails(range, skipIds) {
  skipIds = skipIds || new Set();   // v1.1.36: emails already in the ledger aren't read again
  const out = { events: [], parsed: 0, skipped: 0, unparsed: 0, queries: [], threads: [], failedThreadIds: new Set(), unrecognized: [], readIds: [] };
  Object.keys(BROKER_PATTERNS).forEach(broker => {
    const p = BROKER_PATTERNS[broker];
    const query = p.searchQuery + ' after:' + toEpochSeconds(range.start) + ' before:' + toEpochSeconds(range.endExclusive);
    out.queries.push(query);   // v1.1.173: to mark only the threads not marked yet
    gmailSearchAll(query, MAX_THREADS_PER_RUN).threads.forEach(thread => {
      thread.getMessages().forEach(message => {
        if (String(message.getFrom()).toLowerCase().indexOf(p.sender) === -1) return;
        const when = message.getDate();
        if (when < range.start || when >= range.endExclusive) return;
        if (skipIds.has('gmail:' + message.getId())) return;
        let result;
        try { result = p.parse(message); } catch (error) { result = { kind: 'unparsed', reason: String(error) }; }
        if (result.kind === 'event') {
          out.events.push(result.event); out.parsed++;
          if (result.event.type !== 'Notice') out.readIds.push(message.getId());   // a Notice's Unrecognized row is managed by checkDepositNotices
        }
        else if (result.kind === 'skipped') { out.skipped++; out.readIds.push(message.getId()); }
        else {
          out.unparsed++;
          out.failedThreadIds.add(thread.getId());
          out.unrecognized.push({ id: message.getId(), date: when, bank: broker, subject: message.getSubject() || '',   // v1.1.35
            reason: 'Broker email not read: ' + result.reason, snippet: investmentMessageText(message).substring(0, 700) });
          Logger.log('⚠️ ' + broker + ' email not read (' + result.reason + '): "' + message.getSubject() + '" ' + when);
        }
      });
      out.threads.push(thread);
    });
  });
  return out;
}

/** Investment Accounts sheet (created with the defaults) → [{account, kind, keyword, minimum}]. */
function readInvestmentAccounts() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(INVESTMENT_ACCOUNTS_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(INVESTMENT_ACCOUNTS_SHEET);
    sheet.getRange(1, 1, 1, ACCOUNTS_HEADERS.length).setValues([ACCOUNTS_HEADERS]);
    sheet.getRange(2, 1, DEFAULT_INVESTMENT_ACCOUNTS.length, ACCOUNTS_HEADERS.length).setValues(DEFAULT_INVESTMENT_ACCOUNTS);
  }
  // v1.1.165: a sheet from before gets the new column's title
  ensureColumnCapacity(sheet, ACCOUNTS_HEADERS.length);
  if (!String(sheet.getRange(1, ACCOUNTS_HEADERS.length).getValue()).trim()) sheet.getRange(1, ACCOUNTS_HEADERS.length).setValue(ACCOUNTS_HEADERS[ACCOUNTS_HEADERS.length - 1]);
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, ACCOUNTS_HEADERS.length).getValues()
    .filter(r => String(r[0]).trim())
    .map(r => ({ account: String(r[0]).trim(), kind: String(r[1]).trim(), keyword: String(r[2]).trim(), minimum: Math.max(0, invNumber(r[4])) }));
}

/** v1.1.165: the accounts of kind Savings (read without creating the sheet) → [{account, minimum}]. */
function savingsAccounts() {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_ACCOUNTS_SHEET)) return [];
  return readInvestmentAccounts().filter(a => a.kind.toLowerCase() === SAVINGS_KIND.toLowerCase());
}

/**
 * v1.1.165: the closing balances of the savings statements read, kept until the investments step (which may be left for the
 * next run) saves them in the ledger.
 */
const SAVINGS_BALANCES_PROPERTY = 'SAVINGS_BALANCES';
function readSavingsBalances() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(SAVINGS_BALANCES_PROPERTY) || '[]') || []; } catch (error) { return []; }
}
function rememberSavingsBalance(bank, balance) {
  try {
    const key = bank + ' Savings ' + balance.currency, rest = readSavingsBalances().filter(x => x.account !== key || x.cut !== balance.cut);
    rest.push({ account: key, cut: balance.cut, closing: balance.closing, currency: balance.currency });
    PropertiesService.getScriptProperties().setProperty(SAVINGS_BALANCES_PROPERTY, JSON.stringify(rest));
  } catch (error) { Logger.log('Savings balance not kept: ' + error); }
}
/** → Valuation events, one per account and day. Pure. */
function savingsEvents(balances) {
  return balances.map(x => { const p = x.cut.split('-').map(Number);
    return { date: new Date(p[0], p[1] - 1, p[2], 12), account: x.account, type: 'Valuation', amount: x.closing, currency: x.currency, source: 'statement',
      notes: x.account + ' statement', id: 'savings:' + x.account + ':' + x.cut }; });
}

/**
 * v1.1.70: the deposit keywords of Investment Accounts — a transfer whose beneficiary contains one is Investments &
 * savings, not spending (computeRecategorization). Reads the sheet without creating it: before it exists, the
 * defaults (HAPI's collection account).
 */
function investmentDepositKeywords() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_ACCOUNTS_SHEET);
  const rows = sheet && sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues()
    : DEFAULT_INVESTMENT_ACCOUNTS;
  return rows.filter(r => String(r[0]).trim()).map(r => String(r[2] === null || r[2] === undefined ? '' : r[2]).trim()).filter(k => k);
}

/** Bank transfers (Transactions) whose beneficiary contains an account's deposit keyword → Deposit events. Pure. */
function brokerDepositsFromTransactions(values, accounts) {
  const withKeyword = accounts.filter(a => a.keyword);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if ((r[TX_COL.TYPE] || '') !== 'Transfer' || !r[TX_COL.DATE]) continue;
    const merchant = String(r[TX_COL.MERCHANT] || '').toUpperCase();
    const account = withKeyword.find(a => merchant.indexOf(a.keyword.toUpperCase()) !== -1);
    if (!account) continue;
    const amount = Math.abs(invNumber(r[TX_COL.AMOUNT]));
    if (!amount) continue;
    const ref = r[TX_COL.MESSAGE_ID] || r[TX_COL.TX_REF] || (normalizeDateForCompare(r[TX_COL.DATE]) + ':' + amount);
    out.push({ date: r[TX_COL.DATE], account: account.account, type: 'Deposit', ticker: '', qty: '', price: '',
      amount: amount, fee: '', currency: r[TX_COL.CURRENCY] || 'DOP', source: 'bank',
      notes: (r[TX_COL.BANK] || '') + ' → ' + r[TX_COL.MERCHANT], id: 'bank:' + ref });
  }
  return out;
}

function ledgerRow(e) {
  return [e.date, e.account, e.type, e.ticker || '', e.qty === '' || e.qty === undefined ? '' : e.qty,
    e.price === '' || e.price === undefined ? '' : e.price, e.amount, e.fee || '', e.currency || 'USD',
    e.source || 'manual', e.notes || '', e.id || ''];
}

function getOrCreateLedgerSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(INVESTMENT_LEDGER_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(INVESTMENT_LEDGER_SHEET);
    sheet.getRange(1, 1, 1, LEDGER_HEADERS.length).setValues([LEDGER_HEADERS]);
    sheet.hideColumns(LG.ID + 1);          // internal: email / bank reference, used to skip duplicates
    ensureAutoFilter(sheet, LEDGER_HEADERS.length, 1000);
  }
  return sheet;
}

/** Appends the events not saved yet (by Id), newest first. Rows you typed (no Id) are never touched. */
function saveInvestmentEvents(events) {
  const sheet = getOrCreateLedgerSheet();
  const last = sheet.getLastRow();
  const seen = new Set(last > 1 ? sheet.getRange(2, LG.ID + 1, last - 1, 1).getValues().map(r => String(r[0])).filter(Boolean) : []);
  const fresh = [];
  let duplicates = 0;
  events.forEach(e => {
    if (e.id && seen.has(e.id)) { duplicates++; return; }
    if (e.id) seen.add(e.id);
    fresh.push(ledgerRow(e));
  });
  if (fresh.length) {
    ensureRowCapacity(sheet, last + fresh.length);
    sheet.getRange(last + 1, 1, fresh.length, LEDGER_HEADERS.length).setValues(fresh);
    sortSheetByDateDesc(sheet, LG.DATE + 1);
  }
  return { saved: fresh.length, duplicates: duplicates };
}

/**
 * v1.1.155 (requested): the average cost per share each sale before its account's latest Snapshot had → Map(row → average).
 * A sale leaves the average as it was and a purchase adds its amount, so from the Snapshot's shares and cost the ledger is
 * undone row by row, newest first. A sale gets none when nothing is left to go by: sold out, bought again after selling
 * out, or purchases that don't fit in the Snapshot (a row is missing). `rows` in date order, as computeHoldings has them. Pure.
 */
function costBeforeSnapshot(rows, snapshotDay) {
  const held = {}, out = new Map();
  const read = r => ({ a: String(r[LG.ACCOUNT]).trim(), t: String(r[LG.TICKER] || '').toUpperCase().trim(), q: invNumber(r[LG.QTY]), amount: invNumber(r[LG.AMOUNT]) });
  rows.forEach(({ r, key }) => {
    const x = read(r);
    if (r[LG.TYPE] !== 'Snapshot' || key !== snapshotDay[x.a] || !x.t || x.t === 'CASH') return;
    const s = held[x.a + '|' + x.t] || (held[x.a + '|' + x.t] = { qty: 0, cost: 0 });
    s.qty += x.q; s.cost += x.amount;
  });
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i].r, type = r[LG.TYPE], x = read(r), s = held[x.a + '|' + x.t];
    if (!s || !(x.q > 0) || rows[i].key > snapshotDay[x.a]) continue;
    if (type === 'Split') s.qty /= x.q;
    else if (type === 'Buy') { s.qty -= x.q; s.cost -= x.amount; }
    else if (type === 'Sell') {
      const average = s.cost / s.qty;
      out.set(r, average);
      s.qty += x.q; s.cost += average * x.q;
    }
    if (!(s.qty > 1e-6 && s.cost > 0)) delete held[x.a + '|' + x.t];
  }
  return out;
}

/**
 * Ledger → positions, cash, other accounts and the year's figures. Pure — see tests/.
 * Average-cost method: a sale removes cost at the position's average cost and the
 * difference is realized P/L. DOP deposits after a snapshot are converted at opts.usdRate
 * to estimate the broker's cash (the broker converts at its own rate).
 * v1.1.165: opts.savings, the names of the savings accounts — only their last balance is kept, apart (`savings`).
 */
function computeHoldings(values, opts) {
  opts = opts || {};
  const year = String(opts.year || new Date().getFullYear());
  const usdRate = Number(opts.usdRate) || 0;
  // v1.1.43: a row without a date can't be placed in time, so it isn't counted — and that is now said, not silent
  const undated = values.slice(1).filter(r => !r[LG.DATE] && String(r[LG.ACCOUNT]).trim() && r[LG.TYPE]).length;
  const rows = values.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim() && LEDGER_TYPES.indexOf(r[LG.TYPE]) !== -1)
    .map(r => ({ r: r, key: normalizeDateForCompare(r[LG.DATE]) }))
    // v1.1.81: on the same day a Split goes first — a buy on the ex-date is already in split shares and prices
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : (b.r[LG.TYPE] === 'Split') - (a.r[LG.TYPE] === 'Split'));
  const snapshotDay = {};
  rows.filter(x => x.r[LG.TYPE] === 'Snapshot').forEach(x => {
    const a = String(x.r[LG.ACCOUNT]).trim();
    if (!snapshotDay[a] || x.key > snapshotDay[a]) snapshotDay[a] = x.key;
  });
  const positions = {}, cash = {}, cashEstimated = {}, valuations = {}, savings = {};
  const isSavings = new Set((opts.savings || []).map(a => String(a).trim().toLowerCase()));
  // v1.1.39: a Valuation of an account that has positions (a broker's value on a past date) only marks where its return
  // starts — it isn't an "other account", and its value isn't added twice
  const positionAccounts = new Set(rows.filter(x => ['Snapshot', 'Buy', 'Sell'].indexOf(x.r[LG.TYPE]) !== -1)
    .map(x => String(x.r[LG.ACCOUNT]).trim()));
  const totals = { dividendsYtd: 0, feesYtd: 0, realizedYtd: 0, salesYtd: 0, salesBeforeSnapshotYtd: 0, contributionsYtd: { USD: 0, DOP: 0 } };
  const warnings = [];
  if (undated) warnings.push(undated + ' Investment Ledger row(s) have no date and are not counted — add their date');
  const pos = (a, t) => positions[a + '|' + t] ||
    (positions[a + '|' + t] = { account: a, ticker: t, qty: 0, cost: 0, realized: 0, dividends: 0, lastPrice: 0, lastPriceDay: '', splits: [] });

  const earlyCost = costBeforeSnapshot(rows, snapshotDay);
  rows.forEach(({ r, key }) => {
    const a = String(r[LG.ACCOUNT]).trim(), type = r[LG.TYPE], t = String(r[LG.TICKER] || '').toUpperCase().trim();
    const q = invNumber(r[LG.QTY]), p = invNumber(r[LG.PRICE]), amount = invNumber(r[LG.AMOUNT]), fee = invNumber(r[LG.FEE]);
    const cur = String(r[LG.CURRENCY] || 'USD').toUpperCase();
    const inYear = key.slice(0, 4) === year;
    if (isSavings.has(a.toLowerCase())) {   // v1.1.165: money that comes and goes — never a return, a deposit nor invested
      if (type === 'Valuation' && (!savings[a] || key >= savings[a].day)) savings[a] = { account: a, value: amount || q * p, currency: cur, day: key };
      return;
    }
    if (type === 'Valuation') {
      if (positionAccounts.has(a)) return;
      const value = amount || q * p;
      if (!valuations[a] || key >= valuations[a].day) valuations[a] = { account: a, value: value, currency: cur, day: key, units: q, unitPrice: p };
      return;
    }
    // the year's figures count every movement, before or after a snapshot
    if (inYear) {
      if (type === 'Dividend') totals.dividendsYtd += amount;
      if (type === 'Fee') totals.feesYtd += amount;
      if (fee && (type === 'Buy' || type === 'Sell')) totals.feesYtd += fee;
      if (type === 'Deposit') totals.contributionsYtd[cur === 'DOP' ? 'DOP' : 'USD'] += amount;
    }
    if (t && t !== 'CASH' && p > 0 && (type === 'Buy' || type === 'Sell' || type === 'Snapshot')) {
      const x = pos(a, t);
      if (key >= x.lastPriceDay) { x.lastPrice = p; x.lastPriceDay = key; }
    }
    if (type === 'Dividend' && t) pos(a, t).dividends += amount;

    const snap = snapshotDay[a];
    if (type === 'Snapshot') {
      if (key !== snap) return;                  // only the account's latest snapshot is the base
      if (t === 'CASH') cash[a] = (cash[a] || 0) + amount;
      else { const x = pos(a, t); x.qty += q; x.cost += amount; }
      return;
    }
    if (type === 'Split') {
      // v1.1.81: more shares, same cost. A last known price from before the split is in old shares: divided too, or
      // the live price would fail the sanity check against it (and the position would stay at its old price)
      if (!t || !(q > 0)) { warnings.push(a + ' ' + (t || '(no ticker)') + ': split on ' + key + ' without a ratio — put new shares per old share in Quantity (3 for 3-for-1)'); return; }
      const x = positions[a + '|' + t];
      if (x && x.lastPrice > 0 && x.lastPriceDay < key) x.lastPrice /= q;   // its day stays: the sanity check's age is the trade's
      if (snap && key <= snap) return;           // the snapshot already has the split shares
      if (!x || x.qty <= 1e-9) { warnings.push(a + ' ' + t + ': split on ' + key + ' with no position'); return; }
      x.qty *= q;
      x.splits.push({ day: key, ratio: q });
      return;
    }
    if (snap && key <= snap) {                   // already inside the snapshot
      // v1.1.155: against the average cost it had, worked back from the Snapshot; without one, counted apart
      if (type === 'Sell' && inYear) {
        const average = earlyCost.get(r);
        if (average > 0) { totals.realizedYtd += amount - average * q; totals.salesYtd++; }
        else totals.salesBeforeSnapshotYtd++;
      }
      return;
    }
    const toUsd = value => {
      if (cur !== 'DOP') return value;
      cashEstimated[a] = true;
      return usdRate > 0 ? value / usdRate : 0;
    };
    if (type === 'Buy') {
      const x = pos(a, t); x.qty += q; x.cost += amount;
      cash[a] = (cash[a] || 0) - amount - fee;
    } else if (type === 'Sell') {
      const x = pos(a, t);
      if (x.qty <= 1e-9) {
        warnings.push(a + ' ' + t + ': sale on ' + key + ' with no position — add a Snapshot of this account');
        return;
      }
      const sold = Math.min(q, x.qty), average = x.cost / x.qty;
      if (q > x.qty + 1e-6) warnings.push(a + ' ' + t + ': sold ' + q + ' but held ' + +x.qty.toFixed(6) + ' on ' + key);
      x.qty -= sold; x.cost -= average * sold;
      const gain = amount * (sold / q) - average * sold;
      x.realized += gain;
      if (inYear) { totals.realizedYtd += gain; totals.salesYtd++; }
      cash[a] = (cash[a] || 0) + amount - fee;
    } else if (type === 'Dividend') {
      cash[a] = (cash[a] || 0) + amount;
    } else if (type === 'Deposit') {
      cash[a] = (cash[a] || 0) + toUsd(amount);
    } else if (type === 'Withdrawal') {
      cash[a] = (cash[a] || 0) - toUsd(amount);
    } else if (type === 'Fee') {
      cash[a] = (cash[a] || 0) - amount;
    }
  });

  const open = Object.keys(positions).map(k => positions[k]).filter(x => x.qty > 1e-9)
    .map(x => Object.assign(x, { qty: +x.qty.toFixed(8), cost: +x.cost.toFixed(2), average: x.cost / x.qty }))
    .sort((a, b) => b.cost - a.cost);
  // v1.1.115 (reported: "AFP Popular · Cash (≈)" among the positions): an account kept by its balance (Valuation, no
  // positions) has no cash — its deposits and withdrawals are inside the next balance. Since v1.1.108 the AFP and fund
  // statements add their contributions as Deposits, and each became "cash" of its own on top of the balance.
  Object.keys(cash).forEach(a => { if (valuations[a] && !positionAccounts.has(a)) { delete cash[a]; delete cashEstimated[a]; } });
  Object.keys(cashEstimated).forEach(a => {
    if (usdRate <= 0) warnings.push(a + ': cash leaves out DOP deposits — set the USD rate on the Dashboard');
  });
  return {
    positions: open,
    closed: Object.keys(positions).map(k => positions[k]).filter(x => x.qty <= 1e-9 && (x.realized || x.dividends)),
    cash: Object.keys(cash).map(a => ({ account: a, amount: +cash[a].toFixed(2), estimated: !!cashEstimated[a] })),
    valuations: Object.keys(valuations).map(a => valuations[a]),
    savings: Object.keys(savings).map(a => savings[a]),
    totals: totals, warnings: warnings, snapshotDay: snapshotDay
  };
}

/**
 * A number as formula text: 10 significant digits, never scientific notation. v1.1.30: the last
 * known price used to be rounded to 6 decimals, which turned a SHIB-sized 0.0000061234 into 0.000006 (−2%).
 */
function formulaNumber(x) {
  const n = Number(Number(x).toPrecision(10));
  return /e/i.test(String(n)) ? n.toFixed(20).replace(/0+$/, '').replace(/\.$/, '') : String(n);
}

/**
 * v1.1.153 (reported: a stock held at its purchase price): the last known price of a position, { price, day, maxAge } — the last
 * trade's, or the one Portfolio History recorded on a later day (`seen`: by account|ticker, in today's shares). Compared
 * with the last trade only, a stock that rose over 50% in a few weeks was taken for a wrong symbol. Pure.
 */
function lastKnownPrice(p, seen) {
  const x = (seen || {})[p.account + '|' + p.ticker];
  if (x && x.price > 0 && x.day > (p.lastPriceDay || '')) return { price: x.price, day: x.day, maxAge: SANITY_HISTORY_MAX_AGE_DAYS };
  return { price: p.lastPrice, day: p.lastPriceDay, maxAge: SANITY_MAX_AGE_DAYS };
}

/**
 * Price and Price source cells of a position. Stocks/ETFs: GOOGLEFINANCE formulas (live in the sheet). Crypto: the
 * value fetched from Coinbase (opts.fetched). Both fall back to the last known price, and both are compared with it
 * when that price is recent (see PRICE_SANITY, SANITY_MAX_AGE_DAYS).
 */
function holdingPriceFormulas(ticker, lastPrice, opts) {
  opts = opts || {};
  const recent = !(opts.lastPriceDay && opts.today) || daysBetween(opts.lastPriceDay, opts.today) <= (opts.maxAge || SANITY_MAX_AGE_DAYS);
  if (isCryptoPair(ticker)) {
    const fetched = Number(opts.fetched) || 0;
    if (fetched > 0 && !(lastPrice > 0 && recent && Math.abs(fetched / lastPrice - 1) > PRICE_SANITY)) {
      return { price: fetched, source: 'Coinbase' + (opts.fetchedAt ? ' · ' + opts.fetchedAt : '') };
    }
    if (fetched > 0) return { price: lastPrice, source: 'last known — check Coinbase price' };
    return { price: lastPrice > 0 ? lastPrice : 0, source: lastPrice > 0 ? 'last known (Coinbase unavailable)' : 'no price' };
  }
  const symbol = priceSymbol(ticker);
  const live = 'GOOGLEFINANCE("' + symbol + '","price")';
  if (!(lastPrice > 0)) {
    return { price: '=IFERROR(' + live + ',0)', source: '=IF(ISERROR(' + live + '),"no price","live")' };
  }
  const last = formulaNumber(lastPrice);
  if (!recent) {
    return { price: '=IFERROR(' + live + ',' + last + ')', source: '=IF(ISERROR(' + live + '),"last known","live")' };
  }
  const off = 'ABS(' + live + '/' + last + '-1)>' + PRICE_SANITY;
  // v1.1.81: a live price close to 1/n (or n×) of the last known one is most likely a split, not a wrong symbol —
  // said in the source, so the run can ask for the Split row (see splitHintWarnings)
  const down = last + '/' + live, up = live + '/' + last, tol = formulaNumber(SPLIT_TOLERANCE);
  const why = 'IF(ABS(' + down + '/ROUND(' + down + ')-1)<=' + tol + ',"last known — possible "&ROUND(' + down + ')&"-for-1 split",' +
    'IF(ABS(' + up + '/ROUND(' + up + ')-1)<=' + tol + ',"last known — possible 1-for-"&ROUND(' + up + ')&" reverse split",' +
    '"last known — check symbol"))';
  return {
    price: '=IFERROR(IF(' + off + ',' + last + ',' + live + '),' + last + ')',
    source: '=IFERROR(IF(' + off + ',' + why + ',"live"),"last known")'
  };
}

/**
 * v1.1.117: where each thing is on Holdings — the approved mock, as Sheets allows. Positions: ticker, account, weight (a
 * bar and the %), the folded avg cost / cost basis / dividends, shares, price, market value, day, P/L, P/L %, 30 days and
 * the price's source with its sign (✓ / ⚠). Hidden: the source's own text (the live-price wait and the split hint read
 * it), each stock's changepct (T), the value-over-time data and the all-accounts return.
 */
const HC = {
  ticker: 2, account: 3, weightBar: 4, weight: 5, avg: 6, cost: 7, div: 8, qty: 9, price: 10, value: 11, day: 12, pl: 13, plPct: 14,
  spark: 15, source: 16, margin: 17, sourceRaw: 18, currency: 19, history: 21, returnNum: 23
};
// v1.1.119 (reported): shares, a crypto price and an account's name were cut — wider I, J, K
// v1.1.156: hidden cells (column W) for what the cards show and is only known at the end, after the prices: the cards hold
// their formulas from the start, and nothing writes in a merged card once Sheets has drawn it
const HOLDINGS_LATE = { whereValue: 3, whereNote: 4, returnValue: 5, returnNote: 6 };
const HOLDINGS_SESSION_ROW = 7;   // v1.1.168: in the same hidden column, the day of the stocks' last trade

/**
 * v1.1.168 (reported: before the market opened, TODAY showed the day before's change): GOOGLEFINANCE's changepct is the last
 * session's until the next one starts, so the card's title follows the day of the last trade: `today` on that day,
 * `before` and the date otherwise (also weekends and holidays), `unknown` without a date. Only crypto: its change is
 * since 12:00 AM, always today's. A formula, so it turns by itself when the market opens. Pure.
 */
function sessionLabel(hasStocks, today, before, unknown) {
  if (!hasStocks) return today;
  const day = '$' + columnLetter(HC.returnNum) + '$' + HOLDINGS_SESSION_ROW;
  return '=IF(' + day + '="","' + unknown + '",IF(' + day + '>=TODAY(),"' + today + '","' + before + ' · "&UPPER(TEXT(' + day + ',"mmm d"))))';
}
const HOLDINGS_WIDTHS = { 1: 14, 2: 92, 3: 110, 4: 120, 5: 52, 6: 90, 7: 100, 8: 90, 9: 104, 10: 112, 11: 140, 12: 74, 13: 104, 14: 74, 15: 130, 16: 120, 17: 14 };
const HOLDINGS_TEAL = '#0F5257', HOLDINGS_CARD_TINT = '#EAF3F4';
// v1.1.124: the wide layout (2K / 4K, 2560 wide; the mock approved): every column open, and the right panel in X:AC — past
// the hidden helpers R:W, so on screen it sits right beside the positions. Other accounts (at the panel's top),
// Performance and the value over time; "where it is" becomes a card.
// v1.1.126 (reported: AC cut at 2560, a crypto's avg cost cut in F): at most 2,360 px (tests/v226), F wider
const HOLDINGS_WIDTHS_WIDE = Object.assign({}, HOLDINGS_WIDTHS, { 3: 100, 4: 110, 6: 112, 7: 104, 8: 92, 11: 120, 12: 76, 13: 110, 14: 76,
  15: 120, 16: 110, 17: 16, 24: 150, 25: 105, 26: 100, 27: 110, 28: 150, 29: 140, 30: 14 });
function holdingsLayout(size) {
  if (size === 'WIDE') {
    // no merge may cross the hidden helpers R:W (the value-over-time data runs down U:V from row 1); Other accounts shares
    // its rows with the positions, so its hidden date goes to W, not R (the price's source text)
    return { wide: true, last: 29, margin: 30, widths: HOLDINGS_WIDTHS_WIDE, perf: { c1: 24, c2: 29 }, chartRows: 10,
      other: { c1: 24, c2: 29, acct: 24, acctN: 1, value: 25, units: 26, unitsN: 3, usd: 29, date: HC.returnNum } };
  }
  return { wide: false, last: HC.source, margin: HC.margin, widths: HOLDINGS_WIDTHS, perf: { c1: HC.value, c2: HC.source }, chartRows: 7,
    other: { c1: HC.ticker, c2: HC.price, acct: HC.ticker, acctN: 2, value: HC.weightBar, units: HC.weight, unitsN: 5, usd: HC.price, date: HC.sourceRaw } };
}
let holdingsBannerTail = null;   // v1.1.124: wide — the warnings band goes on over X:AC (painted, not merged across R:W)

/** The rows of the positions table, in h.positions' order, and each stock's Day change formula. */
function writeHoldingPositions(sheet, h, prices, R) {
  const L = c => String.fromCharCode(64 + c), tot = R.posTotal;
  if (!h.positions.length) {
    sheet.getRange(R.posFirst, HC.ticker).setValue('No positions yet — add a Snapshot to the Investment Ledger');
    return;
  }
  // v1.1.168: the day of the last trade, of the largest stock (the rows are written again by weight): one in another market,
  // open hours before, doesn't make the rest today's
  const stock = h.positions.find(p => !isCryptoPair(p.ticker)), session = sheet.getRange(HOLDINGS_SESSION_ROW, HC.returnNum);
  if (stock) session.setFormula('=IFERROR(INT(GOOGLEFINANCE("' + priceSymbol(stock.ticker) + '","tradetime")),"")'); else session.clearContent();
  // v1.1.173: the whole table in four writes, not some 16 a row — at 6 AM each call is slow (48 s for 18 rows, and 19 s more to
  // write them again by weight; 7 s and 1 s the afternoon before). A "=…" in setValues is a formula
  const names = [], cells = [], raws = [], days = [];
  h.positions.forEach((p, i) => {
    const known = lastKnownPrice(p, prices.seen);
    const r = R.posFirst + i, f = holdingPriceFormulas(p.ticker, known.price, { lastPriceDay: known.day, maxAge: known.maxAge,
      today: prices.today, fetched: (prices.fetched || {})[p.ticker], fetchedAt: prices.fetchedAt });
    const at = c => L(c) + r;
    const row = {};
    row[HC.ticker] = p.ticker; row[HC.account] = p.account;
    row[HC.weight] = '=IF($' + L(HC.value) + '$' + tot + '>0,' + at(HC.value) + '/$' + L(HC.value) + '$' + tot + ',"")';
    row[HC.avg] = '=' + at(HC.cost) + '/' + at(HC.qty);
    row[HC.cost] = p.cost; row[HC.div] = p.dividends; row[HC.qty] = p.qty; row[HC.price] = f.price;
    row[HC.value] = '=' + at(HC.qty) + '*' + at(HC.price);
    row[HC.pl] = '=' + at(HC.value) + '-' + at(HC.cost);
    row[HC.plPct] = '=IF(' + at(HC.cost) + '>0,' + at(HC.pl) + '/' + at(HC.cost) + ',"")';
    row[HC.sourceRaw] = f.source;
    // the source with its sign: ✓ a live price, ⚠ anything else (its own text stays in the hidden column for the run)
    const raw = at(HC.sourceRaw);
    // v1.1.119: "✓ Coinbase" (its time is in the hidden text) — the whole of it overflowed the table
    row[HC.source] = '=IF(' + raw + '="live","✓ live",IF(LEFT(' + raw + ',8)="Coinbase","✓ Coinbase",IF(' + raw + '="","","⚠ "&SUBSTITUTE(' + raw + ',"last known — ",""))))';   // v1.1.153: "⚠ check symbol" — the whole ran under the next panel
    row[HC.day] = '=IF(T' + r + '="","",T' + r + ')';
    // v1.1.56: each stock's change in the last session, in a hidden helper column — the "biggest moves" of the daily report
    // v1.1.134: crypto — since 12:00 AM, from Coinbase (it has no session); before, left empty
    if (isCryptoPair(p.ticker)) {
      row[DAY_CHANGE_COL] = cryptoDayChange((prices.fetched || {})[p.ticker], (prices.cryptoMidnight || {})[p.ticker]);
    } else row[DAY_CHANGE_COL] = '=IFERROR(GOOGLEFINANCE("' + priceSymbol(p.ticker) + '","changepct")/100,"")';
    // v1.1.110: the last 30 days; v1.1.134: crypto's from Coinbase's daily closes (GOOGLEFINANCE has no crypto history)
    if (isCryptoPair(p.ticker)) {
      const closes = (prices.cryptoCloses || {})[p.ticker];
      row[HC.spark] = cryptoSparkFormula(closes, closes && closes[closes.length - 1] < closes[0] ? DASH_THEME.bad : DASH_THEME.accent);
    } else row[HC.spark] = '=IFERROR(SPARKLINE(GOOGLEFINANCE("' + priceSymbol(p.ticker) + '","close",TODAY()-30,TODAY())' +
      ',{"charttype","line";"color",IF(' + at(HC.plPct) + '<0,"' + DASH_THEME.bad + '","' + DASH_THEME.accent + '");"linewidth",1.5}),"")';
    const from = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => row[a + k] === undefined ? '' : row[a + k]);
    names.push(from(HC.ticker, HC.account));
    cells.push(from(HC.weight, HC.source));
    raws.push([row[HC.sourceRaw]]);
    days.push([row[DAY_CHANGE_COL]]);
  });
  const n = h.positions.length;
  sheet.getRange(R.posFirst, HC.ticker, n, 2).setValues(names);
  sheet.getRange(R.posFirst, HC.weight, n, HC.source - HC.weight + 1).setValues(cells);
  sheet.getRange(R.posFirst, HC.sourceRaw, n, 1).setValues(raws);
  sheet.getRange(R.posFirst, DAY_CHANGE_COL, n, 1).setValues(days);
}

/**
 * v1.1.134: the value chart's vertical axis → { min, max }: a margin of a tenth of the range (at least 2% of the top)
 * around the values, rounded out to a round step (a tenth of the top's order of magnitude: 1,000 for US$24,500), never
 * below 0. The line was flat on an axis from 0. Pure.
 */
function chartAxisWindow(values) {
  const v = (values || []).map(Number).filter(x => isFinite(x));
  if (!v.length) return { min: 0, max: 1 };
  const lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
  const pad = Math.max((hi - lo) * 0.1, Math.abs(hi) * 0.02, 1);
  const step = Math.pow(10, Math.max(0, Math.floor(Math.log10(Math.max(Math.abs(hi), 1))) - 1));
  return { min: Math.max(0, Math.floor((lo - pad) / step) * step), max: Math.ceil((hi + pad) / step) * step };
}

/**
 * v1.1.82: the positions' indexes, largest market value first (Weight is market value ÷ the total, so the same order).
 * Ties keep their place; a value that isn't a number goes last. Pure.
 */
function positionOrderByValue(marketValues) {
  const value = i => { const v = Number(marketValues[i]); return isFinite(v) ? v : -1; };
  return marketValues.map((_, i) => i).sort((a, b) => value(b) - value(a) || a - b);
}

/**
 * Writes the Holdings sheet from computeHoldings() — v1.1.117: the approved mock, as Sheets allows: a teal band, the
 * warnings band, six cards, the positions, and below them, side by side, Other accounts and "Where it is" (left) and
 * Performance and the value over time (right, written by writePerformanceBlock once the returns are known). Prices stay
 * live: stocks/ETFs are GOOGLEFINANCE formulas. Every column is in HC.
 */
function buildHoldingsSheet(h, prices) {
  prices = prices || {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const HL = holdingsLayout(displaySize()), O = HL.other;   // v1.1.124
  let sheet = ss.getSheetByName(HOLDINGS_SHEET);
  if (sheet) {
    const resetAt = Date.now();   // v1.1.134: the reset's time in the log ("holdings table: 195 s" on Dec 14)
    sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns()).breakApart();
    removeSheetGroups(sheet);   // v1.1.110: the folded columns and notes of the last build (v1.1.134: where it put them)
    // v1.1.119 (reported: "Where it is" showed 2 of 4 accounts): rows a folded group hid stay hidden once the group is
    // gone — the notes of the last build were where "Where it is" is now
    sheet.showRows(1, sheet.getMaxRows());
    // v1.1.134 (reported: some position rows taller than others): a row's height outlives clear() — the heights of
    // another layout's title and card rows stayed; every row starts at the default, the build sets its own
    sheet.setRowHeights(1, sheet.getMaxRows(), 21);
    clearSheetLeftovers(sheet);   // v1.1.131–132: clear() leaves notes and the borders of the other size's cards
    sheet.clear();
    sheet.clearFormats();
    Logger.log('⏱ Holdings › reset: ' + Math.round((Date.now() - resetAt) / 1000) + ' s');
    resetNumberFormats(sheet);   // v1.1.122: an old build's ';;;' can outlive clear()
    sheet.setConditionalFormatRules([]);
    sheet.getCharts().forEach(c => sheet.removeChart(c));   // sheet.clear() keeps embedded charts
    if (sheet.showColumns) sheet.showColumns(1, sheet.getMaxColumns());   // v1.1.117: the hidden helpers moved
  } else sheet = ss.insertSheet(HOLDINGS_SHEET);
  ensureColumnCapacity(sheet, HL.margin);
  const T = DASH_THEME, border = SpreadsheetApp.BorderStyle, usd = '"US$"#,##0.00', usd0 = '"US$"#,##0', year = new Date().getFullYear();
  const L = columnLetter;
  const nPos = Math.max(h.positions.length, 1), nCash = h.cash.length, nVal = Math.max(h.valuations.length, 1);
  const brokers = h.positions.concat(h.cash).map(x => x.account).filter((a, i, all) => all.indexOf(a) === i);   // v1.1.164
  const R = { kpiLabel: 4, kpiValue: 5, kpiNote: 6, posHead: 8, posCols: 9, posFirst: 10 };
  R.posLast = R.posFirst + nPos - 1; R.cashFirst = R.posLast + 1; R.posTotal = R.cashFirst + nCash;
  R.lower = R.posTotal + 2;                                            // the two columns below the positions
  R.valHead = HL.wide ? R.posHead : R.lower;                           // v1.1.124: wide — at the top of the right panel
  R.valCols = R.valHead + 1; R.brokerFirst = R.valCols + 1; R.valFirst = R.brokerFirst + brokers.length; R.valLast = R.valFirst + nVal - 1;
  R.grand = R.valLast + 1;
  const saved = h.savings || [];   // v1.1.165: the savings accounts, under the total of what is invested
  R.savHead = R.grand + 2; R.savFirst = R.savHead + 2; R.savSum = R.savFirst + saved.length;
  R.savTotal = R.savSum + 2;   // v1.1.170: on its own, a row below the table
  const accountsEnd = saved.length ? R.savTotal : R.grand;
  if (HL.wide) { R.lower = accountsEnd + 2; R.whereHead = null; R.bottom = Math.max(R.posTotal, accountsEnd); }   // Performance under it
  else { R.whereHead = accountsEnd + 2; R.bottom = accountsEnd; }
  ensureRowCapacity(sheet, Math.max(R.lower, R.whereHead || 0) + 60);

  // v1.1.121: noteCols — a long note gets more columns (the Positions one was cut on the left)
  const section = (row, c1, c2, text, note, noteCols) => {
    const nc = note ? (noteCols || 2) : 0;
    sheet.getRange(row, c1, 1, c2 - c1 + 1).setBackground(T.panel).setBorder(null, null, true, null, null, null, T.line, border.SOLID);
    sheet.getRange(row, c1, 1, c2 - c1 + 1 - nc).merge().setValue(text).setFontWeight('bold').setFontSize(11).setFontColor(HOLDINGS_TEAL);
    if (note) sheet.getRange(row, c2 - nc + 1, 1, nc).merge().setValue(note).setFontSize(8).setFontColor(T.muted).setHorizontalAlignment('right');
    sheet.setRowHeight(row, 28);
  };
  const tableHead = (row, cells) => cells.forEach(([c, text, n, align]) => {
    const range = sheet.getRange(row, c, 1, n || 1);
    if ((n || 1) > 1) range.merge();
    range.setValue(text).setFontWeight('bold').setFontSize(8).setFontColor(T.muted).setBackground(T.soft)
      .setBorder(null, null, true, null, null, null, T.line, border.SOLID).setHorizontalAlignment(align || 'left');
  });
  const stripe = (row, c1, rows, cols) => sheet.getRange(row, c1, rows, cols).setBackgrounds(
    Array.from({ length: rows }, (_, i) => new Array(cols).fill(i % 2 ? T.stripe : '#FFFFFF')));
  const totalRow = (row, c1, cols) => sheet.getRange(row, c1, 1, cols).setFontWeight('bold').setBackground('#E3EEF0')
    .setBorder(true, null, null, null, null, null, HOLDINGS_TEAL, border.SOLID);

  // ---- the page: grey; every block paints itself white (as the Dashboard, v1.1.113)
  sheet.getRange(1, 1, Math.max(R.lower, R.whereHead || 0) + 40, HL.margin).setFontFamily('Roboto').setFontSize(10).setVerticalAlignment('middle').setBackground(T.page);
  Object.keys(HL.widths).forEach(c => sheet.setColumnWidth(Number(c), HL.widths[c]));

  // ---- 1-2 the band: what is in it, and when
  const accounts = [];
  h.positions.concat(h.cash).concat(h.valuations).forEach(x => { if (accounts.indexOf(x.account) === -1) accounts.push(x.account); });
  const lastStatement = h.valuations.map(v => v.day).sort().pop();
  const shortDay = k => { const p = String(k).split('-').map(Number); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][p[1] - 1] + ' ' + p[2]; };
  sheet.setRowHeight(1, 44);
  sheet.setRowHeight(2, 22);
  sheet.getRange(1, 1, 2, HL.margin).setBackground(HOLDINGS_TEAL);
  sheet.getRange(1, 2, 1, 6).merge().setValue('📈  Holdings').setFontSize(20).setFontWeight('bold').setFontColor('#FFFFFF');
  const accountsAt = HL.wide ? HL.perf.c1 : HC.price;   // v1.1.124: wide — over the right panel, not across R:W
  sheet.getRange(1, accountsAt, 1, HL.last - accountsAt + 1).merge()
    .setValue(accounts.join(' · ') + (lastStatement ? '  —  statements ' + shortDay(lastStatement) : ''))
    .setFontSize(9).setFontWeight('bold').setFontColor('#FFFFFF').setHorizontalAlignment('right');
  sheet.getRange(2, 2, 1, HC.source - 1).merge().setValue('All accounts  ·  US$' + (Number(h.usdRate) > 0 ? ' (RD$ at ' + Number(h.usdRate).toFixed(2) + ')' : '') +
    '  ·  stocks and ETFs from GOOGLEFINANCE, crypto from Coinbase  ·  built ' +
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm')).setFontColor('#BFE3E0');

  // v1.1.115 (reported: "Value (US$)" empty): the rate by its name, or — if the name is broken — the rate this build read
  const RATE = 'IFERROR(1*RATE_USD,' + (Number(h.usdRate) > 0 ? Number(h.usdRate) : '""') + ')';
  // ---- 4-6 six cards, never on a folded column (v1.1.115): B:C · D:E · I:J · K:L · M:N · O:P
  // v1.1.110: TODAY from each position's change of the day (the hidden column T: changepct, so value × c / (1 + c))
  const col = c => L(c) + R.posFirst + ':' + L(c) + R.posLast;
  const dayUsd = 'SUMPRODUCT(' + col(HC.value) + ',IFERROR(' + col(DAY_CHANGE_COL) + '/(1+' + col(DAY_CHANGE_COL) + '),0))';
  const at = (c, r) => L(c) + r;
  // v1.1.124: where each card is — FHD B:C · D:E · I:J · K:L · M:N · O:P; wide B:C · D:E · F:G · H:I, realized J:K, L:N, cash
  // O:P, and over the right panel dividends X:Y, the day's movers Z:AA and where it is AB:AC (v1.1.154)
  const kc = HL.wide ? [[2, 2], [4, 2], [6, 2], [8, 2], [12, 3], [24, 2]] : [[2, 2], [4, 2], [HC.qty, 2], [HC.value, 2], [HC.pl, 2], [HC.spark, 2]];
  // v1.1.154 (requested): what the year's sales gained — out of Unrealized P/L, and shown nowhere. A sale before the
  // account's Snapshot counts too (v1.1.155) unless its cost can't be worked back: counted apart and said. FHD has no room for a card: in Unrealized's note.
  const sales = h.totals.salesYtd, early = h.totals.salesBeforeSnapshotYtd, gained = h.totals.realizedYtd, plural = n => n + ' sale' + (n === 1 ? '' : 's');
  const realizedText = (gained < -0.5 ? '−' : gained >= 0.5 ? '+' : '') + 'US$' + Math.abs(Math.round(gained)).toLocaleString('en-US');
  const late = (key, empty) => { const cell = '$' + at(HC.returnNum, '$' + HOLDINGS_LATE[key]); return '=IF(' + cell + '="","' + empty + '",' + cell + ')'; };
  const hasStocks = h.positions.some(p => !isCryptoPair(p.ticker));   // v1.1.168
  const kpis = [
    { c: 2, w: 2, label: 'PORTFOLIO VALUE', value: '=' + at(O.usd, R.grand) + '', fmt: usd0,
      note: '=IFERROR("RD$"&TEXT(' + at(O.usd, R.grand) + '*' + RATE + ',"#,##0")&" · ' +
        // v1.1.166 (requested): the savings beside it, never in the figure — it is what the returns are measured on
        (saved.length ? 'US$"&TEXT(' + at(O.usd, R.savTotal) + ',"#,##0")&" w/ savings' : 'DOP-equivalent') + '","")' },
    { c: 4, w: 2, label: sessionLabel(hasStocks, 'TODAY', 'LAST SESSION', 'DAY CHANGE'), value: h.positions.length ? '=IFERROR(' + dayUsd + ',"")' : '—', fmt: '"▲ US$"#,##0;"▼ US$"#,##0;"US$"0',
      note: h.positions.length ? '=IFERROR(TEXT(' + dayUsd + '/(' + at(HC.value, R.posTotal) + '-' + dayUsd + '),"+0.00%;-0.00%")&" on positions","")' : 'No positions' },
    { c: HC.qty, w: 2, label: 'INVESTED (COST)', value: '=' + at(HC.cost, R.posTotal), fmt: usd0, note: 'positions + cash, from the ledger' },
    { c: HC.value, w: 2, label: 'UNREALIZED P/L', value: '=' + at(HC.pl, R.posTotal), fmt: '"▲ US$"#,##0;"▼ US$"#,##0',
      note: '=IFERROR(TEXT(' + at(HC.plPct, R.posTotal) + ',"+0.0%;-0.0%")&" on cost' + (!HL.wide && sales ? ' · ' + year + ' realized ' + realizedText : '') + '","")' },
    { c: HC.pl, w: 2, label: 'RETURN SINCE START', value: late('returnValue', '—'), fmt: '"▲ "0.0%;"▼ "0.0%;0.0%', note: late('returnNote', 'deposits left out · Modified Dietz') },
    { c: HC.spark, w: 2, label: year + ' · DIVIDENDS', value: h.totals.dividendsYtd, fmt: usd,
      // v1.1.121: whole numbers — the cents ran past the card
      note: 'fees US$' + h.totals.feesYtd.toFixed(2) + ' · deposits RD$' + Math.round(h.totals.contributionsYtd.DOP).toLocaleString('en-US') +
        (h.totals.contributionsYtd.USD ? ' + US$' + Math.round(h.totals.contributionsYtd.USD).toLocaleString('en-US') : '') }
  ];
  kpis.forEach((k, i) => { k.c = kc[i][0]; k.w = kc[i][1]; });
  if (HL.wide) {
    const tick = col(HC.ticker), move = col(DAY_CHANGE_COL), sign = '"▲ 0.0%;▼ 0.0%;0.0%"';
    const pick = fn => 'INDEX(' + tick + ',MATCH(' + fn + '(' + move + '),' + move + ',0))&"  "&TEXT(' + fn + '(' + move + '),' + sign + ')';
    kpis.push({ c: 10, w: 2, label: year + ' · REALIZED P/L', value: sales ? gained : '—', fmt: '"▲ US$"#,##0;"▼ US$"#,##0;"US$"0',
      note: (sales ? plural(sales) : 'no sales') + (early ? ' · ' + early + ' with no known cost' : '') });
    kpis.push({ c: 15, w: 2, label: 'CASH', value: nCash ? '=SUM(' + at(HC.value, R.cashFirst) + ':' + at(HC.value, R.posTotal - 1) + ')' : 0, fmt: usd0,
      note: nCash ? h.cash.map(c => c.account + ' US$' + Math.round(c.amount).toLocaleString('en-US')).join(' · ') : 'no cash in the ledger' });
    kpis.push({ c: 26, w: 2, label: sessionLabel(hasStocks, 'TODAY\'S MOVERS', 'MOVERS', 'MOVERS'), value: h.positions.length ? '=IFERROR(' + pick('MAX') + ',"—")' : '—', fmt: '@',
      note: h.positions.length ? '=IFERROR("worst: "&' + pick('MIN') + ',"")' : '' });
    kpis.push({ c: 28, w: 2, label: 'WHERE IT IS', value: late('whereValue', '—'), fmt: '@', note: late('whereNote', 'by account, after the refresh') });
  }
  sheet.setRowHeight(R.kpiLabel, 22); sheet.setRowHeight(R.kpiValue, 38); sheet.setRowHeight(R.kpiNote, 22);
  // v1.1.159 (reported: grey lines inside two cards, gone on reloading the tab, back as the prices change): the browser misplaces
  // a merged card's side borders, so the cards have none. Their background tells them apart: white and a light teal in turns
  const shade = {};
  [c => c < HC.sourceRaw, c => c > HC.returnNum].forEach(side => kpis.map(k => k.c).filter(side).sort((a, b) => a - b)
    .forEach((c, i) => { shade[c] = i % 2 ? HOLDINGS_CARD_TINT : T.panel; }));
  sheet.getRange(R.kpiLabel, 1, 3, HL.margin).setBorder(false, false, false, false, false, false);
  kpis.forEach(k => {
    const block = sheet.getRange(R.kpiLabel, k.c, 3, k.w);
    block.mergeAcross();
    block.setBackground(shade[k.c]).setHorizontalAlignment('center');   // v1.1.157 (requested): centered
    sheet.getRange(R.kpiLabel, k.c, 1, k.w).setBorder(true, null, null, null, null, null, HOLDINGS_TEAL, border.SOLID_THICK);
    sheet.getRange(R.kpiLabel, k.c).setValue(k.label).setFontSize(8).setFontWeight('bold').setFontColor(T.muted);
    // v1.1.119 (reported: "US$12,345.6…" cut): whole dollars, 18 pt
    sheet.getRange(R.kpiValue, k.c).setValue(k.value).setFontSize(18).setFontWeight('bold').setFontColor('#202124').setNumberFormat(k.fmt);
    sheet.getRange(R.kpiNote, k.c).setValue(k.note).setFontSize(8).setFontColor(T.muted);
  });
  if (HL.wide) [26, 28].forEach(c => sheet.getRange(R.kpiValue, c).setFontSize(14));   // the day's movers and "where it is": longer texts
  sheet.setRowHeight(7, 10);

  // ---- positions
  section(R.posHead, HC.ticker, HC.source, '📊  Positions', HL.wide ? 'every column open  ·  30 days: the close of each day' :
    'avg cost · cost basis · dividends: + above the columns', 4);
  tableHead(R.posCols, [[HC.ticker, 'Ticker'], [HC.account, 'Account'], [HC.weightBar, 'Weight', 2], [HC.avg, 'Avg cost', 1, 'right'],
    [HC.cost, 'Cost basis', 1, 'right'], [HC.div, 'Dividends', 1, 'right'], [HC.qty, 'Shares', 1, 'right'], [HC.price, 'Price', 1, 'right'],
    [HC.value, 'Market value', 1, 'right'], [HC.day, 'Day', 1, 'right'], [HC.pl, 'Unrealized P/L', 1, 'right'], [HC.plPct, 'P/L %', 1, 'right'],
    [HC.spark, '30 days'], [HC.source, 'Price']]);
  sheet.getRange(1, DAY_CHANGE_COL, sheet.getMaxRows(), 1).clearContent();
  writeHoldingPositions(sheet, h, prices, R);
  h.cash.forEach((c, i) => {
    const r = R.cashFirst + i;
    sheet.getRange(r, HC.ticker, 1, 2).setValues([['Cash' + (c.estimated ? ' (≈)' : ''), c.account]]);
    sheet.getRange(r, HC.cost).setValue(c.amount);
    sheet.getRange(r, HC.value).setValue(c.amount);
    sheet.getRange(r, HC.weight).setFormula('=IF($' + L(HC.value) + '$' + R.posTotal + '>0,' + at(HC.value, r) + '/$' + L(HC.value) + '$' + R.posTotal + ',"")');
    sheet.getRange(r, HC.source).setValue(c.estimated ? 'DOP deposits at the Dashboard rate' : 'ledger');
  });
  const nRows = R.posTotal - R.posFirst + 1, body = R.posTotal - R.posFirst;
  // the weight as a bar, against the largest
  sheet.getRange(R.posFirst, HC.weightBar, body, 1).setFormulas(Array.from({ length: body }, (_, i) =>
    ['=SPARKLINE(' + at(HC.weight, R.posFirst + i) + ',{"charttype","bar";"max",MAX(' + col(HC.weight).replace(/\d+$/, String(R.posTotal - 1)) +
      ');"color1","#5B9BD5"})']));
  stripe(R.posFirst, HC.ticker, body, HC.source - 1);
  const sum = c => '=SUM(' + at(c, R.posFirst) + ':' + at(c, R.posTotal - 1) + ')';
  sheet.getRange(R.posTotal, HC.ticker, 1, 2).merge().setValue('TOTAL · ' + h.positions.length + ' position' + (h.positions.length === 1 ? '' : 's') +
    (nCash ? ' + cash' : ''));
  sheet.getRange(R.posTotal, HC.cost).setFormula(sum(HC.cost));
  sheet.getRange(R.posTotal, HC.div).setFormula(sum(HC.div));
  sheet.getRange(R.posTotal, HC.value).setFormula(sum(HC.value));
  sheet.getRange(R.posTotal, HC.pl).setFormula(sum(HC.pl));
  sheet.getRange(R.posTotal, HC.plPct).setFormula('=IF(' + at(HC.cost, R.posTotal) + '>0,' + at(HC.pl, R.posTotal) + '/' + at(HC.cost, R.posTotal) + ',"")');
  if (h.positions.length) sheet.getRange(R.posTotal, HC.day).setFormula('=IFERROR(' + dayUsd + '/(' + at(HC.value, R.posTotal) + '-' + dayUsd + '),"")');
  totalRow(R.posTotal, HC.ticker, HC.source - 1);
  const rows = c => sheet.getRange(R.posFirst, c, nRows, 1);
  sheet.getRange(R.posFirst, HC.ticker, body, 1).setFontWeight('bold').setFontColor('#202124');
  sheet.getRange(R.posFirst, HC.account, body, 1).setFontSize(9).setFontColor(T.muted);
  rows(HC.qty).setNumberFormat('#,##0.#####');
  [HC.avg, HC.price].forEach(c => rows(c).setNumberFormat(USD_PRICE_FORMAT));
  [HC.cost, HC.div, HC.value].forEach(c => rows(c).setNumberFormat(usd));
  rows(HC.pl).setNumberFormat('"+US$"#,##0.00;"−US$"#,##0.00;"US$"0.00');
  rows(HC.plPct).setNumberFormat('"▲ "0.0%;"▼ "0.0%;0.0%');
  rows(HC.day).setNumberFormat('"▲ "0.00%;"▼ "0.00%;0.00%');
  rows(HC.weight).setNumberFormat('0%');
  sheet.getRange(R.posFirst, HC.avg, nRows, HC.plPct - HC.avg + 1).setHorizontalAlignment('right');
  rows(HC.source).setFontSize(9);
  sheet.hideColumns(HC.sourceRaw, 2);   // the source's text, an account's currency
  if (h.positions.length) sheet.hideColumns(DAY_CHANGE_COL);

  // ---- left, below: every account (the brokers, then the ones kept by their balance), TOTAL INVESTED
  // v1.1.124: its columns from the layout (O) — FHD under the positions, B:J; wide at the top of the right panel, X:AC
  section(R.valHead, O.c1, O.c2, '🏦  Accounts', 'live, or their last statement');
  // v1.1.119 (reported: "Units × uni…" cut — E is narrow while F:H are folded): no currency column (the value says RD$
  // or US$; the currency itself hidden in S), units × unit price · as of across E:I
  tableHead(R.valCols, [[O.acct, 'Account', O.acctN], [O.value, 'Value', 1, 'right'], [O.units, 'Units × unit price  ·  as of', O.unitsN], [O.usd, 'US$', 1, 'right']]);
  const dayDate = k => { const p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
  // v1.1.164 (reported: HAPI's amount in RD$ was nowhere, and the total counted accounts not listed): the brokers first, each
  // the sum of its positions and cash
  const ofAccount = c => '$' + L(c) + '$' + R.posFirst + ':$' + L(c) + '$' + (R.posTotal - 1);
  brokers.forEach((a, i) => {
    const r = R.brokerFirst + i, name = sheet.getRange(r, O.acct, 1, O.acctN);
    const held = h.positions.filter(p => p.account === a).length, cash = h.cash.some(c => c.account === a);
    (O.acctN > 1 ? name.merge() : name).setValue(a).setFontWeight('bold');
    sheet.getRange(r, O.value).setFormula('=IFERROR(' + at(O.usd, r) + '*' + RATE + ',"")').setNumberFormat('"RD$"#,##0');
    sheet.getRange(r, O.units, 1, O.unitsN).merge().setValue((held ? held + ' position' + (held === 1 ? '' : 's') + (cash ? ' + cash' : '') : 'cash') + '  ·  live')
      .setFontSize(9).setFontColor(T.muted);
    sheet.getRange(r, O.usd).setFormula('=SUMIF(' + ofAccount(HC.account) + ',"' + a.replace(/"/g, '""') + '",' + ofAccount(HC.value) + ')').setNumberFormat('"US$"#,##0');
  });
  if (h.valuations.length) {
    h.valuations.forEach((v, i) => {
      const r = R.valFirst + i;
      const name = sheet.getRange(r, O.acct, 1, O.acctN);
      (O.acctN > 1 ? name.merge() : name).setValue(v.account).setFontWeight('bold');
      sheet.getRange(r, O.value).setValue(v.value)
        .setNumberFormat((v.currency === 'DOP' ? '"RD$"' : '"US$"') + '#,##0');
      sheet.getRange(r, O.units, 1, O.unitsN).merge().setValue(v.units && v.unitPrice ? (+Number(v.units).toFixed(4)).toLocaleString('en-US') + ' × ' +
        Number(v.unitPrice).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '  ·  ' + shortDay(v.day) : '—  ·  ' + shortDay(v.day))
        .setFontSize(9).setFontColor(T.muted);
      sheet.getRange(r, HC.currency).setValue(v.currency);
      sheet.getRange(r, O.usd).setFormula('=IF(' + at(HC.currency, r) + '="DOP",IFERROR(' + at(O.value, r) + '/' + RATE + ',""),' + at(O.value, r) + ')')
        .setNumberFormat('"US$"#,##0');
      sheet.getRange(r, O.date).setValue(dayDate(v.day)).setNumberFormat('yyyy-mm-dd');   // v1.1.34: the date as a date (hidden)
    });
  } else {
    sheet.getRange(R.valFirst, O.c1, 1, O.c2 - O.c1 + 1).merge().setValue('Add a balance: 📊 Tracker › ➕ Add Balance or Deposit').setFontColor(T.muted);
  }
  stripe(R.brokerFirst, O.c1, brokers.length + nVal, O.c2 - O.c1 + 1);
  // TOTAL INVESTED: the positions and these accounts, in US$ and RD$
  const grandName = sheet.getRange(R.grand, O.acct, 1, O.acctN);
  (O.acctN > 1 ? grandName.merge() : grandName).setValue('TOTAL INVESTED');
  sheet.getRange(R.grand, O.value).setFormula('=IFERROR(' + at(O.usd, R.grand) + '*' + RATE + ',"")').setNumberFormat('"RD$"#,##0');
  sheet.getRange(R.grand, O.usd).setFormula('=' + at(HC.value, R.posTotal) + '+SUM(' + at(O.usd, R.valFirst) + ':' + at(O.usd, R.valLast) + ')')
    .setNumberFormat('"US$"#,##0');
  totalRow(R.grand, O.c1, O.c2 - O.c1 + 1);

  // ---- v1.1.165 (requested): savings accounts — their last balance, its day and the minimum to keep; in no return and no total above
  if (saved.length) {
    section(R.savHead, O.c1, O.c2, '💵  Savings', 'not in the returns');
    if (HL.wide) sheet.setRowHeight(R.savHead, 21);   // it shares its row with a position (v1.1.134)
    tableHead(R.savHead + 1, [[O.acct, 'Account', O.acctN], [O.value, 'Balance', 1, 'right'], [O.units, 'Minimum  ·  as of', O.unitsN], [O.usd, 'US$', 1, 'right']]);
    stripe(R.savFirst, O.c1, saved.length, O.c2 - O.c1 + 1);
    saved.forEach((v, i) => {
      const r = R.savFirst + i, name = sheet.getRange(r, O.acct, 1, O.acctN), usdAt = at(O.usd, r), min = Number(v.minimum) || 0;
      (O.acctN > 1 ? name.merge() : name).setValue(v.account).setFontWeight('bold');
      sheet.getRange(r, O.value).setValue(v.value).setNumberFormat((v.currency === 'DOP' ? '"RD$"' : '"US$"') + '#,##0');
      const status = sheet.getRange(r, O.units, 1, O.unitsN).merge().setFontSize(9).setFontColor(T.muted);
      if (min > 0) {
        status.setFormula('=IF(' + usdAt + '<' + (min - 0.5) + ',"⚠ US$"&TEXT(' + min + '-' + usdAt + ',"#,##0")&" short","✓ min. US$' +
          Math.round(min).toLocaleString('en-US') + '")&"  ·  ' + shortDay(v.day) + '"');
      } else status.setValue(shortDay(v.day));
      sheet.getRange(r, O.usd).setFormula(v.currency === 'DOP' ? '=IFERROR(' + at(O.value, r) + '/' + RATE + ',"")' : '=' + at(O.value, r)).setNumberFormat('"US$"#,##0');
    });
    // v1.1.170 (reported: INVESTED + SAVINGS read as the table's own total): the table closes with its total, and the sum with
    // the investments goes apart, past an empty row
    const line = (row, text, usdFormula) => {
      const name = sheet.getRange(row, O.acct, 1, O.acctN);
      (O.acctN > 1 ? name.merge() : name).setValue(text);
      sheet.getRange(row, O.value).setFormula('=IFERROR(' + at(O.usd, row) + '*' + RATE + ',"")').setNumberFormat('"RD$"#,##0');
      sheet.getRange(row, O.usd).setFormula(usdFormula).setNumberFormat('"US$"#,##0');
      totalRow(row, O.c1, O.c2 - O.c1 + 1);
    };
    line(R.savSum, 'TOTAL SAVINGS', '=SUM(' + at(O.usd, R.savFirst) + ':' + at(O.usd, R.savSum - 1) + ')');
    line(R.savTotal, 'INVESTED + SAVINGS', '=' + at(O.usd, R.grand) + '+' + at(O.usd, R.savSum));
    // v1.1.171 (requested): the total of everything, in the title band's colors — not one more table's total. The row keeps its
    // height: at 2K / 4K it can share it with a position
    sheet.getRange(R.savTotal, O.c1, 1, O.c2 - O.c1 + 1).setBackground(HOLDINGS_TEAL).setFontColor('#FFFFFF').setFontSize(11)
      .setBorder(false, null, null, null, null, null);
  }

  // ---- the conditional looks: P/L and day colours, the price's sign
  const rule = () => SpreadsheetApp.newConditionalFormatRule();
  sheet.setConditionalFormatRules([
    rule().whenNumberGreaterThan(0).setFontColor(T.good).setRanges([rows(HC.pl), rows(HC.plPct), rows(HC.day)]).build(),
    rule().whenNumberLessThan(0).setFontColor(T.bad).setRanges([rows(HC.pl), rows(HC.plPct), rows(HC.day)]).build(),
    rule().whenTextStartsWith('✓').setFontColor('#2E7D32').setRanges([rows(HC.source)]).build(),
    rule().whenTextStartsWith('⚠').setFontColor('#B45309').setRanges([rows(HC.source)]).build()
  ].concat(saved.length ? [rule().whenTextStartsWith('⚠').setFontColor('#B45309').setRanges([sheet.getRange(R.savFirst, O.units, saved.length, 1)]).build()] : [])
    .concat(HL.wide ? [   // v1.1.124: the day's movers card
    rule().whenTextContains('▲').setFontColor(T.good).setRanges([sheet.getRange(R.kpiValue, 26)]).build(),
    rule().whenTextContains('▼').setFontColor(T.bad).setRanges([sheet.getRange(R.kpiValue, 26)]).build()] : []));

  // ---- folded: avg cost, cost basis and dividends (F:H) — v1.1.124: open in the wide layout
  if (!HL.wide) {
    sheet.setColumnGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE);
    sheet.getRange(1, HC.avg, 1, 3).shiftColumnGroupDepth(1);
    rememberSheetGroup(sheet, 'cols', HC.avg, HC.avg + 2);   // v1.1.134
    const g = sheet.getColumnGroup(HC.avg, 1);
    if (g) g.collapse();
  }
  holdingsBannerTail = HL.wide ? { c1: HL.perf.c1, n: HL.perf.c2 - HL.perf.c1 + 1 } : null;
  // the warnings in the band at the top (row 3); the notes go under the tables, once Performance is written
  setHoldingsBanner(sheet, h.warnings);
  sheet.setFrozenRows(2);
  sheet.setHiddenGridlines(true);
  sheet.setTabColor(TAB_COLORS[HOLDINGS_SHEET]);
  R.notesEnd = R.whereHead;   // where the lower blocks start (Performance at the right, "Where it is" at the left)
  return { sheet: sheet, rows: R, layout: HL };
}

/** v1.1.117: the notes and every warning, folded under the tables (the band at the top shows the first). */
function writeHoldingsNotes(sheet, warnings, row) {
  const T = DASH_THEME;
  const notes = ['Notes — how positions are computed' + ((warnings || []).length ? ', and the warnings (' + warnings.length + ')' : '') + '   (+ at the left)',
    'Positions start from each account\'s latest Snapshot and add the movements after that day. ' +
    'Funds and pensions: 📊 Tracker › ➕ Add Balance or Deposit. This sheet is rebuilt on every refresh — edit the ledger, not this.']
    .concat((warnings || []).map(w => '⚠️ ' + w));
  ensureRowCapacity(sheet, row + notes.length + 2);
  sheet.getRange(row, HC.ticker, 1, HC.source - 1).merge().setValue(notes[0]).setFontWeight('bold').setFontColor(HOLDINGS_TEAL).setBackground(T.panel);
  sheet.getRange(row + 1, HC.ticker, notes.length - 1, 1).setValues(notes.slice(1).map(n => [n])).setFontSize(8).setFontColor(T.muted);
  sheet.setRowGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE);
  sheet.getRange(row + 1, 1, notes.length - 1, 1).shiftRowGroupDepth(1);
  rememberSheetGroup(sheet, 'rows', row + 1, row + notes.length - 1);   // v1.1.134
  const group = sheet.getRowGroup(row + 1, 1);
  if (group) group.collapse();
  return row + notes.length - 1;
}


/** v1.1.110: the warnings band at the top of Holdings (row 3): the first one, and how many more are below. */
const HOLDINGS_BANNER_ROW = 3;
function setHoldingsBanner(sheet, warnings) {
  holdingsBannerShown = (warnings || []).slice();
  const band = sheet.getRange(HOLDINGS_BANNER_ROW, 2, 1, 15);   // v1.1.117: B:P
  band.merge();
  const tail = holdingsBannerTail ? sheet.getRange(HOLDINGS_BANNER_ROW, holdingsBannerTail.c1, 1, holdingsBannerTail.n) : null;
  sheet.getRange(HOLDINGS_BANNER_ROW, 2).setNote('');
  if (!(warnings || []).length) {
    band.setValue('').setBackground(DASH_THEME.page); if (tail) tail.setBackground(DASH_THEME.page);   // v1.1.156: it was white
    sheet.setRowHeight(HOLDINGS_BANNER_ROW, 10); return;
  }
  if (tail) tail.setBackground('#FFF4E0');   // v1.1.124: wide — the band goes on over the right panel
  band.setValue('⚠️  ' + warnings[0] + (warnings.length > 1 ? '   (+' + (warnings.length - 1) + ' more under the tables)' : ''))
    .setBackground('#FFF4E0').setFontColor('#7A4F00').setFontSize(9).setWrap(true);
  sheet.getRange(HOLDINGS_BANNER_ROW, 2).setNote(warnings.join('\n\n'));
  sheet.setRowHeight(HOLDINGS_BANNER_ROW, 30);
}
let holdingsBannerShown = [];   // what the band shows in this execution (the Performance block adds its own after)
function addHoldingsBanner(sheet, more) {
  setHoldingsBanner(sheet, holdingsBannerShown.concat(more || []));
}

function styleLedgerSheet(sheet) {
  styleHeader(sheet, LEDGER_HEADERS.length);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, LG.DATE + 1, rows, 1).setNumberFormat('yyyy-MM-dd').setHorizontalAlignment('center');
  sheet.getRange(2, LG.ACCOUNT + 1, rows, 1).setFontWeight('bold').setFontColor(DASH_THEME.navy);
  sheet.getRange(2, LG.TICKER + 1, rows, 1).setFontWeight('bold').setHorizontalAlignment('center');
  sheet.getRange(2, LG.QTY + 1, rows, 1).setNumberFormat('#,##0.00000###');
  sheet.getRange(2, LG.PRICE + 1, rows, 1).setNumberFormat('#,##0.00######');   // up to 8 decimals (SHIB-sized prices)
  sheet.getRange(2, LG.AMOUNT + 1, rows, 2).setNumberFormat('#,##0.00');
  sheet.getRange(2, LG.CURRENCY + 1, rows, 2).setHorizontalAlignment('center');
  sheet.getRange(2, LG.NOTES + 1, rows, 1).setFontColor('#6B7280');
  sheet.getRange(2, LG.TYPE + 1, rows, 1).setHorizontalAlignment('center').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(LEDGER_TYPES, true).setAllowInvalid(false).build());
  const colours = { Buy: ['#E8F5E9', '#2E7D32'], Sell: ['#FDECEC', '#B91C1C'], Dividend: ['#F3E8FF', '#7E22CE'],
    Deposit: ['#EAF1FE', '#1D4ED8'], Withdrawal: ['#FFF4E5', '#B45309'], Fee: ['#F3F4F6', '#4B5563'],
    Snapshot: ['#E0F2F1', '#00695C'], Valuation: ['#FEF9C3', '#854D0E'], Notice: ['#EEF2F7', '#475569'],
    Split: ['#FCE7F3', '#9D174D'] };
  const sources = { email: ['#EAF1FE', '#1D4ED8'], bank: ['#E0F2F1', '#00695C'], manual: ['#F3F4F6', '#4B5563'] };
  const typeCol = sheet.getRange(2, LG.TYPE + 1, rows, 1), sourceCol = sheet.getRange(2, LG.SOURCE + 1, rows, 1);
  const rules = Object.keys(colours).map(t => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(t)
    .setBackground(colours[t][0]).setFontColor(colours[t][1]).setRanges([typeCol]).build())
    .concat(Object.keys(sources).map(s => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(s)
      .setBackground(sources[s][0]).setFontColor(sources[s][1]).setRanges([sourceCol]).build()));
  rules.unshift(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($A2="",$B2<>"")')   // v1.1.43: no date
    .setBackground(SHEET_THEME.problem).setRanges([sheet.getRange(2, 1, rows, 1)]).build());
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($A2<>"",ISEVEN(ROW()))')
    .setBackground(SHEET_THEME.stripe).setRanges([sheet.getRange(2, 1, rows, LEDGER_HEADERS.length)]).build());
  sheet.setConditionalFormatRules(rules);
  [95, 150, 95, 80, 115, 115, 110, 70, 75, 75, 280].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
}

/** v1.1.34: Portfolio History — day bands, TOTAL rows stand out, number formats. */
function styleHistorySheet(sheet) {
  styleHeader(sheet, HISTORY_HEADERS.length);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 1, rows, 1).setNumberFormat('yyyy-MM-dd').setHorizontalAlignment('center');
  sheet.getRange(2, 3, rows, 1).setFontWeight('bold').setHorizontalAlignment('center');
  sheet.getRange(2, 4, rows, 1).setNumberFormat('#,##0.00000###');
  sheet.getRange(2, 5, rows, 1).setNumberFormat(USD_PRICE_FORMAT);
  sheet.getRange(2, 6, rows, 1).setNumberFormat('"US$"#,##0.00');
  const all = sheet.getRange(2, 1, rows, HISTORY_HEADERS.length);
  sheet.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$B2="' + HISTORY_TOTAL + '"')
      .setBackground(DASH_THEME.total).setFontColor(DASH_THEME.navy).setBold(true).setRanges([all]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($A2<>"",ISEVEN(INT($A2)))')   // alternate by day
      .setBackground(HISTORY_DAY_BAND).setRanges([all]).build()]);   // v1.1.39: the row stripe was too faint to see days
  [95, 150, 90, 120, 120, 130].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
}

/** v1.1.34: Investment Accounts — kind chips, readable notes. */
function styleAccountsSheet(sheet) {
  styleHeader(sheet, ACCOUNTS_HEADERS.length);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 1, rows, 1).setFontWeight('bold').setFontColor(DASH_THEME.navy);
  sheet.getRange(2, 2, rows, 1).setHorizontalAlignment('center');
  sheet.getRange(2, 4, rows, 1).setWrap(true).setFontSize(9).setFontColor('#6B7280');
  const kinds = { Broker: ['#EAF1FE', '#1D4ED8'], Fund: ['#FEF9C3', '#854D0E'], Pension: ['#F3E8FF', '#7E22CE'], Savings: ['#E8F5E9', '#2E7D32'], Other: ['#F3F4F6', '#4B5563'] };
  sheet.setConditionalFormatRules(Object.keys(kinds).map(k => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(k)
    .setBackground(kinds[k][0]).setFontColor(kinds[k][1]).setRanges([sheet.getRange(2, 2, rows, 1)]).build()));
  sheet.getRange(2, 5, rows, 1).setNumberFormat('"US$"#,##0');   // v1.1.165
  [170, 90, 150, 460, 120].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
}

/** The investments part of a run: broker emails → ledger, bank deposits → ledger, Holdings rebuilt. */
function runInvestmentsStep(range, opts) {
  opts = opts || {};
  const timeLap = lapTimer('investments');
  const ledgerSheet = getOrCreateLedgerSheet();
  const ledgerValues = ledgerSheet.getDataRange().getValues();
  const ledgerIds = new Set(ledgerValues.slice(1).map(r => String(r[LG.ID] || '')).filter(Boolean));
  const capture = range ? captureBrokerEmails(range, ledgerIds)
    : { events: [], parsed: 0, skipped: 0, unparsed: 0, threads: [], failedThreadIds: new Set(), unrecognized: [], readIds: [] };
  timeLap('broker emails');
  const accounts = readInvestmentAccounts();
  // v1.1.108: AFP Popular and BHD Fondos statements (locked PDFs) → Valuation, Deposit and Withdrawal rows
  const funds = range ? captureFundStatements(range, ledgerIds, accounts)
    : { events: [], parsed: 0, skipped: 0, unparsed: 0, threads: [], failedThreadIds: new Set(), unrecognized: [], readIds: [] };
  const typed = new Set(ledgerValues.slice(1).filter(r => r[LG.TYPE] === 'Valuation' && r[LG.DATE])   // a balance you typed for that day stays
    .map(r => String(r[LG.ACCOUNT]).trim().toLowerCase() + '|' + normalizeDateForCompare(r[LG.DATE])));
  const fundEvents = funds.events.filter(e => e.type !== 'Valuation' || !typed.has(e.account.toLowerCase() + '|' + normalizeDateForCompare(e.date)))
    .concat(afpContributionDeposits(funds.events, ledgerValues));
  // v1.1.165: the savings statements read by this run, or by one that left this step for later
  const savedBalances = readSavingsBalances();
  const balances = savingsEvents(savedBalances).filter(e => !typed.has(e.account.toLowerCase() + '|' + normalizeDateForCompare(e.date)));
  balances.forEach(e => ensureInvestmentAccount(e.account, SAVINGS_KIND, 'Balance from its emailed statements. The minimum you want to keep, in US$, goes in the last column (v1.1.165)'));
  fundEvents.filter(e => e.type === 'Valuation').forEach(e => ensureInvestmentAccount(e.account, /^afp:/.test(e.id) ? 'Pension' : 'Fund',
    'Balance from its emailed statements (v1.1.108)'));
  if (funds.events.length || funds.unparsed) timeLap('pension and fund statements');
  const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  const deposits = tx ? brokerDepositsFromTransactions(tx.getDataRange().getValues(), accounts) : [];
  timeLap('bank deposits');
  // v1.1.80: Interactive Brokers, from its Flex report (only when connected)
  const ibkr = readIbkrForLedger(ledgerValues, { waits: opts.ibkrWaits, onWait: opts.onIbkrWait });
  const ibkrFresh = ibkr ? ibkr.events.filter(e => !ledgerIds.has(e.id)).length : 0;
  if (ibkr) timeLap('IBKR report');
  const saved = saveInvestmentEvents(capture.events.concat(deposits, ibkr ? ibkr.events : [], fundEvents, balances));
  if (savedBalances.length) PropertiesService.getScriptProperties().deleteProperty(SAVINGS_BALANCES_PROPERTY);
  if (capture.threads.length) markEmailsAsProcessed(capture.threads, capture.failedThreadIds, { queries: capture.queries });
  noteStatements(funds.statements, []);   // v1.1.167
  if (funds.threads.length) markEmailsAsProcessed(funds.threads, funds.failedThreadIds, { queries: funds.queries });   // v1.1.108
  timeLap('ledger save');
  let ibkrWarnings = [];
  if (ibkr) {
    if (ibkr.ok) {
      ensureInvestmentAccount(IBKR_ACCOUNT, 'Broker', "Read from IBKR's Flex report (🔗 Connect IBKR) — deposits come in the report, " +
        'so leave the deposit keyword empty');
      ibkrWarnings = checkIbkrLedger(ledgerSheet.getDataRange().getValues(), ibkr.report);
      const period = ibkrPeriodWarning(ibkr.report);   // v1.1.80
      if (period) { ibkrWarnings.push(period); Logger.log('⚠️ ' + period); }
    } else if (!ibkr.pending) ibkrWarnings = [ibkr.error];
    const token = ibkrTokenWarning(new Date());   // v1.1.89: the token about to expire (or expired)
    if (token) { ibkrWarnings.push(token.text); Logger.log('⚠️ ' + token.text); }
    recordIbkrRead(ibkr, ibkrFresh);
    timeLap('IBKR check');
  }
  const holdings = refreshHoldings(timeLap);
  return { parsed: capture.parsed, skipped: capture.skipped, unparsed: capture.unparsed, deposits: deposits.length,
    unreadIds: capture.unrecognized.concat(funds.unrecognized).map(e => e.id),   // v1.1.148
    saved: saved.saved, duplicates: saved.duplicates, positions: holdings.positions.length, warnings: ibkrWarnings.concat(holdings.warnings),
    unrecognized: capture.unrecognized.concat(ibkr ? ibkr.unrecognized : [], funds.unrecognized), readIds: capture.readIds.concat(ibkr ? ibkr.readIds : [], funds.readIds),
    statements: funds.parsed,   // v1.1.108
    ibkr: ibkr ? { ok: ibkr.ok, pending: ibkr.pending, error: ibkr.error, saved: ibkrFresh, unread: ibkr.unrecognized.length } : null };
}

/** v1.1.80: lists an account in Investment Accounts if it isn't there (no deposit keyword). */
function ensureInvestmentAccount(name, kind, notes) {
  readInvestmentAccounts();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_ACCOUNTS_SHEET);
  const names = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim().toLowerCase()) : [];
  if (names.indexOf(String(name).toLowerCase()) !== -1) return false;
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, ACCOUNTS_HEADERS.length).setValues([[name, kind, '', notes, '']]);
  return true;
}

/** Rebuilds Holdings from the ledger. */
function refreshHoldings(timeLap) {
  timeLap = timeLap || (() => {});   // v1.1.87: the run's timings
  const ledger = getOrCreateLedgerSheet();
  applyDepositNoticeTypes(ledger);   // v1.1.93: HAPI "deposit arrived" rows → Deposit, unless a bank transfer counts them
  let usdRate = 0;
  try { usdRate = readDashboardRates(SpreadsheetApp.getActiveSpreadsheet()).USD; } catch (error) { usdRate = 0; }
  const savings = savingsAccounts();   // v1.1.165
  const h = computeHoldings(ledger.getDataRange().getValues(), { usdRate: usdRate, year: new Date().getFullYear(), savings: savings.map(a => a.account) });
  h.savings.forEach(v => { const a = savings.filter(x => x.account.toLowerCase() === v.account.toLowerCase())[0]; v.minimum = a ? a.minimum : 0; });
  const now = new Date(), todayKey = normalizeDateForCompare(now);
  const fetched = fetchCryptoPrices(h.positions.map(p => p.ticker));
  const priceOpts = { today: todayKey, fetched: fetched, fetchedAt: Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'),
    // v1.1.134: crypto's day (against 12:00 AM) and its 30 days, from Coinbase
    cryptoMidnight: (fetchCryptoMidnightPrices(h.positions.map(p => p.ticker), [todayKey])[todayKey]) || {},
    cryptoCloses: fetchCryptoDailyCloses(h.positions.map(p => p.ticker), now.getTime()) };
  timeLap('holdings and crypto prices');
  const seenWithDay = latestHistoryPrices(readHistory(), todayKey, true), prevPrices = splitAdjustedPrices(seenWithDay, h.positions);
  priceOpts.seen = {};
  Object.keys(seenWithDay).forEach(k => { priceOpts.seen[k] = { day: seenWithDay[k].day, price: prevPrices[k] }; });
  h.usdRate = usdRate;   // v1.1.115: the fallback of RATE_USD in its formulas
  // v1.1.173: from the start in the order of the last prices known, so the rows are rarely written again by weight
  const about = h.positions.map(p => (fetched[p.ticker] > 0 ? fetched[p.ticker] : prevPrices[p.account + '|' + p.ticker] || p.lastPrice) * p.qty);
  h.positions = positionOrderByValue(about).map(i => h.positions[i]);
  const built = buildHoldingsSheet(h, priceOpts);
  timeLap('holdings table');
  // v1.1.32: read what GOOGLEFINANCE computed, record today's values, then the Performance block
  let marketValues = null, live = null, dayChange = null;
  if (h.positions.length) {
    SpreadsheetApp.flush();
    timeLap('flush');
    // v1.1.56: GOOGLEFINANCE loads after the formulas are written; read too soon, every stock fell back to its last known
    // (ledger) price — so the history kept the same prices day after day: no "biggest moves", stale daily changes
    const seen = {};
    live = waitForLivePrices(built.sheet, built.rows.posFirst, h.positions.length, { out: seen, col: HC.sourceRaw });
    timeLap('live prices');
    splitHintWarnings(h.positions, seen.sources).forEach(w => { h.warnings.push(w); Logger.log('⚠️ ' + w); });   // v1.1.81
    marketValues = built.sheet.getRange(built.rows.posFirst, HC.value, h.positions.length, 1).getValues().map(r => r[0]);   // v1.1.117: HC
    dayChange = built.sheet.getRange(built.rows.posFirst, DAY_CHANGE_COL, h.positions.length, 1).getValues().map(r => r[0]);
    // v1.1.82: largest Weight first. The market values only exist once GOOGLEFINANCE has loaded, so the table is built first
    // and its rows are written again if the order differs; the values read above are the ones recorded.
    const order = positionOrderByValue(marketValues);
    if (order.some((o, i) => o !== i)) {
      const inOrder = list => order.map(i => list[i]);
      h.positions = inOrder(h.positions); marketValues = inOrder(marketValues); dayChange = inOrder(dayChange); live = inOrder(live);
      writeHoldingPositions(built.sheet, h, priceOpts, built.rows);
    }
    timeLap('order by weight');
  }
  const valueRows = holdingsValueRows(h, marketValues, { fetched: fetched, usdRate: usdRate, live: live, dayChange: dayChange,
    prevPrices: prevPrices });
  recordPortfolioHistory(valueRows, todayKey);
  timeLap('portfolio history');
  const current = {};
  valueRows.forEach(r => { current[r.account] = (current[r.account] || 0) + (Number(r.value) || 0); });
  h.returns = computeReturns(ledger.getDataRange().getValues(), current, { usdRate: usdRate, today: todayKey });
  const byAccount = {};
  valueRows.forEach(r => { byAccount[r.account] = (byAccount[r.account] || 0) + (Number(r.value) || 0); });
  // v1.1.117: Performance and the value over time at the right of Other accounts, "Where it is" under them; then the notes
  const end = writePerformanceBlock(built.sheet, built.rows.lower, h.returns, readHistory(),
    Object.keys(byAccount).map(a => ({ account: a, value: byAccount[a] })),
    { whereRow: built.rows.whereHead, warnings: h.warnings,
      perf: built.layout.perf, chartRows: built.layout.chartRows, whereCard: built.layout.wide });   // v1.1.124: the layout's
  writeHoldingsNotes(built.sheet, h.warnings, Math.max(end, built.rows.bottom) + 2);
  timeLap('performance');
  // v1.1.42: every deposit notice without a recorded deposit goes to Unrecognized; recorded ones drop off it
  const notices = checkDepositNotices(ledger.getDataRange().getValues());
  if (notices.missing.length || notices.matchedIds.length) {
    recordUnrecognized(notices.missing, notices.matchedIds, new Date());
    h.unmatchedDeposits = notices.missing.length;
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(UNRECOGNIZED_SHEET);
    if (sheet) styleUnrecognizedIfChanged(sheet);   // v1.1.173
  }
  timeLap('deposit notices');
  return h;
}

const NOTICE_WINDOW_BEFORE_DAYS = 7;   // a bank transfer usually leaves a few days before the broker completes the deposit
const NOTICE_WINDOW_AFTER_DAYS = 2;

/**
 * v1.1.42: pairs each deposit Notice with a recorded Deposit of the same account dated from 7 days before to 2 days after
 * it (each deposit used once, the closest first). Notices on or before the account's tracking start (its first Snapshot
 * or balance) are inside the start value and aren't checked. Returns the Unrecognized entries for the unpaired ones and
 * the Gmail ids of the paired ones. Pure.
 */
function checkDepositNotices(ledgerValues) {
  const rows = ledgerValues.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim())
    .map(r => ({ r: r, key: normalizeDateForCompare(r[LG.DATE]), account: String(r[LG.ACCOUNT]).trim() }));
  const start = {};
  rows.filter(x => x.r[LG.TYPE] === 'Snapshot' || x.r[LG.TYPE] === 'Valuation')
    .forEach(x => { if (!start[x.account] || x.key < start[x.account]) start[x.account] = x.key; });
  const deposits = rows.filter(x => x.r[LG.TYPE] === 'Deposit').map(x => ({ account: x.account, key: x.key, used: false }));
  const missing = [], matchedIds = [];
  // v1.1.45: a Notice you turned into the Deposit itself (type changed, amount typed — same row, same Id) is resolved;
  // its Unrecognized row used to stay forever, since no Notice was left to pair
  rows.filter(x => x.r[LG.TYPE] === 'Deposit' && /^gmail:/.test(String(x.r[LG.ID] || '')))
    .forEach(x => matchedIds.push(String(x.r[LG.ID]).replace(/^gmail:/, '')));
  rows.filter(x => x.r[LG.TYPE] === 'Notice').sort((a, b) => a.key < b.key ? -1 : 1).forEach(n => {
    const id = String(n.r[LG.ID] || '').replace(/^gmail:/, '');
    if (start[n.account] && n.key <= start[n.account]) { if (id) matchedIds.push(id); return; }
    const candidates = deposits.filter(d => !d.used && d.account === n.account &&
      daysBetween(d.key, n.key) <= NOTICE_WINDOW_BEFORE_DAYS && daysBetween(n.key, d.key) <= NOTICE_WINDOW_AFTER_DAYS)
      .sort((a, b) => Math.abs(daysBetween(a.key, n.key)) - Math.abs(daysBetween(b.key, n.key)));
    if (candidates.length) {
      candidates[0].used = true;
      if (id) matchedIds.push(id);
    } else {
      missing.push({ id: id || ('notice:' + n.account + ':' + n.key), date: n.r[LG.DATE], bank: n.account, subject: 'Deposit Completed',
        reason: 'Deposit without amount — add it: 📊 Tracker › ➕ Add Balance or Deposit › A deposit (' + n.key + ')',
        snippet: n.account + ' confirmed a deposit on ' + n.key + ' but its email has no amount, and no deposit is recorded near that date.' });
    }
  });
  return { missing: missing, matchedIds: matchedIds };
}

/**
 * v1.1.93: the rows read from HAPI's "Your deposit arrived" (Notes = HAPI_ARRIVED_NOTE, with an amount) are the deposit
 * itself unless another Deposit of the account — a bank transfer to HAPI's collection account, or one you typed — lies
 * in the same window as for notices (7 days before to 2 after; each used once, the closest first). Re-decided on every
 * refresh, so one promoted before its bank transfer was read goes back to a Notice and the money is counted once.
 * Rows on or before the account's tracking start are inside the start value and are left as they are.
 * Returns the Ids whose Type must change. Pure.
 */
function settleDepositNotices(ledgerValues) {
  const rows = ledgerValues.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim())
    .map(r => ({ r: r, key: normalizeDateForCompare(r[LG.DATE]), account: String(r[LG.ACCOUNT]).trim() }));
  const start = {};
  rows.filter(x => x.r[LG.TYPE] === 'Snapshot' || x.r[LG.TYPE] === 'Valuation')
    .forEach(x => { if (!start[x.account] || x.key < start[x.account]) start[x.account] = x.key; });
  const isArrived = x => isHapiArrivedNote(x.r[LG.NOTES]) && invNumber(x.r[LG.AMOUNT]) > 0 &&
    String(x.r[LG.ID] || '') && (x.r[LG.TYPE] === 'Notice' || x.r[LG.TYPE] === 'Deposit');
  const others = rows.filter(x => x.r[LG.TYPE] === 'Deposit' && !isArrived(x)).map(x => ({ account: x.account, key: x.key, used: false }));
  const out = { toDeposit: [], toNotice: [] };
  rows.filter(isArrived).sort((a, b) => a.key < b.key ? -1 : 1).forEach(n => {
    if (start[n.account] && n.key <= start[n.account]) return;
    const candidates = others.filter(d => !d.used && d.account === n.account &&
      daysBetween(d.key, n.key) <= NOTICE_WINDOW_BEFORE_DAYS && daysBetween(n.key, d.key) <= NOTICE_WINDOW_AFTER_DAYS)
      .sort((a, b) => Math.abs(daysBetween(a.key, n.key)) - Math.abs(daysBetween(b.key, n.key)));
    if (candidates.length) candidates[0].used = true;
    const want = candidates.length ? 'Notice' : 'Deposit';
    if (n.r[LG.TYPE] !== want) out[want === 'Deposit' ? 'toDeposit' : 'toNotice'].push(String(n.r[LG.ID]));
  });
  return out;
}

/** v1.1.93: writes the Type changes settleDepositNotices asks for (a few cells, found by Id).
 *  v1.1.94: also rewrites the long v1.1.93 note of those rows with the short one. */
function applyDepositNoticeTypes(ledger) {
  const values = ledger.getDataRange().getValues();
  const change = settleDepositNotices(values);
  const type = {};
  change.toDeposit.forEach(id => { type[id] = 'Deposit'; });
  change.toNotice.forEach(id => { type[id] = 'Notice'; });
  let n = 0;
  values.forEach((r, i) => {
    if (i > 0 && HAPI_ARRIVED_OLD_NOTES.indexOf(String(r[LG.NOTES] || '')) !== -1) {
      ledger.getRange(i + 1, LG.NOTES + 1).setValue(HAPI_ARRIVED_NOTE);
    }
    const id = String(r[LG.ID] || '');
    if (i === 0 || !type[id]) return;
    ledger.getRange(i + 1, LG.TYPE + 1).setValue(type[id]);
    Logger.log('Investment Ledger: ' + r[LG.ACCOUNT] + ' deposit of ' + r[LG.AMOUNT] + ' ' + r[LG.CURRENCY] + ' on ' +
      normalizeDateForCompare(r[LG.DATE]) + ' → ' + type[id] + (type[id] === 'Notice' ? ' (a bank transfer already counts it)' : ''));
    n++;
  });
  return n;
}

/** Menu "📈 Refresh Investments": deposits from bank transfers + Holdings (emails are read by the regular runs). */
function refreshInvestmentsNow() {
  const config = requireConfig();
  if (!config) return;
  withRunLock(() => {
    try {
      safeToast('Refreshing investments...', '📈 Investments', -1);
      // v1.1.80: also reads IBKR, if connected — here it may wait the full 100 s for the report
      const r = runInvestmentsStep(null, { onIbkrWait: () => safeToast('Waiting for IBKR to prepare its report (up to 2 minutes)...', '📈 Investments', -1) });
      if (r.unrecognized.length || r.readIds.length) {
        recordUnrecognized(r.unrecognized, r.readIds, new Date());
        const unrecognized = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(UNRECOGNIZED_SHEET);
        if (unrecognized) styleUnrecognizedIfChanged(unrecognized);   // v1.1.173
      }
      formatDataSheets();
      ensureSheetOrder();
      const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOLDINGS_SHEET);
      if (sheet) SpreadsheetApp.setActiveSheet(sheet);
      safeToast('Done.', '📈 Investments', 3);   // v1.1.33: the progress toast used to stay open
      safeAlert('📈 Investments refreshed\n\n' + r.positions + ' position(s) · ' + r.saved + ' new ledger row(s)' +
        (r.ibkr ? ' (' + r.ibkr.saved + ' from IBKR)' : ' from bank deposits') +
        (r.ibkr ? ibkrRunLine(r.ibkr).map(l => '\n' + l).join('') : '') +
        (r.warnings.length ? '\n\n⚠️ ' + r.warnings.join('\n⚠️ ') : ''));
    } catch (error) {
      safeAlert('❌ Could not refresh investments: ' + error);
    }
  }, { protect: true });   // v1.1.80: the sheets it rewrites warn before an edit
}

/* ======================================================================
 * PORTFOLIO HISTORY, RETURNS AND REPORT DATA — v1.1.32
 * ====================================================================== */
const HISTORY_SHEET = 'Portfolio History';
// v1.1.56: Day change — the market's own change of the last session (GOOGLEFINANCE "changepct"), for stocks and ETFs
const HISTORY_HEADERS = ['Date', 'Account', 'Ticker', 'Quantity', 'Price (US$)', 'Value (US$)', 'Day change'];
const DAY_CHANGE_COL = 20;          // Holdings: a hidden helper column (T) with each position's changepct
const LIVE_PRICE_WAIT_MS = 15000;   // how long a refresh waits for GOOGLEFINANCE to load
const LIVE_PRICE_CALM_POLLS = 4;    // …and stops earlier after this many checks without progress (a symbol it doesn't know)
const HISTORY_TOTAL = 'TOTAL';
const HISTORY_DAY_BAND = '#E8EEF8';   // v1.1.39: every other day, so one day's rows read as a block
const ANNUALIZE_MIN_DAYS = 180;   // annualizing a few weeks of returns gives absurd numbers

/**
 * Every position, cash balance and balance-tracked account in US$ — the Market value
 * GOOGLEFINANCE already computed in Holdings (marketValues, one per position row), or
 * quantity × (Coinbase price or last known price) when that cell isn't a number yet. Pure.
 */
function holdingsValueRows(h, marketValues, opts) {
  opts = opts || {};
  const fetched = opts.fetched || {}, usdRate = Number(opts.usdRate) || 0;
  const rows = h.positions.map((p, i) => {
    const mv = marketValues ? Number(marketValues[i]) : NaN;
    const price = isFinite(mv) && mv > 0 ? mv / p.qty : (fetched[p.ticker] > 0 ? fetched[p.ticker] : p.lastPrice);
    const dc = opts.dayChange ? opts.dayChange[i] : '';
    // v1.1.134: crypto's day in Holdings is since 12:00 AM, not a session — Portfolio History keeps none for it, as before
    // (the daily summary values crypto at midnight by itself; a session change would count its move twice)
    const dayChange = !isCryptoPair(p.ticker) && typeof dc === 'number' && isFinite(dc) ? dc : '';
    if (opts.live && !opts.live[i]) {
      // v1.1.56: no live price this time — valued at the latest price the history has (not the snapshot's), and no
      // price recorded for today, so it can't make a move that didn't happen
      const prev = (opts.prevPrices || {})[p.account + '|' + p.ticker];
      const at = prev > 0 ? prev : price;
      return { account: p.account, ticker: p.ticker, qty: p.qty, price: '', value: p.qty * at, dayChange: dayChange, stale: true };
    }
    return { account: p.account, ticker: p.ticker, qty: p.qty, price: price, value: isFinite(mv) && mv > 0 ? mv : p.qty * price, dayChange: dayChange };
  });
  h.cash.forEach(c => rows.push({ account: c.account, ticker: 'CASH', qty: '', price: '', value: c.amount }));
  h.valuations.forEach(v => rows.push({ account: v.account, ticker: '', qty: v.units || '', price: '',
    value: v.currency === 'DOP' ? (usdRate > 0 ? v.value / usdRate : 0) : v.value }));
  return rows;
}

/**
 * v1.1.81: a later run of the same day keeps each stock's market data from the first run. Reported: a run after the close of
 * the 5th replaced the 6 AM snapshot, the 6 AM snapshot of the 6th then had the same prices — which reads as "no session"
 * (investmentsDailyBrief) — and the email counted the stocks as 0 on a day they fell. Quantities, cash, balances and crypto
 * (no sessions) follow the last run. The new row stands when the first had no price, or a split came between the runs
 * (the old price × the new shares would multiply the value). Pure.
 */
function keepFirstMarketData(valueRows, earlierRows) {
  const first = {};
  earlierRows.forEach(r => { first[r[1] + '|' + r[2]] = r; });
  return valueRows.map(r => {
    const e = first[r.account + '|' + r.ticker];
    const price = e ? invNumber(e[4]) : 0;
    if (!(price > 0) || !r.ticker || isCryptoPair(r.ticker)) return r;
    const now = Number(r.price);
    if (now > 0) {
      const moved = now / price - 1;
      if (Math.abs(moved) > PRICE_SANITY || splitRatioFromChange(moved) !== null) return r;
    } else if (Number(r.qty) !== invNumber(e[3])) {
      return r;
    }
    return Object.assign({}, r, { price: price, value: Number(r.qty) * price, dayChange: e[6] });
  });
}

/** Writes today's rows (a later run of the same day replaces them, see keepFirstMarketData) and a TOTAL row. */
function recordPortfolioHistory(valueRows, todayKey) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(HISTORY_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(HISTORY_SHEET);
    sheet.getRange(1, 1, 1, HISTORY_HEADERS.length).setValues([HISTORY_HEADERS]);
  }
  const last = sheet.getLastRow();
  sheet.getRange(1, 1, 1, HISTORY_HEADERS.length).setValues([HISTORY_HEADERS]);   // v1.1.56: a history from before has 6 columns
  const stored = last > 1 ? sheet.getRange(2, 1, last - 1, HISTORY_HEADERS.length).getValues().filter(r => r[0]) : [];
  const kept = stored.filter(r => normalizeDateForCompare(r[0]) !== todayKey);
  const rowsToday = keepFirstMarketData(valueRows, stored.filter(r => normalizeDateForCompare(r[0]) === todayKey));
  const parts = todayKey.split('-').map(Number);
  const day = new Date(parts[0], parts[1] - 1, parts[2], 12);
  const total = rowsToday.reduce((s, r) => s + (Number(r.value) || 0), 0);
  const today = rowsToday.map(r => [day, r.account, r.ticker, r.qty, r.price === '' ? '' : +Number(r.price).toPrecision(10), +Number(r.value).toFixed(2),
    r.dayChange === '' || r.dayChange === undefined ? '' : +Number(r.dayChange).toPrecision(6)])
    .concat([[day, HISTORY_TOTAL, '', '', '', +total.toFixed(2), '']]);
  const all = today.concat(kept);
  if (last > 1) sheet.getRange(2, 1, last - 1, HISTORY_HEADERS.length).clearContent();
  ensureRowCapacity(sheet, all.length + 1);
  sheet.getRange(2, 1, all.length, HISTORY_HEADERS.length).setValues(all);
  sortSheetByDateDesc(sheet, 1);
  return { rows: today.length, total: total };
}

function readHistory() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HISTORY_SHEET);
  return sheet ? sheet.getDataRange().getValues() : [HISTORY_HEADERS];
}

/**
 * Newton's method on Σ cf_i / (1+r)^(t_i/365) = 0. Flows: [{ day: 'yyyy-MM-dd', amount }]
 * (money in = negative). Returns the annual rate, or null when it doesn't converge.
 */
function xirr(flows) {
  if (flows.length < 2 || !flows.some(f => f.amount < 0) || !flows.some(f => f.amount > 0)) return null;
  const t0 = flows[0].day;
  const years = flows.map(f => daysBetween(t0, f.day) / 365);
  let r = 0.1;
  for (let k = 0; k < 100; k++) {
    let f = 0, df = 0;
    flows.forEach((c, i) => { const d = Math.pow(1 + r, years[i]); f += c.amount / d; df -= years[i] * c.amount / (d * (1 + r)); });
    if (Math.abs(df) < 1e-12) return null;
    const next = r - f / df;
    if (!isFinite(next) || next <= -0.9999) return null;
    if (Math.abs(next - r) < 1e-9) return next;
    r = next;
  }
  return null;
}

/**
 * Return since each account started being tracked — its latest Snapshot, first Valuation,
 * or first movement — and for all accounts together. Period return: Modified Dietz
 * (deposits weighted by how long they were invested). Annualized (XIRR) only after
 * ANNUALIZE_MIN_DAYS. DOP flows and values are converted at opts.usdRate. Pure.
 */
function computeReturns(ledgerValues, currentValues, opts) {
  opts = opts || {};
  const usdRate = Number(opts.usdRate) || 0, today = opts.today;
  const toUsd = (amount, cur) => String(cur || 'USD').toUpperCase() === 'DOP' ? (usdRate > 0 ? amount / usdRate : 0) : amount;
  const rows = ledgerValues.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim())
    .map(r => ({ r: r, key: normalizeDateForCompare(r[LG.DATE]), account: String(r[LG.ACCOUNT]).trim() }))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const accounts = {};
  Object.keys(currentValues).forEach(a => { accounts[a] = { account: a, start: null, startValue: 0, flows: [] }; });
  const snapDay = {};
  rows.filter(x => x.r[LG.TYPE] === 'Snapshot').forEach(x => { if (!snapDay[x.account] || x.key > snapDay[x.account]) snapDay[x.account] = x.key; });
  Object.keys(accounts).forEach(a => {
    const acc = accounts[a];
    const mine = rows.filter(x => x.account === a);
    if (snapDay[a]) {
      // v1.1.39: from the EARLIEST of its first Snapshot and its first balance (e.g. the broker's value on January 1)
      // — it used to start at the latest snapshot, so a portfolio snapshotted in September was "tracked since" September
      const firstSnap = mine.find(x => x.r[LG.TYPE] === 'Snapshot');
      const firstVal = mine.find(x => x.r[LG.TYPE] === 'Valuation');
      if (firstVal && firstVal.key < firstSnap.key) {
        acc.start = firstVal.key;
        acc.startValue = toUsd(invNumber(firstVal.r[LG.AMOUNT]) || invNumber(firstVal.r[LG.QTY]) * invNumber(firstVal.r[LG.PRICE]),
          firstVal.r[LG.CURRENCY]);
      } else {
        acc.start = firstSnap.key;
        mine.filter(x => x.r[LG.TYPE] === 'Snapshot' && x.key === firstSnap.key).forEach(x => {
          const t = String(x.r[LG.TICKER]).toUpperCase().trim();
          acc.startValue += t === 'CASH' ? invNumber(x.r[LG.AMOUNT]) : invNumber(x.r[LG.QTY]) * invNumber(x.r[LG.PRICE]);
        });
      }
    } else {
      const firstVal = mine.find(x => x.r[LG.TYPE] === 'Valuation');
      if (firstVal && !mine.some(x => x.r[LG.TYPE] === 'Deposit' && x.key < firstVal.key)) {
        acc.start = firstVal.key;
        const v = invNumber(firstVal.r[LG.AMOUNT]) || invNumber(firstVal.r[LG.QTY]) * invNumber(firstVal.r[LG.PRICE]);
        acc.startValue = toUsd(v, firstVal.r[LG.CURRENCY]);
      } else if (mine.length) {
        acc.start = mine[0].key;                         // starts from zero; its first deposit is a flow
        acc.startValue = 0;
      }
    }
    if (!acc.start) return;
    mine.forEach(x => {
      const type = x.r[LG.TYPE];
      if (type !== 'Deposit' && type !== 'Withdrawal') return;
      if (acc.startValue > 0 ? x.key <= acc.start : x.key < acc.start) return;
      const amount = toUsd(invNumber(x.r[LG.AMOUNT]), x.r[LG.CURRENCY]);
      acc.flows.push({ day: x.key, amount: type === 'Deposit' ? amount : -amount });
    });
  });
  const measure = (start, startValue, flows, value) => {
    if (!start || !today) return null;
    const T = Math.max(daysBetween(start, today), 0);
    const net = flows.reduce((s, f) => s + f.amount, 0);
    const weighted = flows.reduce((s, f) => s + f.amount * (T > 0 ? (T - daysBetween(start, f.day)) / T : 1), 0);
    const gain = value - startValue - net;
    const base = startValue + weighted;
    const annual = T >= ANNUALIZE_MIN_DAYS
      ? xirr([{ day: start, amount: -startValue }].concat(flows.map(f => ({ day: f.day, amount: -f.amount })))
        .concat([{ day: today, amount: value }]).filter(f => f.amount !== 0)) : null;
    return { start: start, days: T, startValue: startValue, netDeposits: net, value: value, gain: gain,
      periodReturn: base > 0 ? gain / base : null, annualized: annual };
  };
  const list = Object.keys(accounts).map(a => {
    const acc = accounts[a];
    const m = Object.assign({ account: a }, measure(acc.start, acc.startValue, acc.flows, currentValues[a]) || {});
    if (m.start) {
      // v1.1.40: money spent on purchases since the start (net of sales and dividends) had to come from somewhere —
      // deposits, or cash already in the account. Far more bought than deposited usually means deposits are missing,
      // and every missing deposit shows up as gain (reported: HAPI's 2026 gain included purchases' funding).
      let bought = 0;
      rows.filter(x => x.account === a && x.key > m.start).forEach(x => {
        const type = x.r[LG.TYPE], amt = toUsd(invNumber(x.r[LG.AMOUNT]), x.r[LG.CURRENCY]), fee = toUsd(invNumber(x.r[LG.FEE]), x.r[LG.CURRENCY]);
        if (type === 'Buy') bought += amt + fee;
        else if (type === 'Sell') bought -= amt - fee;
        else if (type === 'Dividend') bought -= amt;
      });
      m.netBought = bought;
      // v1.1.44: a sale made on the start day is already inside the start value as cash (e.g. a sale on Dec 31 that
      // settles in January) — its proceeds fund purchases without any deposit
      m.startCash = rows.filter(x => x.account === a && x.key === m.start && x.r[LG.TYPE] === 'Sell')
        .reduce((t, x) => t + toUsd(invNumber(x.r[LG.AMOUNT]) - invNumber(x.r[LG.FEE]), x.r[LG.CURRENCY]), 0);
      const gap = bought - m.netDeposits - m.startCash;
      m.unfunded = gap > Math.max(50, bought * 0.05) ? gap : 0;
    }
    return m;
  }).filter(x => x.start);
  // all accounts together: accounts that start later enter as a flow on their start day
  const started = list.map(x => x.start).sort();
  const start = started[0] || null;
  const flows = [];
  let startValue = 0, value = 0;
  list.forEach(x => {
    value += x.value;
    if (x.start === start) startValue += x.startValue;
    else if (x.startValue) flows.push({ day: x.start, amount: x.startValue });
    accounts[x.account].flows.forEach(f => flows.push(f));
  });
  flows.sort((a, b) => a.day < b.day ? -1 : 1);
  const total = start ? measure(start, startValue, flows, value) : null;
  if (total) {
    // v1.1.34: the return counts later-starting accounts as flows, but the row must read right — "Start value" is every
    // account's start value and "Net deposits" only real deposits (it showed accounts' start values as deposits)
    total.startValue = list.reduce((s, x) => s + x.startValue, 0);
    total.netDeposits = list.reduce((s, x) => s + x.netDeposits, 0);
  }
  return { accounts: list, total: total };
}

/** v1.1.81: n when a change looks like an n-for-1 split (1/n for a 1-for-n reverse split), else null. Pure. */
function splitRatioFromChange(change) {
  const x = 1 + Number(change);
  if (change === '' || change === null || !isFinite(x) || x <= 0) return null;
  if (x < 1) {
    const n = Math.round(1 / x);
    return n >= 2 && n <= SPLIT_MAX_RATIO && Math.abs(x * n - 1) <= SPLIT_TOLERANCE ? n : null;
  }
  const n = Math.round(x);
  return n >= 2 && n <= SPLIT_MAX_RATIO && Math.abs(x / n - 1) <= SPLIT_TOLERANCE ? 1 / n : null;
}

/** v1.1.81: "3-for-1" / "1-for-10 reverse" — a split ratio (new shares per old share) in words. */
function splitRatioLabel(ratio) {
  return ratio >= 1 ? +ratio.toFixed(4) + '-for-1' : '1-for-' + +(1 / ratio).toFixed(4) + ' reverse';
}

/** v1.1.81: the ledger's Split rows by "account|TICKER": [{ day, ratio }]. Pure. */
function ledgerSplits(ledgerValues) {
  const out = {};
  ledgerValues.slice(1).forEach(r => {
    if (!r[LG.DATE] || r[LG.TYPE] !== 'Split' || !(invNumber(r[LG.QTY]) > 0)) return;
    const k = String(r[LG.ACCOUNT]).trim() + '|' + String(r[LG.TICKER] || '').toUpperCase().trim();
    (out[k] = out[k] || []).push({ day: normalizeDateForCompare(r[LG.DATE]), ratio: invNumber(r[LG.QTY]) });
  });
  return out;
}

/** v1.1.81: the product of the splits dated within SPLIT_LEDGER_WINDOW_DAYS of `day`, or null when there are none. Pure. */
function splitRatioNear(splits, day) {
  const near = (splits || []).filter(s => Math.abs(daysBetween(s.day, day)) <= SPLIT_LEDGER_WINDOW_DAYS);
  return near.length ? near.reduce((p, s) => p * s.ratio, 1) : null;
}

/**
 * v1.1.81: a stock's day change on the day of its split. GOOGLEFINANCE's "changepct" compares the first split price with
 * the close before the split (SOXX's 3-for-1: −67.71% for a −3.1% day). With a Split row near that day the change is
 * put back in the new shares ((1 + change) × ratio − 1); without one, a change like 1/n is a possible split: not a
 * real move, so it counts nowhere until the Split row says so. Returns { change } or { possible: ratio }. Pure.
 */
function splitDayChange(change, splitRatio) {
  if (splitRatio && splitRatio !== 1) {
    const adjusted = (1 + change) * splitRatio - 1;
    if (Math.abs(adjusted) < Math.abs(change) && Math.abs(adjusted) <= 0.25) return { change: adjusted };
    return { change: change };
  }
  const possible = splitRatioFromChange(change);
  return possible ? { possible: possible } : { change: change };
}

/**
 * What the daily email shows: today's total vs the previous recorded day, the gain in
 * between without deposits, and the positions whose price moved most. Pure.
 */
function investmentsDailyBrief(historyValues, ledgerValues, opts) {
  opts = opts || {};
  const usdRate = Number(opts.usdRate) || 0;
  const rows = historyValues.slice(1).filter(r => r[0]).map(r => ({ day: normalizeDateForCompare(r[0]), account: r[1],
    ticker: String(r[2] || ''), qty: invNumber(r[3]), price: invNumber(r[4]), value: invNumber(r[5]),
    dayChange: r[6] === '' || r[6] === null || r[6] === undefined ? null : Number(r[6]) }));
  const days = rows.filter(r => r.account === HISTORY_TOTAL).map(r => r.day).sort();
  if (!days.length) return null;
  // v1.1.74: only the change of one day — the snapshot of the day before, or none. After a day without an update the
  // change spanned every day since, under the same label.
  const today = days[days.length - 1];
  const prev = days.length > 1 && daysBetween(days[days.length - 2], today) === 1 ? days[days.length - 2] : null;
  const totalOn = d => rows.filter(r => r.day === d && r.account === HISTORY_TOTAL).reduce((s, r) => s + r.value, 0);
  const brief = { day: today, total: totalOn(today), totalDop: usdRate > 0 ? totalOn(today) * usdRate : null, prevDay: prev,
    missingDay: days.length > 1 && !prev ? addDaysKey(today, -1) : null,
    change: null, changePct: null, deposits: 0, movers: [], added: [], returns: opts.returns || null,
    // v1.1.56: positions that had no live price at the update (recorded without a price)
    stale: rows.filter(r => r.day === today && r.account !== HISTORY_TOTAL && r.ticker && r.ticker !== 'CASH' && !(r.price > 0) && r.value > 0).length };
  // v1.1.81: splits — a Split row puts the split day's change back in the new shares; a change like 1/n without one is
  // a possible split, left out of the change and the moves and named in the email
  const splits = ledgerSplits(ledgerValues);
  const splitNear = r => isCryptoPair(r.ticker) ? null : splitRatioNear(splits[r.account + '|' + r.ticker], today);
  brief.possibleSplits = [];
  rows.filter(r => r.day === today && r.dayChange !== null && isFinite(r.dayChange) && !isCryptoPair(r.ticker)).forEach(r => {
    const s = splitDayChange(r.dayChange, splitNear(r));
    if (s.possible) { brief.possibleSplits.push({ account: r.account, ticker: r.ticker, ratio: s.possible, change: r.dayChange }); r.dayChange = null; r.possibleSplit = true; }
    else r.dayChange = s.change;
  });
  // v1.1.56: the market's own change of the last session — so a Monday shows Friday's moves instead of nothing.
  // v1.1.81: only positions with a price this time (SOXX, held at its last known price after its split, was listed at −67.71%)
  const session = rows.filter(r => r.day === today && r.dayChange !== null && isFinite(r.dayChange) && r.price > 0)
    .map(r => ({ ticker: r.ticker, account: r.account, change: r.dayChange, session: true }));
  if (prev) {
    // v1.1.37: compared account by account. An account added to the tracker since the previous day (a fund's first
    // balance, say) isn't gain — comparing totals counted it as one (+US$17,104 on the day two accounts were added).
    // v1.1.74: what the market moved in what was held, position by position — not this snapshot's value minus the
    // previous one's minus deposits. Reported: a run during market hours replaced the snapshot of the day (the close
    // of the day before) with midday prices, and a clear gain for the stocks came out as a loss. A run during the day
    // also takes in that day's deposits and buys, so a deposit's date can't say which snapshot has it. Now:
    //  · a stock: quantity × (price − the close before its last session, price ÷ (1 + day change)); 0 when its price
    //    has not moved since the previous snapshot (no session in between: a weekend, a holiday);
    //  · crypto, or a stock without a day change: quantity × (price − the previous snapshot's price);
    //  · cash: 0 — money deposited or spent on a buy is not gain;
    //  · a balance without a ticker (a fund, a pension): its change, less that account's deposits, as before.
    // The quantity is the previous snapshot's: what was held at the start of the day (a position bought since adds 0).
    const accountsOn = d => {
      const m = {};
      rows.filter(r => r.day === d && r.account !== HISTORY_TOTAL).forEach(r => { m[r.account] = (m[r.account] || 0) + r.value; });
      return m;
    };
    const now = accountsOn(today), then = accountsOn(prev);
    const common = Object.keys(now).filter(a => a in then);
    brief.added = Object.keys(now).filter(a => !(a in then));
    const latest = {};
    rows.filter(r => r.day === today).forEach(r => { latest[r.account + '|' + r.ticker] = r; });
    const balanceAccounts = {};
    const prevPrice = {};   // v1.1.81: in today's shares — a split since the day before divides it
    let change = 0;
    rows.filter(r => r.day === prev && common.indexOf(r.account) !== -1).forEach(r => {
      if (!r.ticker) { balanceAccounts[r.account] = true; return; }
      const n = latest[r.account + '|' + r.ticker];
      // v1.1.81: the Split row reached Holdings between the two snapshots when the quantity grew by its ratio
      const f = n ? splitNear(r) : null;
      const split = f && r.qty > 0 && Math.abs(n.qty / (r.qty * f) - 1) < 1e-4 ? f : 1;
      const qty = r.qty * split, price = r.price / split;
      if (r.price > 0) prevPrice[r.account + '|' + r.ticker] = price;
      if (!n || !(n.price > 0) || n.possibleSplit) return;   // cash has no price; a possible split counts nowhere
      if (!isCryptoPair(r.ticker) && n.dayChange !== null && isFinite(n.dayChange)) {
        if (n.price !== price) change += qty * (n.price - n.price / (1 + n.dayChange));
      } else if (r.price > 0) {
        change += qty * (n.price - price);
      }
    });
    rows.filter(r => !r.ticker && r.account !== HISTORY_TOTAL && balanceAccounts[r.account] && (r.day === today || r.day === prev))
      .forEach(r => { change += r.day === today ? r.value : -r.value; });
    ledgerValues.slice(1).forEach(r => {
      if (!r[LG.DATE] || (r[LG.TYPE] !== 'Deposit' && r[LG.TYPE] !== 'Withdrawal')) return;
      if (common.indexOf(String(r[LG.ACCOUNT]).trim()) === -1) return;
      const k = normalizeDateForCompare(r[LG.DATE]);
      if (k <= prev || k > today) return;
      const cur = String(r[LG.CURRENCY] || 'USD').toUpperCase();
      const amount = cur === 'DOP' ? (usdRate > 0 ? invNumber(r[LG.AMOUNT]) / usdRate : 0) : invNumber(r[LG.AMOUNT]);
      const signed = r[LG.TYPE] === 'Deposit' ? amount : -amount;
      brief.deposits += signed;   // shown as "deposits left out"
      if (balanceAccounts[String(r[LG.ACCOUNT]).trim()]) change -= signed;
    });
    const after = common.reduce((t, a) => t + now[a], 0), before = after - change - brief.deposits;
    brief.change = change;
    brief.changePct = before > 0 ? change / before : null;
    const bySession = {};
    session.forEach(m => { bySession[m.account + '|' + m.ticker] = true; });
    const byPrice = rows.filter(r => r.day === today && r.price > 0 && prevPrice[r.account + '|' + r.ticker] > 0 && !bySession[r.account + '|' + r.ticker] && !r.possibleSplit)
      .map(r => ({ ticker: r.ticker, account: r.account, change: r.price / prevPrice[r.account + '|' + r.ticker] - 1 }));
    // v1.1.75: a stock's session is a move of this day only if its price moved since the snapshot before, as in the
    // change above. Reported: the email of Sunday the 25th ("23 → 24 Oct", a Saturday) listed Friday's session moves
    // of three stocks while the change counted only crypto.
    const moved = m => latest[m.account + '|' + m.ticker].price !== prevPrice[m.account + '|' + m.ticker];
    const inDay = session.filter(m => prevPrice[m.account + '|' + m.ticker] > 0 && moved(m));
    brief.stocksClosed = session.some(m => prevPrice[m.account + '|' + m.ticker] > 0) && !inDay.length;
    brief.movers = inDay.concat(byPrice).filter(m => Math.abs(m.change) >= 0.0005)
      .sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 3);
  } else {
    brief.movers = session.filter(m => Math.abs(m.change) >= 0.0005).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 3);
  }
  return brief;
}

/** What the monthly email shows for the month of opts.month: value change, deposits, gain, dividends, fees, allocation. Pure. */
function investmentsMonthlyBrief(historyValues, ledgerValues, opts) {
  opts = opts || {};
  const usdRate = Number(opts.usdRate) || 0;
  const monthKey = normalizeDateForCompare(opts.month).slice(0, 7);
  const rows = historyValues.slice(1).filter(r => r[0]).map(r => ({ day: normalizeDateForCompare(r[0]), account: r[1], value: invNumber(r[5]) }));
  const days = rows.filter(r => r.account === HISTORY_TOTAL).map(r => r.day).sort();
  const inMonth = days.filter(d => d.slice(0, 7) === monthKey);
  if (!inMonth.length) return null;
  const endDay = inMonth[inMonth.length - 1];
  const before = days.filter(d => d.slice(0, 7) < monthKey);
  const startDay = before.length ? before[before.length - 1] : inMonth[0];
  const valueOn = d => {
    const m = {};
    rows.filter(r => r.day === d && r.account !== HISTORY_TOTAL).forEach(r => { m[r.account] = (m[r.account] || 0) + r.value; });
    return m;
  };
  // v1.1.37: account by account — an account's start is its value when the month began, or, if it was added during
  // the month, its first recorded value (so adding an account is not counted as gain)
  const end = valueOn(endDay), start = valueOn(startDay), from = {}, added = [];
  const accounts = Object.keys(end).concat(Object.keys(start).filter(a => !(a in end)));
  accounts.forEach(a => {
    if (a in start) { from[a] = { day: startDay, value: start[a] }; return; }
    const first = inMonth.find(d => rows.some(r => r.day === d && r.account === a));
    from[a] = { day: first, value: valueOn(first)[a] || 0 };
    added.push(a);
  });
  const brief = { endDay: endDay, startDay: startDay, startValue: accounts.reduce((t, a) => t + from[a].value, 0),
    endValue: accounts.reduce((t, a) => t + (end[a] || 0), 0), deposits: 0, dividends: 0, fees: 0, allocation: [],
    added: added, returns: opts.returns || null, partial: !before.length };
  ledgerValues.slice(1).forEach(r => {
    if (!r[LG.DATE]) return;
    const k = normalizeDateForCompare(r[LG.DATE]);
    const cur = String(r[LG.CURRENCY] || 'USD').toUpperCase();
    const usd = v => cur === 'DOP' ? (usdRate > 0 ? v / usdRate : 0) : v;
    if (k.slice(0, 7) === monthKey) {
      if (r[LG.TYPE] === 'Dividend') brief.dividends += usd(invNumber(r[LG.AMOUNT]));
      if (r[LG.TYPE] === 'Fee') brief.fees += usd(invNumber(r[LG.AMOUNT]));
      if (r[LG.TYPE] === 'Buy' || r[LG.TYPE] === 'Sell') brief.fees += usd(invNumber(r[LG.FEE]));
    }
    const a = String(r[LG.ACCOUNT]).trim();
    if ((r[LG.TYPE] === 'Deposit' || r[LG.TYPE] === 'Withdrawal') && from[a] && k > from[a].day && k <= endDay) {
      brief.deposits += (r[LG.TYPE] === 'Deposit' ? 1 : -1) * usd(invNumber(r[LG.AMOUNT]));
    }
  });
  brief.gain = brief.endValue - brief.startValue - brief.deposits;
  brief.gainPct = brief.startValue > 0 ? brief.gain / brief.startValue : null;
  brief.allocation = Object.keys(end).map(a => ({ account: a, value: end[a], share: brief.endValue > 0 ? end[a] / brief.endValue : 0 }))
    .sort((x, y) => y.value - x.value);
  return brief;
}

/**
 * Holdings: the Performance block and the value over time (right, K:P), "Where it is" (left, B:J), the KPI return.
 * v1.1.117: side by side under the positions, as in the approved mock. → the last row used.
 */
function writePerformanceBlock(sheet, startRow, returns, historyValues, allocation, kpi) {
  const T = DASH_THEME, border = SpreadsheetApp.BorderStyle;
  const L = columnLetter;
  // v1.1.124: its columns from the layout — FHD K:P, wide X:AC
  const c1 = kpi && kpi.perf ? kpi.perf.c1 : HC.value, c2 = kpi && kpi.perf ? kpi.perf.c2 : HC.source, width = c2 - c1 + 1;
  const head = (row, a, b, text, note) => {
    sheet.getRange(row, a, 1, b - a + 1).setBackground(T.panel).setBorder(null, null, true, null, null, null, T.line, border.SOLID);
    sheet.getRange(row, a, 1, b - a + 1 - (note ? 2 : 0)).merge().setValue(text).setFontWeight('bold').setFontSize(11).setFontColor(HOLDINGS_TEAL);
    if (note) sheet.getRange(row, b - 1, 1, 2).merge().setValue(note).setFontSize(8).setFontColor(T.muted).setHorizontalAlignment('right');
    // v1.1.134 (reported: uneven rows in Positions): at 2K / 4K this block shares its rows with the positions — a taller
    // title row stretched a position's row (as the Dashboard's right column did, v1.1.112); FHD puts it below them
    if (a <= HC.source) sheet.setRowHeight(row, 28);
  };
  head(startRow, c1, c2, '📐  Performance', 'US$  ·  deposits left out');   // v1.1.164 (reported): its currency
  const heads = ['Account', 'Since', 'Start', 'Net deposits', 'Now  ·  gain', 'Return  ·  annual.'];
  sheet.getRange(startRow + 1, c1, 1, width).setValues([heads]).setFontWeight('bold').setFontSize(8).setFontColor(T.muted)
    .setBackground(T.soft).setBorder(null, null, true, null, null, null, T.line, border.SOLID);
  sheet.getRange(startRow + 1, c1 + 1, 1, width - 1).setHorizontalAlignment('right');   // v1.1.169: Since too, over its dates
  const dayDate = k => { const p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
  const n0 = v => Math.round(v).toLocaleString('en-US');
  const pct = v => (v >= 0 ? '▲ ' : '▼ ') + Math.abs(v * 100).toFixed(1) + '%';
  const line = x => [x.account, dayDate(x.start), x.startValue, x.netDeposits,
    'US$' + n0(x.value) + ' · ' + (x.gain >= 0 ? '+' : '−') + n0(Math.abs(x.gain)),
    // v1.1.121: not yet annualized → the return alone ("· after 180 d" ran over the cell beside it; it goes in a note)
    (x.periodReturn === null ? '—' : pct(x.periodReturn)) + (x.annualized === null ? '' : '  ·  ' + pct(x.annualized).replace(/^[▲▼] /, ''))];
  const body = returns.accounts.map(line);
  if (returns.total) body.push(line(Object.assign({ account: 'All accounts' }, returns.total)));
  if (!body.length) body.push(['Performance appears after the first refresh', '', '', '', '', '']);
  const first = startRow + 2;
  sheet.getRange(first, c1, body.length, width).setValues(body)
    .setBackgrounds(body.map((_, i) => new Array(width).fill(i % 2 ? T.stripe : '#FFFFFF')));
  sheet.getRange(first, c1, body.length, 1).setFontWeight('bold');
  const pending = returns.accounts.concat(returns.total ? [returns.total] : []);
  sheet.getRange(first, c2, body.length, 1).setNotes(body.map((_, i) => [pending[i] && pending[i].annualized === null && pending[i].periodReturn !== null ?
    'Return since the start; annualized after ' + ANNUALIZE_MIN_DAYS + ' days.' : '']));
  sheet.getRange(first, c1 + 1, body.length, 1).setNumberFormat('yyyy-mm-dd').setFontSize(9).setFontColor(T.muted);
  sheet.getRange(first, c1 + 2, body.length, 2).setNumberFormat('"US$"#,##0');
  sheet.getRange(first, c1 + 2, body.length, width - 2).setHorizontalAlignment('right');
  const totalRow = first + body.length - 1;
  if (returns.total) {
    sheet.getRange(totalRow, c1, 1, width).setFontWeight('bold').setBackground('#E3EEF0')
      .setBorder(true, null, null, null, null, null, HOLDINGS_TEAL, border.SOLID);
    if (kpi) {   // the KPI card shows the all-accounts return (a number, kept in a hidden cell)
      sheet.getRange(totalRow, HC.returnNum).setValue(returns.total.periodReturn === null ? '' : returns.total.periodReturn);
      // v1.1.156 (reported: a grey line inside two cards, L|M and AB|AC in rows 5-6): never in the card itself
      sheet.getRange(HOLDINGS_LATE.returnValue, HC.returnNum).setValue(returns.total.periodReturn === null ? '' : returns.total.periodReturn);
      sheet.getRange(HOLDINGS_LATE.returnNote, HC.returnNum).setValue('since ' + returns.total.start + ' · deposits left out');
    }
  }
  sheet.setConditionalFormatRules(sheet.getConditionalFormatRules().concat([
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('▲').setFontColor(T.good).setRanges([sheet.getRange(first, c2, body.length, 1)]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('▼').setFontColor(T.bad).setRanges([sheet.getRange(first, c2, body.length, 1)]).build()]));
  // v1.1.40: accounts whose purchases since the start exceed their recorded deposits — in the band and the notes
  const gaps = returns.accounts.filter(x => x.unfunded > 0).map(x => x.account + ': purchases since ' + x.start + ' (net US$' +
    x.netBought.toFixed(2) + ') exceed the deposits recorded (US$' + x.netDeposits.toFixed(2) + ')' +
    (x.startCash ? ' and the start-day sale proceeds (US$' + x.startCash.toFixed(2) + ')' : '') + ' by US$' + x.unfunded.toFixed(2) +
    ' — unless that came from cash already in the account, deposits are missing and show up as gain. Add them: 📊 Tracker › ➕ Add Balance or Deposit.');
  if (gaps.length) addHoldingsBanner(sheet, gaps);   // v1.1.110
  if (kpi && kpi.warnings) gaps.forEach(g => kpi.warnings.push(g));   // v1.1.117: and in the notes, with the others

  // ---- right: the value over time, a line chart (its data in hidden U:V)
  const chartHead = totalRow + 2, chartRows = kpi && kpi.chartRows || 7;
  head(chartHead, c1, c2, 'Value over time', 'US$ · every recorded day');
  sheet.getRange(chartHead + 1, c1, chartRows, width).setBackground(T.panel);
  const totals = historyValues.slice(1).filter(r => r[0] && r[1] === HISTORY_TOTAL)
    .map(r => [r[0], invNumber(r[5])]).sort((a, b) => normalizeDateForCompare(a[0]) < normalizeDateForCompare(b[0]) ? -1 : 1);
  if (totals.length >= 2) {
    sheet.getRange(1, HC.history, 1, 2).setValues([['Date', 'Total (US$)']]);
    ensureRowCapacity(sheet, totals.length + 1);
    sheet.getRange(2, HC.history, totals.length, 2).setValues(totals);
    sheet.getRange(2, HC.history, totals.length, 1).setNumberFormat('yyyy-mm-dd');
    sheet.getRange(2, HC.history + 1, totals.length, 1).setNumberFormat('"US$"#,##0');   // v1.1.134: the axis follows its data
    const axis = chartAxisWindow(totals.map(t => t[1]));
    let w = 0; for (let c = c1; c <= c2; c++) w += Number(sheet.getColumnWidth(c)) || 100;
    sheet.insertChart(sheet.newChart().setChartType(Charts.ChartType.LINE)
      .addRange(sheet.getRange(1, HC.history, totals.length + 1, 2)).setNumHeaders(1)
      .setHiddenDimensionStrategy(Charts.ChartHiddenDimensionStrategy.SHOW_BOTH)   // v1.1.114: its data is in hidden columns
      .setPosition(chartHead + 1, c1, 4, 2).setOption('legend', { position: 'none' })
      .setOption('colors', [T.accent]).setOption('backgroundColor', T.panel)
      // v1.1.134 (reported: a flat line from 0 to 30000, no US$): the axis from a little under the lowest day to a little
      // over the highest, in US$
      .setOption('vAxis', { format: '"US$"#,##0', viewWindow: { min: axis.min, max: axis.max }, gridlines: { color: T.page, count: 5 },
        textStyle: { color: T.muted, fontSize: 9 } })
      .setOption('hAxis', { textStyle: { color: T.muted, fontSize: 9 } })
      .setOption('width', w - 8).setOption('height', chartRows * 21 - 4).build());
  } else {
    sheet.getRange(chartHead + 1, c1, 1, width).merge().setValue('The value chart appears once there are two days of history.')
      .setFontSize(9).setFontColor(T.muted);
  }
  sheet.hideColumns(HC.history, HC.returnNum - HC.history + 1);
  let end = chartHead + chartRows;

  // ---- left: where it is — ranked bars (v1.1.110), one hue, largest first, with US$ and share
  const alloc = (allocation || []).filter(a => a.value > 0).sort((a, b) => b.value - a.value);
  const whereRow = kpi && kpi.whereRow ? kpi.whereRow : null;
  // v1.1.124: wide — a card: the two largest, the rest under them
  if (kpi && kpi.whereCard && alloc.length) {
    const total = alloc.reduce((s, a) => s + a.value, 0), share = a => a.account + ' ' + Math.round(total > 0 ? 100 * a.value / total : 0) + '%';
    sheet.getRange(HOLDINGS_LATE.whereValue, HC.returnNum).setValue(alloc.slice(0, 2).map(share).join(' · '));
    sheet.getRange(HOLDINGS_LATE.whereNote, HC.returnNum).setValue(alloc.slice(2).map(share).join(' · ') || 'all of it');
  }
  if (whereRow && alloc.length) {
    const lc1 = HC.ticker, lc2 = HC.price, total = alloc.reduce((s, a) => s + a.value, 0);
    head(whereRow, lc1, lc2, 'Where it is', 'share of the total');
    const firstW = whereRow + 1, lastW = firstW + alloc.length - 1;
    ensureRowCapacity(sheet, lastW + 2);
    alloc.forEach((a, i) => {
      const r = firstW + i;
      sheet.getRange(r, lc1, 1, 2).merge().setValue(a.account);
      sheet.getRange(r, HC.weightBar, 1, 5).merge();
      sheet.getRange(r, HC.qty).setValue(+a.value.toFixed(2)).setNumberFormat('"US$"#,##0');
      sheet.getRange(r, HC.price).setValue(total > 0 ? a.value / total : 0).setNumberFormat('0%');
      sheet.getRange(r, HC.weightBar).setFormula('=SPARKLINE(' + L(HC.qty) + r + ',{"charttype","bar";"max",MAX(' + L(HC.qty) + firstW + ':' +
        L(HC.qty) + lastW + ');"color1","' + T.accent + '"})');
    });
    sheet.getRange(firstW, lc1, alloc.length, lc2 - lc1 + 1).setBackgrounds(alloc.map((_, i) => new Array(lc2 - lc1 + 1).fill(i % 2 ? T.stripe : '#FFFFFF')));
    sheet.getRange(firstW, HC.qty, alloc.length, 2).setHorizontalAlignment('right');
    end = Math.max(end, lastW);
  }
  return end;
}

/** For the summary emails: the investments brief from Portfolio History and the ledger (null when there's none). */
function investmentsReportData(kind, opts) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ledgerSheet = ss.getSheetByName(INVESTMENT_LEDGER_SHEET);
  let history = readHistory();
  if (!ledgerSheet || history.length < 2) return null;
  const ledger = ledgerSheet.getDataRange().getValues();
  const usdRate = opts.rates && opts.rates.USD || 0;
  let cryptoAt = null;
  if (kind === 'daily') {   // v1.1.73: crypto at 12:00 AM of the last two snapshots (the ends of the days compared)
    const days = history.slice(1).filter(r => r[0] && r[1] === HISTORY_TOTAL).map(r => normalizeDateForCompare(r[0]))
      .sort().slice(-2);
    const tickers = history.slice(1).filter(r => r[0] && days.indexOf(normalizeDateForCompare(r[0])) !== -1)
      .map(r => String(r[2] || '')).filter(isCryptoPair);
    if (tickers.length) {
      let prices = {};
      // v1.1.90: the daily summary's steps (the only call outside Google — the summary cut off on Nov 20 logged nothing)
      if (opts.step) opts.step('investments: crypto prices');
      try { prices = fetchCryptoMidnightPrices(tickers, days); } catch (error) { Logger.log('Crypto prices at 12:00 AM: ' + error); }
      if (opts.step) opts.step('investments: brief');
      const valued = valueCryptoAtMidnight(history, prices, days[days.length - 1]);
      history = valued.history;
      cryptoAt = { repriced: valued.repriced, missing: valued.missing };
    }
  }
  const rows = history.slice(1).filter(r => r[0]);
  const latest = rows.map(r => normalizeDateForCompare(r[0])).sort().pop();
  const current = {};
  rows.filter(r => normalizeDateForCompare(r[0]) === latest && r[1] !== HISTORY_TOTAL)
    .forEach(r => { current[r[1]] = (current[r[1]] || 0) + invNumber(r[5]); });
  const returns = computeReturns(ledger, current, { usdRate: usdRate, today: latest }).total;
  if (kind === 'daily') {
    const brief = investmentsDailyBrief(history, ledger, { usdRate: usdRate, returns: returns });
    if (brief) brief.cryptoAt = cryptoAt;
    return brief;
  }
  const monthly = investmentsMonthlyBrief(history, ledger, { usdRate: usdRate, returns: returns, month: opts.month });
  if (monthly) return monthly;
  // v1.1.49: a month before the history began used to leave the section out without a word (reported: "nothing about
  // investments in the monthly report") — say when it starts instead
  const first = rows.map(r => normalizeDateForCompare(r[0])).sort()[0];
  const p = first.split('-').map(Number);
  return { none: true, firstDay: first, firstReport: Utilities.formatDate(new Date(p[0], p[1], 1, 12), Session.getScriptTimeZone(), 'yyyy-MM-dd') };
}

/* ======================================================================
 * FUND / PENSION BALANCES — v1.1.33
 * A dialog that adds a Valuation row, so balances aren't typed by hand into the ledger.
 * ====================================================================== */
const VALUATION_KINDS = ['Fund', 'Pension', 'Broker', 'Savings', 'Other'];   // v1.1.165: Savings

/** null when the entry can be saved, otherwise what's wrong. Pure. */
function validateValuationEntry(e, todayKey) {
  if (!e || !String(e.account || '').trim()) return 'Give the account a name.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.date || ''))) return 'Pick the statement date.';
  if (todayKey && e.date > todayKey) return 'The statement date is in the future.';
  if (['DOP', 'USD'].indexOf(e.currency) === -1) return 'Currency must be DOP or USD.';
  if (e.mode === 'units') {
    if (!(Number(e.units) > 0) || !(Number(e.unitPrice) > 0)) return 'Units and unit price must both be greater than 0.';
  } else if (!(Number(e.amount) > 0)) {
    return e.mode === 'deposit' ? 'The deposit must be greater than 0.' : 'The balance must be greater than 0.';
  }
  return null;
}

/** Ledger row of a validated entry. Pure. */
function valuationRow(e) {
  const p = e.date.split('-').map(Number);
  const units = e.mode === 'units';
  if (e.mode === 'deposit') {   // v1.1.40: money put into the account
    return [new Date(p[0], p[1] - 1, p[2], 12), String(e.account).trim(), 'Deposit', '', '', '', Number(e.amount), '', e.currency,
      'manual', String(e.notes || '').trim(), ''];
  }
  return [new Date(p[0], p[1] - 1, p[2], 12), String(e.account).trim(), 'Valuation', '', units ? Number(e.units) : '',
    units ? Number(e.unitPrice) : '', units ? '' : Number(e.amount), '', e.currency, 'manual', String(e.notes || '').trim(), ''];
}

function openValuationDialog() {
  const config = getConfig();
  if (!config) {
    SpreadsheetApp.getUi().alert("❌ Setup not completed. Please run Setup Wizard first.");
    return;
  }
  const ledger = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_LEDGER_SHEET);
  const known = [];
  if (ledger && ledger.getLastRow() > 1) {
    ledger.getRange(2, 1, ledger.getLastRow() - 1, LEDGER_HEADERS.length).getValues().forEach(r => {
      const a = String(r[LG.ACCOUNT] || '').trim();
      if (r[LG.TYPE] === 'Valuation' && a && known.indexOf(a) === -1) known.push(a);
    });
  }
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html = HtmlService.createHtmlOutput(`
<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 18px 20px; color: #1F2937; font-size: 14px; }
  label { display: block; font-weight: 600; font-size: 13px; margin: 12px 0 5px; }
  input, select { width: 100%; box-sizing: border-box; padding: 9px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 14px; }
  .row { display: flex; gap: 10px; } .row > div { flex: 1; }
  .modes { display: flex; gap: 16px; margin-top: 4px; } .modes label { font-weight: 400; margin: 0; display: flex; gap: 6px; align-items: center; }
  .modes input { width: auto; }
  .hint { font-size: 12px; color: #6B7280; margin-top: 5px; line-height: 1.4; }
  button { margin-top: 18px; width: 100%; padding: 11px; border: 0; border-radius: 7px; background: #0F766E; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: .6; }
  #status { display: none; margin-top: 12px; padding: 10px; border-radius: 6px; font-size: 13px; }
  #status.error { display: block; background: #FDECEC; color: #B91C1C; } #status.info { display: block; background: #EAF1FE; color: #1D4ED8; }
</style></head><body>
  <label for="account">Account</label>
  <input id="account" list="known" placeholder="e.g. Liquidity fund, Pension fund" value="">
  <datalist id="known">${known.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
  <div class="hint">Use the same name every time — Holdings keeps the latest balance of each account.
    A broker with positions (e.g. HAPI): its total value on a past date sets where its return starts.</div>
  <div class="row">
    <div><label for="kind">Kind</label><select id="kind">${VALUATION_KINDS.map(k => `<option>${k}</option>`).join('')}</select></div>
    <div><label for="date" id="dateLabel">Statement date</label><input id="date" type="date" value="${today}" max="${today}"></div>
  </div>
  <label>What to record</label>
  <div class="modes">
    <label><input type="radio" name="mode" value="units" checked onchange="mode()"> Units × unit price</label>
    <label><input type="radio" name="mode" value="amount" onchange="mode()"> A balance</label>
    <label><input type="radio" name="mode" value="deposit" onchange="mode()"> A deposit</label>
  </div>
  <div id="unitsBox" class="row">
    <div><label for="units">Units</label><input id="units" type="number" step="any" min="0"></div>
    <div><label for="unitPrice">Unit price</label><input id="unitPrice" type="number" step="any" min="0"></div>
  </div>
  <div class="hint" id="unitsHint">A fund: units (cuotas) are in your statement; the unit price (valor cuota) in the fund's fact sheet.</div>
  <div id="amountBox" style="display:none"><label for="amount" id="amountLabel">Balance</label><input id="amount" type="number" step="any" min="0">
    <div class="hint" id="amountHint">A pension: the balance of your latest statement.</div></div>
  <div class="row">
    <div><label for="currency">Currency</label><select id="currency"><option>DOP</option><option>USD</option></select></div>
    <div><label for="notes">Notes</label><input id="notes" placeholder="optional"></div>
  </div>
  <button id="save" onclick="save()">Save balance</button>
  <div id="status"></div>
<script>
  function el(id) { return document.getElementById(id); }
  function pick() { return document.querySelector('input[name="mode"]:checked').value; }
  function mode() {
    const u = pick() === 'units';
    el('unitsBox').style.display = u ? 'flex' : 'none'; el('unitsHint').style.display = u ? 'block' : 'none';
    el('amountBox').style.display = u ? 'none' : 'block';
    const d = pick() === 'deposit';
    el('amountLabel').textContent = d ? 'Deposit' : 'Balance';
    el('amountHint').textContent = d ? 'Money you put into the account on that date — only deposits NOT already in the Investment Ledger ' +
      '(bank transfers that match the keyword in Investment Accounts are added by themselves).' : 'A pension: the balance of your latest statement.';
    el('save').textContent = d ? 'Save deposit' : 'Save balance';
    el('dateLabel').textContent = d ? 'Deposit date' : 'Statement date';
  }
  function fail(m) { el('status').className = 'error'; el('status').textContent = m; }
  function save() {
    const e = { account: el('account').value.trim(), kind: el('kind').value, date: el('date').value, mode: pick(),
      units: el('units').value, unitPrice: el('unitPrice').value, amount: el('amount').value,
      currency: el('currency').value, notes: el('notes').value };
    if (!e.account) return fail('Give the account a name.');
    if (e.mode === 'units' && !(Number(e.units) > 0 && Number(e.unitPrice) > 0)) return fail('Units and unit price must both be greater than 0.');
    if (e.mode !== 'units' && !(Number(e.amount) > 0)) return fail(e.mode === 'deposit' ? 'The deposit must be greater than 0.' : 'The balance must be greater than 0.');
    el('save').disabled = true;
    el('status').className = 'info';
    el('status').textContent = '⏳ Saving and updating Holdings — a summary pops up in the sheet. This window will close.';
    google.script.run.withFailureHandler(function(err) { fail('Error: ' + err); el('save').disabled = false; }).addValuationEntry(e);
    setTimeout(function() { google.script.host.close(); }, 1500);
  }
</script></body></html>`).setWidth(460).setHeight(610);
  SpreadsheetApp.getUi().showModalDialog(html, '➕ Balance or deposit');
}

/** Saves one balance as a Valuation row (a new row every statement — history is kept), then rebuilds Holdings. */
function addValuationEntry(entry) {
  const todayKey = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const problem = validateValuationEntry(entry, todayKey);
  if (problem) {
    safeAlert('❌ Balance not saved: ' + problem);
    return false;
  }
  return withRunLock(() => {
    try {
      safeToast('Saving the balance...', '📈 Investments', -1);
      const sheet = getOrCreateLedgerSheet();
      const row = valuationRow(entry);
      // v1.1.35: the same account and statement date again UPDATES that balance instead of adding a duplicate
      const last = sheet.getLastRow();
      const existing = last > 1 ? sheet.getRange(2, 1, last - 1, LEDGER_HEADERS.length).getValues() : [];
      const same = existing.findIndex(r => r[LG.TYPE] === 'Valuation' && r[LG.DATE] &&
        String(r[LG.ACCOUNT]).trim().toLowerCase() === row[LG.ACCOUNT].toLowerCase() &&
        normalizeDateForCompare(r[LG.DATE]) === entry.date);
      if (entry.mode === 'deposit') {   // v1.1.40
        const twice = existing.some(r => r[LG.TYPE] === 'Deposit' && r[LG.DATE] && normalizeDateForCompare(r[LG.DATE]) === entry.date &&
          String(r[LG.ACCOUNT]).trim().toLowerCase() === row[LG.ACCOUNT].toLowerCase() && Math.abs(invNumber(r[LG.AMOUNT]) - row[LG.AMOUNT]) < 0.005);
        if (twice) {
          safeAlert('ℹ️ Not saved: ' + row[LG.ACCOUNT] + ' already has a deposit of ' + entry.currency + ' ' + row[LG.AMOUNT] + ' on ' + entry.date + '.');
          return false;
        }
      }
      const updated = entry.mode !== 'deposit' && same !== -1;
      if (updated) {
        sheet.getRange(same + 2, 1, 1, LEDGER_HEADERS.length).setValues([row]);
      } else {
        ensureRowCapacity(sheet, last + 1);
        sheet.getRange(last + 1, 1, 1, LEDGER_HEADERS.length).setValues([row]);
      }
      sortSheetByDateDesc(sheet, LG.DATE + 1);
      // the account is listed in Investment Accounts (no deposit keyword needed for a balance)
      readInvestmentAccounts();
      const accounts = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_ACCOUNTS_SHEET);
      const names = accounts.getLastRow() > 1 ? accounts.getRange(2, 1, accounts.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim().toLowerCase()) : [];
      if (names.indexOf(row[LG.ACCOUNT].toLowerCase()) === -1) {
        accounts.getRange(accounts.getLastRow() + 1, 1, 1, ACCOUNTS_HEADERS.length)
          .setValues([[row[LG.ACCOUNT], VALUATION_KINDS.indexOf(entry.kind) !== -1 ? entry.kind : 'Other', '', 'Balance from statements (Valuation rows)', '']]);
      }
      safeToast('Updating Holdings...', '📈 Investments', -1);
      refreshHoldings();
      formatDataSheets();
      ensureSheetOrder();
      safeToast('Done.', '📈 Investments', 3);
      const value = entry.mode === 'units' ? Number(entry.units) * Number(entry.unitPrice) : Number(entry.amount);
      if (entry.mode === 'deposit') {
        safeAlert('✅ Deposit saved\n\n' + row[LG.ACCOUNT] + ' — ' + entry.currency + ' ' + Number(entry.amount).toLocaleString('en-US',
          { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' on ' + entry.date + '\n\nIt counts as money put in, not as gain (Holdings › Performance).');
        return true;
      }
      safeAlert((updated ? '✅ Balance updated (same account and date)\n\n' : '✅ Balance saved\n\n') + row[LG.ACCOUNT] + ' — ' + entry.currency + ' ' +
        value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' as of ' + entry.date +
        (entry.mode === 'units' ? ' (' + entry.units + ' × ' + entry.unitPrice + ')' : '') +
        (isPositionAccount(row[LG.ACCOUNT]) ? '\n\nThis account has positions: the balance sets where its return starts (Holdings › Performance).'
          : '\n\nIt now shows in Holdings › Other accounts. Add a new balance with every statement.'));
      return true;
    } catch (error) {
      safeAlert('❌ Could not save the balance: ' + error);
      return false;
    }
  });
}

/** v1.1.39: whether the ledger holds positions (Snapshot, Buy or Sell rows) for this account. */
function isPositionAccount(account) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_LEDGER_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return false;
  const name = String(account).trim().toLowerCase();
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, LEDGER_HEADERS.length).getValues()
    .some(r => String(r[LG.ACCOUNT]).trim().toLowerCase() === name && ['Snapshot', 'Buy', 'Sell'].indexOf(r[LG.TYPE]) !== -1);
}

/** v1.1.43: the investment tabs only (after the investments step; the full styling runs with recategorize). */
function styleInvestmentSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [[INVESTMENT_LEDGER_SHEET, styleLedgerSheet], [HISTORY_SHEET, styleHistorySheet], [INVESTMENT_ACCOUNTS_SHEET, styleAccountsSheet]]
    .forEach(([name, style]) => {
      const sheet = ss.getSheetByName(name);
      if (!sheet) return;
      try { styleIfChanged(sheet, style); } catch (error) { Logger.log('Could not style ' + name + ': ' + error); }
    });
}

/* ======================================================================
 * PASTE A BROKER'S PORTFOLIO — v1.1.48
 * The positions screen (HAPI's "My Assets") copied from the browser and pasted in a dialog becomes a Snapshot:
 * per ticker, quantity; value; gain — cost = value − gain, price = value ÷ quantity. "Total assets" in the paste is
 * checked against the positions' sum (a position left out of the copy shows up), "Total money" becomes the CASH row.
 * ====================================================================== */
const PASTE_TOTAL_TOLERANCE = 0.1;   // US$: values on the screen are rounded to cents, one rounding per position

/** Text as copied from the broker's screen → { positions, cash, totalAssets, warnings }. Pure. */
function parsePortfolioPaste(text) {
  const lines = String(text || '').split(/\r?\n/)
    .map(l => l.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[\u00a0\u200b]/g, ' ').trim())   // [text](link) → text
    .filter(Boolean);
  const money = s => { const m = String(s).match(/^([+\-−]?)\s*(?:US)?\$\s*([\d,]*\.?\d+)/); return m ? (m[1] && m[1] !== '+' ? -1 : 1) * Number(m[2].replace(/,/g, '')) : null; };
  const number = s => /^[\d,]*\.?\d+$/.test(s) ? Number(s.replace(/,/g, '')) : null;
  const isTicker = s => /^[A-Z][A-Z0-9.\-]{0,11}$/.test(s);
  const out = { positions: [], cash: null, totalAssets: null, warnings: [] };
  const labelled = (label, i) => {   // "Total money $7.77" or "Total money" / "$7.77" on the next line
    const same = lines[i].slice(label.length).trim();
    if (money(same) !== null) return money(same);
    return i + 1 < lines.length && money(lines[i + 1]) !== null ? money(lines[i + 1]) : null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^total money/i.test(line)) { out.cash = labelled('Total money', i); continue; }
    if (/^total assets/i.test(line)) { out.totalAssets = labelled('Total assets', i); continue; }
    if (!isTicker(line)) continue;
    const qty = number(lines[i + 1] || ''), value = money(lines[i + 2] || ''), gain = money(lines[i + 3] || '');
    if (qty === null || value === null || gain === null) continue;   // a word in capitals, not a position
    if (!(qty > 0)) { out.warnings.push(line + ': quantity is 0 — skipped'); continue; }
    if (out.positions.some(p => p.ticker === line)) { out.warnings.push(line + ' appears twice — the first one is kept'); i += 3; continue; }
    const cost = +(value - gain).toFixed(2);
    out.positions.push({ ticker: line, qty: qty, value: value, gain: gain, cost: cost, price: Number((value / qty).toPrecision(10)) });
    i += 3;
  }
  if (!out.positions.length) out.warnings.push('No positions found. Copy the list of assets from the broker\'s portfolio screen — ticker, quantity, value and gain for each.');
  const sum = out.positions.reduce((t, p) => t + p.value, 0);
  out.positionsValue = +sum.toFixed(2);
  if (out.totalAssets !== null && Math.abs(out.totalAssets - sum) > PASTE_TOTAL_TOLERANCE) {
    out.warnings.push('The positions add up to US$' + sum.toFixed(2) + ' but the screen says US$' + out.totalAssets.toFixed(2) +
      ' — US$' + Math.abs(out.totalAssets - sum).toFixed(2) + (out.totalAssets > sum ? ' is missing: a position was probably left out of the copy (scroll down the list and copy again).'
        : ' too much: a position may be pasted twice.'));
  }
  return out;
}

/** Rows of the Snapshot to save. Pure. */
function snapshotRows(parsed, account, dateKey) {
  const p = dateKey.split('-').map(Number), when = new Date(p[0], p[1] - 1, p[2], 12);
  const rows = parsed.positions.map(x => [when, account, 'Snapshot', x.ticker, x.qty, x.price, x.cost, '', 'USD', 'manual', 'pasted from the broker\'s screen', '']);
  if (parsed.cash !== null) rows.push([when, account, 'Snapshot', 'CASH', '', '', parsed.cash, '', 'USD', 'manual', 'pasted from the broker\'s screen', '']);
  return rows;
}

/** From the dialog: what the paste would save (nothing is written). */
function previewPortfolioPaste(text) {
  return parsePortfolioPaste(text);
}

/** From the dialog: saves the Snapshot — replacing that account's snapshot of the same day — and rebuilds Holdings. */
function savePortfolioPaste(entry) {
  const account = String(entry && entry.account || '').trim();
  const todayKey = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (!account) { safeAlert('❌ Not saved: give the account a name.'); return false; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(entry.date || '')) || entry.date > todayKey) { safeAlert('❌ Not saved: pick the date the screen shows (today or earlier).'); return false; }
  const parsed = parsePortfolioPaste(entry.text);
  if (!parsed.positions.length) { safeAlert('❌ Not saved: ' + parsed.warnings.join(' ')); return false; }
  return withRunLock(() => {
    try {
      safeToast('Saving the snapshot...', '📈 Investments', -1);
      const sheet = getOrCreateLedgerSheet();
      const last = sheet.getLastRow();
      const width = LEDGER_HEADERS.length;
      const existing = last > 1 ? sheet.getRange(2, 1, last - 1, width).getValues() : [];
      const same = r => r[LG.TYPE] === 'Snapshot' && r[LG.DATE] && normalizeDateForCompare(r[LG.DATE]) === entry.date &&
        String(r[LG.ACCOUNT]).trim().toLowerCase() === account.toLowerCase();
      const kept = existing.filter(r => !same(r));
      const replaced = existing.length - kept.length;
      const all = kept.concat(snapshotRows(parsed, account, entry.date));
      if (last > 1) sheet.getRange(2, 1, last - 1, width).clearContent();
      ensureRowCapacity(sheet, all.length + 1);
      sheet.getRange(2, 1, all.length, width).setValues(all);
      sortSheetByDateDesc(sheet, LG.DATE + 1);
      readInvestmentAccounts();
      refreshHoldings();
      formatDataSheets();
      ensureSheetOrder();
      safeToast('Done.', '📈 Investments', 3);
      safeAlert('✅ Snapshot saved — ' + account + ', ' + entry.date + '\n\n' + parsed.positions.length + ' position(s), US$' +
        parsed.positionsValue.toFixed(2) + (parsed.cash !== null ? ' + cash US$' + parsed.cash.toFixed(2) : '') +
        (replaced ? '\nIt replaced the ' + replaced + ' row(s) of that day\'s earlier snapshot.' : '') +
        (parsed.warnings.length ? '\n\n⚠️ ' + parsed.warnings.join('\n⚠️ ') : '') +
        '\n\nPositions now start from this snapshot; movements after that day are added from the broker\'s emails.');
      return true;
    } catch (error) {
      safeAlert('❌ Could not save the snapshot: ' + error);
      return false;
    }
  });
}

function openPortfolioPasteDialog() {
  const ledger = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_LEDGER_SHEET);
  const known = ['HAPI'];
  if (ledger && ledger.getLastRow() > 1) {
    ledger.getRange(2, 1, ledger.getLastRow() - 1, LEDGER_HEADERS.length).getValues().forEach(r => {
      const a = String(r[LG.ACCOUNT] || '').trim();
      if (a && ['Snapshot', 'Buy', 'Sell'].indexOf(r[LG.TYPE]) !== -1 && known.indexOf(a) === -1) known.push(a);
    });
  }
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html = HtmlService.createHtmlOutput(`
<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 16px 18px; color: #1F2937; font-size: 13px; }
  label { display: block; font-weight: 600; margin: 10px 0 4px; }
  input, textarea { width: 100%; box-sizing: border-box; padding: 8px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 13px; }
  textarea { height: 150px; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; }
  .row { display: flex; gap: 10px; } .row > div { flex: 1; }
  .hint { font-size: 12px; color: #6B7280; margin-top: 4px; line-height: 1.4; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
  th, td { padding: 4px 6px; border-bottom: 1px solid #EEF1F5; text-align: right; } th:first-child, td:first-child { text-align: left; }
  th { color: #6B7280; font-weight: 600; font-size: 11px; }
  .warn { background: #FFF4D6; color: #92400E; padding: 8px; border-radius: 6px; margin-top: 8px; font-size: 12px; }
  .ok { background: #E8F5E9; color: #2E7D32; padding: 8px; border-radius: 6px; margin-top: 8px; font-size: 12px; }
  .buttons { display: flex; gap: 8px; margin-top: 12px; }
  button { flex: 1; padding: 10px; border-radius: 7px; font-size: 14px; font-weight: 600; cursor: pointer; border: 1px solid #0F766E; }
  #preview { background: #fff; color: #0F766E; } #save { background: #0F766E; color: #fff; } button:disabled { opacity: .5; cursor: default; }
  #result { max-height: 200px; overflow-y: auto; }
</style></head><body>
  <div class="row">
    <div><label for="account">Account</label><input id="account" list="known" value="${esc(known[0])}">
      <datalist id="known">${known.map(a => '<option value="' + esc(a) + '">').join('')}</datalist></div>
    <div><label for="date">Date on the screen</label><input id="date" type="date" value="${today}" max="${today}"></div>
  </div>
  <label for="text">The broker's portfolio screen, pasted</label>
  <textarea id="text" placeholder="Total assets&#10;$0.00&#10;Total money&#10;$0.00&#10;GOOGL&#10;1.5&#10;$450.00&#10;+$50.00 (+12.50%)&#10;..."></textarea>
  <div class="hint">In the broker's app on the web, open the portfolio, select from <b>Total balance</b> down to the last asset
    (scroll to the end of the list), copy and paste here. Each asset needs its ticker, quantity, value and gain.
    Including <b>Total assets</b> lets the tracker check nothing was left out; <b>Total money</b> becomes the cash.</div>
  <div class="buttons"><button id="preview" onclick="preview()">Preview</button><button id="save" onclick="save()" disabled>Save snapshot</button></div>
  <div id="result"></div>
<script>
  function el(id) { return document.getElementById(id); }
  function money(n) { return 'US$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function show(r) {
    var h = '';
    if (r.positions.length) {
      h += '<table><tr><th>Ticker</th><th>Quantity</th><th>Value</th><th>Cost</th></tr>';
      r.positions.forEach(function (p) { h += '<tr><td>' + esc(p.ticker) + '</td><td>' + p.qty + '</td><td>' + money(p.value) + '</td><td>' + money(p.cost) + '</td></tr>'; });
      h += '</table>';
      h += '<div class="' + (r.warnings.length ? 'warn' : 'ok') + '">' + r.positions.length + ' position(s), ' + money(r.positionsValue) +
        (r.cash !== null ? ' + cash ' + money(r.cash) : ' · no Total money in the paste: no cash row') +
        (r.totalAssets !== null && !r.warnings.length ? ' · matches Total assets ✓' : '') + '</div>';
    }
    r.warnings.forEach(function (w) { h += '<div class="warn">⚠️ ' + esc(w) + '</div>'; });
    el('result').innerHTML = h;
    el('save').disabled = !r.positions.length;
    el('save').textContent = r.warnings.length ? 'Save anyway' : 'Save snapshot';   // a known gap is saved on purpose
  }
  function preview() {
    el('save').disabled = true;
    el('result').innerHTML = '<div class="hint">Reading…</div>';
    google.script.run.withSuccessHandler(show).withFailureHandler(function (e) { el('result').innerHTML = '<div class="warn">' + esc(e) + '</div>'; })
      .previewPortfolioPaste(el('text').value);
  }
  function save() {
    el('save').disabled = true; el('preview').disabled = true;
    el('result').innerHTML = '<div class="ok">⏳ Saving and updating Holdings — a summary pops up in the sheet. This window will close.</div>';
    google.script.run.withFailureHandler(function (e) { el('result').innerHTML = '<div class="warn">' + esc(e) + '</div>'; el('preview').disabled = false; })
      .savePortfolioPaste({ account: el('account').value.trim(), date: el('date').value, text: el('text').value });
    setTimeout(function () { google.script.host.close(); }, 1500);
  }
  el('text').addEventListener('input', function () { el('save').disabled = true; });
</script></body></html>`).setWidth(520).setHeight(640);
  SpreadsheetApp.getUi().showModalDialog(html, '📋 Paste broker positions');
}

/**
 * v1.1.56: waits for GOOGLEFINANCE after Holdings is written — checks each position's Price source until every one is
 * live (stocks "live", crypto "Coinbase · …"), stopping early after LIVE_PRICE_CALM_POLLS checks without progress (a
 * symbol Google Finance doesn't know never loads) and at LIVE_PRICE_WAIT_MS. Returns which positions are live.
 */
function waitForLivePrices(sheet, firstRow, count, opts) {
  opts = opts || {};
  const clock = opts.clock || (() => Date.now());
  const sleep = opts.sleep || (ms => Utilities.sleep(ms));
  const maxMs = opts.maxMs || LIVE_PRICE_WAIT_MS, started = clock();
  const isLive = s => s === 'live' || /^Coinbase/.test(s);
  // v1.1.117: the source's own text, in its hidden column (the visible one adds ✓ / ⚠)
  const read = () => sheet.getRange(firstRow, opts.col || HC.sourceRaw, count, 1).getValues().map(r => String(r[0]));
  let sources = read(), pending = sources.filter(s => !isLive(s)).length, calm = 0;
  while (pending && calm < LIVE_PRICE_CALM_POLLS && clock() - started < maxMs) {
    sleep(1500);
    SpreadsheetApp.flush();
    sources = read();
    const now = sources.filter(s => !isLive(s)).length;
    calm = now < pending ? 0 : calm + 1;
    pending = now;
  }
  if (pending) Logger.log('Holdings: ' + pending + ' position(s) without a live price after ' + Math.round((clock() - started) / 1000) + ' s');
  if (opts.out) opts.out.sources = sources;   // v1.1.81: the Price source texts (a possible split is said there)
  return sources.map(isLive);
}

/** The latest price the history has for each account|ticker, from days before `beforeKey` ({ day, price } with withDay). */
function latestHistoryPrices(historyValues, beforeKey, withDay) {
  const best = {};
  historyValues.slice(1).forEach(r => {
    if (!r[0] || !(invNumber(r[4]) > 0)) return;
    const day = normalizeDateForCompare(r[0]), key = r[1] + '|' + r[2];
    if (day >= beforeKey) return;
    if (!best[key] || best[key].day < day) best[key] = { day: day, price: invNumber(r[4]) };
  });
  if (withDay) return best;
  const out = {};
  Object.keys(best).forEach(k => { out[k] = best[k].price; });
  return out;
}

/**
 * v1.1.81: the history's latest prices in today's shares — divided by the ratio of each split the position took on or after
 * that price's day (a snapshot holds the close of the day before, so the ex-date's snapshot is still in old shares).
 * A position without a live price is valued at that price × today's quantity (holdingsValueRows):
 * after a 3-for-1 split, the old price × the new quantity tripled its value. Pure.
 */
function splitAdjustedPrices(latestWithDay, positions) {
  const splits = {};
  (positions || []).forEach(p => { if (p.splits && p.splits.length) splits[p.account + '|' + p.ticker] = p.splits; });
  const out = {};
  Object.keys(latestWithDay).forEach(k => {
    const b = latestWithDay[k];
    out[k] = (splits[k] || []).filter(s => s.day >= b.day).reduce((price, s) => price / s.ratio, b.price);
  });
  return out;
}

/**
 * v1.1.81: a warning for each position whose live price was set aside as about 1/n of its last known one (the Price
 * source says "possible … split") — until its Split row is in the ledger it stays at its old price. Pure.
 */
function splitHintWarnings(positions, sources) {
  const out = [];
  (positions || []).forEach((p, i) => {
    const m = /^last known — possible (\S+) (reverse )?split$/.exec(String((sources || [])[i] || ''));
    if (!m) return;
    const ratio = m[2] ? String(+(1 / Number(m[1].replace(/^1-for-/, ''))).toFixed(6)) : m[1].replace(/-for-1$/, '');
    out.push(p.account + ' ' + p.ticker + ': its price looks like a ' + m[1] + (m[2] ? ' reverse' : '') + ' split — add a Split row to ' +
      'the Investment Ledger (Quantity ' + ratio + ', dated the split day); until then it stays at its last known price');
  });
  return out;
}

// ====================================================================================================
// 08_startHere.gs
// ====================================================================================================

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

/** Every step, checked. Each: { group, id, title, status: done|todo|warn|error|optional, detail, action: {label, fn, arg} }. */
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

  // v1.1.161: before the first locked statement arrives, not only after one fails (the 'pdfPassword' step below)
  const lockedBanks = banks.filter(b => START_HERE_LOCKED_PDF_BANKS.indexOf(b) !== -1);
  if (configured && (lockedBanks.length || pdfPassword())) {
    add('Setup', 'pdfSaved', pdfPassword() ? 'Password for locked PDF statements' : 'Locked PDF statements: save their password', pdfPassword() ? 'done' : 'optional',
      pdfPassword() ? 'Saved where only your Google account can read it. Change or delete it in the Setup Wizard (PDF Statements).'
        : lockedBanks.join(', ') + ' (and AFP Popular and BHD Fondos) email PDF statements that open with your cédula. Type it once in the Setup Wizard ' +
          '(PDF Statements) and they are read when they arrive.', pdfPassword() ? null : { label: 'Open the Setup Wizard', fn: 'openSetupWizard' });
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
  const tx = ss.getSheetByName(TRANSACTIONS_SHEET);
  if (tx && tx.getLastRow() > 1) {
    const month = day(now).slice(0, 7);
    const open$ = tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues().filter(r => r[TX_COL.DATE] &&
      r[TX_COL.TYPE] === 'Transfer' && !String(r[TX_COL.CATEGORY] || '').trim() && normalizeDateForCompare(r[TX_COL.DATE]).slice(0, 7) === month).length;
    add('Your data', 'transfers', open$ ? open$ + ' transfer(s) this month without a category' : 'Transfers categorized',
      open$ ? 'warn' : 'done', open$ ? 'Type a category in Bank Transfers (Exclude for moves between your own accounts), or add a Custom Rule for ones that repeat.'
        : 'Every transfer this month has a category.', open$ ? open('Open Bank Transfers', 'Bank Transfers') : null);
  }

  // v1.1.51: money received — only counted once it has a category
  if (tx && tx.getLastRow() > 1) {
    const received = tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues()
      .filter(r => r[TX_COL.DATE] && r[TX_COL.TYPE] === 'Incoming' && !String(r[TX_COL.CATEGORY] || '').trim()).length;
    if (received) {
      add('Your data', 'incoming', received + ' incoming transfer(s) without a category', 'warn',
        'Give each one the category it pays back (a roommate\'s share of the rent → Rent & housing) and it is taken off what you spent there; ' +
        'Exclude for money that pays nothing back. A Custom Rule on the sender\'s name does it by itself.',
        open('Open Incoming Transfers', 'Incoming Transfers'));
    }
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
  const values = ledger ? ledger.getDataRange().getValues() : [];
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

// ====================================================================================================
// 09_pdfText.gs
// ====================================================================================================

/**
 * PDF TEXT — v1.1.52
 *
 * Reads the text of a bank statement PDF inside Apps Script, with no Drive API: v1.1.51 converted the PDF to a
 * Google Doc through Drive, and on real statements that conversion returned text with no totals and no rows (every
 * statement ended in Unrecognized). This reads the PDF itself: finds each page's content, inflates it (FlateDecode),
 * follows the text operators with their positions and rebuilds the lines — the way `pdftotext` does.
 *
 * Scope: what bank statements use — PDF 1.4-style files (objects not packed in object streams), FlateDecode content,
 * simple fonts (WinAnsi, /Differences with glyph names) and Type0 fonts with a ToUnicode map. Anything else throws, and
 * the statement goes to Unrecognized with the reason.
 */

/* ---------- inflate (RFC 1951), for FlateDecode streams ---------- */
const PDF_LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const PDF_LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const PDF_DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const PDF_DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const PDF_CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** zlib data (2-byte header) or raw deflate → bytes. Pure. */
function pdfInflate(src) {
  let pos = 0, bit = 0, bitCount = 0;
  if (src.length > 2 && (src[0] & 0x0f) === 8 && ((src[0] << 8) | src[1]) % 31 === 0) pos = 2;   // zlib header
  let out = new Uint8Array(Math.max(1024, src.length * 4)), outLen = 0;
  const put = b => {
    if (outLen === out.length) { const bigger = new Uint8Array(out.length * 2); bigger.set(out); out = bigger; }
    out[outLen++] = b;
  };
  const need = n => { while (bitCount < n) { if (pos >= src.length) throw new Error('PDF: compressed data ends early'); bit |= src[pos++] << bitCount; bitCount += 8; } };
  const bits = n => { if (!n) return 0; need(n); const v = bit & ((1 << n) - 1); bit >>>= n; bitCount -= n; return v; };
  // a Huffman table: counts per length and symbols in canonical order
  const build = lengths => {
    const counts = new Uint16Array(16), offs = new Uint16Array(16), symbols = new Uint16Array(lengths.length);
    lengths.forEach(l => counts[l]++);
    counts[0] = 0;
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
    lengths.forEach((l, s) => { if (l) symbols[offs[l]++] = s; });
    return { counts: counts, symbols: symbols };
  };
  const decode = t => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = t.counts[len];
      if (code - count < first) return t.symbols[index + (code - first)];
      index += count; first += count; first <<= 1; code <<= 1;
    }
    throw new Error('PDF: bad compressed data');
  };
  let fixedLit = null, fixedDist = null;
  let final = 0;
  while (!final) {
    final = bits(1);
    const type = bits(2);
    if (type === 0) {                                   // stored
      bit = 0; bitCount = 0;
      const len = src[pos] | (src[pos + 1] << 8); pos += 4;
      for (let i = 0; i < len; i++) put(src[pos++]);
      continue;
    }
    let lit, dist;
    if (type === 1) {                                   // fixed Huffman
      if (!fixedLit) {
        const l = []; for (let i = 0; i < 288; i++) l.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
        fixedLit = build(l); fixedDist = build(new Array(30).fill(5));
      }
      lit = fixedLit; dist = fixedDist;
    } else if (type === 2) {                            // dynamic Huffman
      const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
      const clen = new Array(19).fill(0);
      for (let i = 0; i < hclen; i++) clen[PDF_CLEN_ORDER[i]] = bits(3);
      const ct = build(clen), lengths = [];
      while (lengths.length < hlit + hdist) {
        const sym = decode(ct);
        if (sym < 16) lengths.push(sym);
        else if (sym === 16) { const prev = lengths[lengths.length - 1], n = bits(2) + 3; for (let i = 0; i < n; i++) lengths.push(prev); }
        else if (sym === 17) { const n = bits(3) + 3; for (let i = 0; i < n; i++) lengths.push(0); }
        else { const n = bits(7) + 11; for (let i = 0; i < n; i++) lengths.push(0); }
      }
      lit = build(lengths.slice(0, hlit)); dist = build(lengths.slice(hlit));
    } else {
      throw new Error('PDF: bad compressed block');
    }
    for (;;) {
      const sym = decode(lit);
      if (sym === 256) break;
      if (sym < 256) { put(sym); continue; }
      const li = sym - 257, len = PDF_LENGTH_BASE[li] + bits(PDF_LENGTH_EXTRA[li]);
      const di = decode(dist), d = PDF_DIST_BASE[di] + bits(PDF_DIST_EXTRA[di]);
      for (let i = 0; i < len; i++) put(out[outLen - d]);
    }
  }
  return out.slice(0, outLen);
}

/* ---------- PDF objects ---------- */
function pdfLatin1(bytes, from, to) {
  let s = '';
  for (let i = from; i < to; i += 8192) s += String.fromCharCode.apply(null, Array.prototype.slice.call(bytes, i, Math.min(to, i + 8192)));
  return s;
}

/** One PDF value from text at pos → { v, pos }. Names are {n}, refs {ref}, strings {s} (bytes as a latin1 string). */
function pdfParseValue(t, pos) {
  const ws = () => { for (;;) { while (pos < t.length && /[\s\0]/.test(t[pos])) pos++; if (t[pos] === '%') { while (pos < t.length && t[pos] !== '\n' && t[pos] !== '\r') pos++; } else break; } };
  ws();
  const c = t[pos];
  if (c === '<' && t[pos + 1] === '<') {
    pos += 2; const d = {};
    for (;;) {
      ws();
      if (t[pos] === '>' && t[pos + 1] === '>') { pos += 2; return { v: d, pos: pos }; }
      const k = pdfParseValue(t, pos); pos = k.pos;
      const v = pdfParseValue(t, pos); pos = v.pos;
      d[k.v.n] = v.v;
    }
  }
  if (c === '[') {
    pos++; const a = [];
    for (;;) { ws(); if (t[pos] === ']') return { v: a, pos: pos + 1 }; const x = pdfParseValue(t, pos); a.push(x.v); pos = x.pos; }
  }
  if (c === '/') {
    let e = pos + 1; while (e < t.length && !/[\s\/\[\]<>()\{\}%]/.test(t[e])) e++;
    return { v: { n: t.slice(pos + 1, e).replace(/#([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))) }, pos: e };
  }
  if (c === '(') {
    let depth = 1, s = '', i = pos + 1;
    while (i < t.length && depth) {
      const ch = t[i];
      if (ch === '\\') {
        const n = t[i + 1];
        const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
        if (map[n] !== undefined) { s += map[n]; i += 2; }
        else if (/[0-7]/.test(n)) { let o = ''; i++; while (o.length < 3 && /[0-7]/.test(t[i])) o += t[i++]; s += String.fromCharCode(parseInt(o, 8) & 255); }
        else if (n === '\r' || n === '\n') { i += 2; if (n === '\r' && t[i] === '\n') i++; }
        else { s += n; i += 2; }
        continue;
      }
      if (ch === '(') depth++;
      if (ch === ')') { depth--; if (!depth) { i++; break; } }
      s += ch; i++;
    }
    return { v: { s: s }, pos: i };
  }
  if (c === '<') {
    const e = t.indexOf('>', pos);
    let h = t.slice(pos + 1, e).replace(/\s+/g, ''); if (h.length % 2) h += '0';
    let s = ''; for (let i = 0; i < h.length; i += 2) s += String.fromCharCode(parseInt(h.substr(i, 2), 16));
    return { v: { s: s, hex: true }, pos: e + 1 };
  }
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(?:\s+(\d+)\s+R\b)?/.exec(t.slice(pos, pos + 40));
  if (m) {
    if (m[2] !== undefined && /^\d+$/.test(m[1])) return { v: { ref: Number(m[1]) }, pos: pos + m[0].length };
    return { v: Number(m[1]), pos: pos + m[1].length };
  }
  const w = /^[A-Za-z*'"]+/.exec(t.slice(pos, pos + 20));
  if (w) return { v: w[0] === 'true' ? true : w[0] === 'false' ? false : w[0] === 'null' ? null : { op: w[0] }, pos: pos + w[0].length };
  throw new Error('PDF: cannot read a value at ' + pos);
}

/** Every "n g obj … endobj" of the file → { n: { dict, stream: bytes|null } }. Streams are inflated when FlateDecode. */
function pdfObjects(bytes, password) {
  const text = pdfLatin1(bytes, 0, bytes.length);
  if (/\/ObjStm\b/.test(text)) throw new Error('PDF: objects packed in object streams are not supported');
  const objs = {};
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let parsed;
    try { parsed = pdfParseValue(text, m.index + m[0].length); } catch (error) { continue; }
    const o = { dict: parsed.v, stream: null, gen: Number(m[2]) };
    const after = text.slice(parsed.pos, parsed.pos + 20);
    const sm = /^\s*stream\r?\n/.exec(after);
    if (sm && parsed.v && typeof parsed.v === 'object') {
      const start = parsed.pos + sm[0].length;
      let len = parsed.v.Length;
      if (len && len.ref !== undefined) len = null;   // indirect: found after all objects are read
      o.streamStart = start; o.streamLen = typeof len === 'number' ? len : null;
      re.lastIndex = typeof len === 'number' ? start + len : text.indexOf('endstream', start);
    }
    objs[m[1]] = o;
  }
  // v1.1.96: a Banesco statement arrived as a 15-byte PDF (the header only) and was resent complete two days later;
  // "no document catalog" read like a tracker bug. An attachment without a single object is the bank's, and says so.
  if (!Object.keys(objs).length) {
    throw new Error('the bank sent an empty PDF (' + bytes.length + ' bytes) — it usually resends the statement; once it arrives, set this row\'s Status to Ignore');
  }
  // v1.1.97: a password-protected one is opened with the saved password (12_pdfDecrypt.gs); v1.1.59 could only say it was
  const decrypt = /\/Encrypt\b/.test(text) ? pdfDecrypter(text, objs, password) : null;
  Object.keys(objs).forEach(k => {
    const o = objs[k];
    if (o.streamStart === undefined) return;
    if (decrypt && o.dict.Subtype && o.dict.Subtype.n === 'Image') return;   // no text in a picture
    let len = o.streamLen;
    if (len === null) {
      const l = o.dict.Length && o.dict.Length.ref !== undefined ? objs[o.dict.Length.ref] : null;
      len = l && typeof l.dict === 'number' ? l.dict : text.indexOf('endstream', o.streamStart) - o.streamStart;
    }
    let data = bytes.slice(o.streamStart, o.streamStart + len);
    const filters = [].concat(o.dict.Filter || []).map(f => f.n);
    if (filters.length && filters.some(f => f !== 'FlateDecode')) { o.unsupported = filters.join(','); return; }
    if (decrypt) data = decrypt(data, Number(k), o.gen);
    if (filters.length) data = pdfInflate(data);
    o.stream = data;
  });
  return objs;
}

/* ---------- text: fonts, positions, lines ---------- */
const PDF_WINANSI_HIGH = { 128: 8364, 130: 8218, 131: 402, 132: 8222, 133: 8230, 134: 8224, 135: 8225, 136: 710, 137: 8240, 138: 352, 139: 8249,
  140: 338, 142: 381, 145: 8216, 146: 8217, 147: 8220, 148: 8221, 149: 8226, 150: 8211, 151: 8212, 152: 732, 153: 8482, 154: 353, 155: 8250,
  156: 339, 158: 382, 159: 376 };
const PDF_GLYPHS = { space: ' ', nbspace: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&',
  quotesingle: "'", quoteright: '\u2019', parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', minus: '-', period: '.',
  slash: '/', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', colon: ':',
  semicolon: ';', less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']',
  underscore: '_', grave: '`', braceleft: '{', bar: '|', braceright: '}', degree: '°', ordfeminine: 'ª', ordmasculine: 'º',
  endash: '–', emdash: '—', bullet: '•', quotedblleft: '“', quotedblright: '”', quoteleft: '‘', exclamdown: '¡', questiondown: '¿',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', udieresis: 'ü', Aacute: 'Á', Eacute: 'É', Iacute: 'Í',
  Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Udieresis: 'Ü', agrave: 'à', egrave: 'è', ccedilla: 'ç', Ccedilla: 'Ç' };

function pdfGlyphChar(name) {
  if (name.length === 1) return name;
  if (PDF_GLYPHS[name] !== undefined) return PDF_GLYPHS[name];
  const u = /^uni([0-9A-Fa-f]{4})$/.exec(name);
  if (u) { const c = String.fromCharCode(parseInt(u[1], 16)); return c === '\u00a0' ? ' ' : c; }
  return '';
}

/** A font → { decode(bytes) → text, codes(bytes) → [code…], width(code) → glyph width in 1/1000 em }. */
function pdfFont(font, get) {
  const val = x => (x && x.ref !== undefined ? get(x).dict : x);
  const type0 = font.Subtype && font.Subtype.n === 'Type0';
  const widths = {};
  let defaultWidth = 500;
  if (type0) {
    const desc = val((val(font.DescendantFonts) || [])[0]) || {};
    defaultWidth = typeof desc.DW === 'number' ? desc.DW : 1000;
    const w = val(desc.W) || [];
    for (let i = 0; i < w.length;) {
      const first = w[i], next = val(w[i + 1]);
      if (Array.isArray(next)) { next.forEach((x, k) => { widths[first + k] = x; }); i += 2; }
      else { for (let c = first; c <= next; c++) widths[c] = w[i + 2]; i += 3; }
    }
  } else {
    const list = val(font.Widths), first = typeof font.FirstChar === 'number' ? font.FirstChar : 0;
    if (Array.isArray(list)) list.forEach((x, k) => { widths[first + k] = val(x); });
    const d = val(font.FontDescriptor);
    if (d && typeof d.MissingWidth === 'number') defaultWidth = d.MissingWidth;
  }
  const decode = pdfFontDecoder(font, get);
  const codes = s => { const out = []; if (type0) { for (let i = 0; i + 1 < s.length; i += 2) out.push((s.charCodeAt(i) << 8) | s.charCodeAt(i + 1)); }
    else { for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); } return out; };
  return { decode: decode, codes: codes, width: c => (widths[c] !== undefined ? widths[c] : (c === 32 ? 278 : defaultWidth)), type0: type0 };
}

/** A font → decoder of its string bytes. */
function pdfFontDecoder(font, get) {
  const toUni = font.ToUnicode ? get(font.ToUnicode) : null;
  if (toUni && toUni.stream) {
    const cmap = pdfLatin1(toUni.stream, 0, toUni.stream.length), map = {};
    let width = 1;
    const hex = h => parseInt(h, 16);
    const uni = h => { let s = ''; for (let i = 0; i < h.length; i += 4) s += String.fromCharCode(hex(h.substr(i, 4))); return s; };
    (cmap.match(/beginbfchar([\s\S]*?)endbfchar/g) || []).forEach(block => {
      (block.match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g) || []).forEach(pair => {
        const p = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/.exec(pair); width = p[1].length / 2; map[hex(p[1])] = uni(p[2]);
      });
    });
    (cmap.match(/beginbfrange([\s\S]*?)endbfrange/g) || []).forEach(block => {
      (block.match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g) || []).forEach(tr => {
        const p = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/.exec(tr); width = p[1].length / 2;
        for (let c = hex(p[1]), k = 0; c <= hex(p[2]); c++, k++) map[c] = String.fromCharCode(hex(p[3]) + k);
      });
    });
    const twoBytes = (font.Subtype && font.Subtype.n === 'Type0') || width === 2;
    return s => {
      let out = '';
      if (twoBytes) { for (let i = 0; i + 1 < s.length; i += 2) out += map[(s.charCodeAt(i) << 8) | s.charCodeAt(i + 1)] || ''; }
      else { for (let i = 0; i < s.length; i++) out += map[s.charCodeAt(i)] !== undefined ? map[s.charCodeAt(i)] : ''; }
      return out;
    };
  }
  let enc = font.Encoding ? (font.Encoding.ref !== undefined ? get(font.Encoding).dict : font.Encoding) : null;
  const diff = {};
  if (enc && enc.Differences) {
    let code = 0;
    enc.Differences.forEach(x => { if (typeof x === 'number') code = x; else if (x && x.n !== undefined) diff[code++] = pdfGlyphChar(x.n); });
  }
  return s => {
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (diff[c] !== undefined) out += diff[c];
      else if (c >= 32 && c < 127) out += String.fromCharCode(c);
      else if (c >= 160) out += c === 160 ? ' ' : String.fromCharCode(c);
      else if (PDF_WINANSI_HIGH[c]) out += String.fromCharCode(PDF_WINANSI_HIGH[c]);
    }
    return out;
  };
}

/** The text pieces of one page's content, with their positions. */
function pdfPagePieces(content, fonts) {
  const t = pdfLatin1(content, 0, content.length);
  const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
  let ctm = [1, 0, 0, 1, 0, 0], tm = [1, 0, 0, 1, 0, 0], lm = [1, 0, 0, 1, 0, 0], leading = 0, font = null, size = 0;
  let charSpace = 0, wordSpace = 0, hScale = 1;
  const stack = [], pieces = [], ops = [];
  let pos = 0;
  // a string at the current text position: its text, where it starts and how wide it is (device space)
  const show = str => {
    if (!font) return;
    let advance = 0;
    font.codes(str).forEach(c => { advance += (font.width(c) / 1000 * size + charSpace + (c === 32 && !font.type0 ? wordSpace : 0)) * hScale; });
    const m = mul(tm, ctm), devScale = Math.sqrt(m[0] * m[0] + m[1] * m[1]);
    const text = font.decode(str);
    if (text) pieces.push({ x: m[4], y: m[5], text: text, size: Math.abs(size * devScale), width: advance * devScale, order: pieces.length });
    tm = mul([1, 0, 0, 1, advance, 0], tm);
  };
  while (pos < t.length) {
    while (pos < t.length && /[\s\0]/.test(t[pos])) pos++;
    if (pos >= t.length) break;
    if (t[pos] === '%') { while (pos < t.length && t[pos] !== '\n') pos++; continue; }
    if (t.startsWith('BI', pos) && /\s/.test(t[pos + 2] || ' ')) { const e = t.indexOf('EI', pos); pos = e < 0 ? t.length : e + 2; continue; }   // inline image
    let v;
    try { v = pdfParseValue(t, pos); } catch (error) { pos++; continue; }
    pos = v.pos;
    if (!v.v || v.v.op === undefined) { ops.push(v.v); continue; }
    const op = v.v.op, a = ops.splice(0, ops.length);
    if (op === 'q') stack.push(ctm);
    else if (op === 'Q') ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (op === 'cm' && a.length === 6) ctm = mul(a, ctm);
    else if (op === 'BT') { tm = [1, 0, 0, 1, 0, 0]; lm = tm; }
    else if (op === 'Tf') { font = fonts[a[0] && a[0].n] || null; size = a[1] || size; }
    else if (op === 'Tc') charSpace = a[0] || 0;
    else if (op === 'Tw') wordSpace = a[0] || 0;
    else if (op === 'Tz') hScale = (typeof a[0] === 'number' ? a[0] : 100) / 100;
    else if (op === 'Tm' && a.length === 6) { tm = a.slice(); lm = tm; }
    else if (op === 'Td' || op === 'TD') { if (op === 'TD') leading = -a[1]; lm = mul([1, 0, 0, 1, a[0], a[1]], lm); tm = lm; }
    else if (op === 'TL') leading = a[0];
    else if (op === 'T*') { lm = mul([1, 0, 0, 1, 0, -leading], lm); tm = lm; }
    else if (op === 'Tj') { if (a[0] && a[0].s !== undefined) show(a[0].s); }
    else if (op === "'" || op === '"') {
      if (op === '"') { wordSpace = a[0] || 0; charSpace = a[1] || 0; }
      lm = mul([1, 0, 0, 1, 0, -leading], lm); tm = lm; const s = a[a.length - 1]; if (s && s.s !== undefined) show(s.s);
    }
    else if (op === 'TJ' && Array.isArray(a[0])) {
      a[0].forEach(x => {
        if (x && x.s !== undefined) show(x.s);
        else if (typeof x === 'number') tm = mul([1, 0, 0, 1, -x / 1000 * size * hScale, 0], tm);   // kerning / spacing
      });
    }
  }
  return pieces;
}

/** The PDF's text, page by page, rebuilt into lines (top to bottom, left to right). */
function pdfToText(bytes, password) {
  const objs = pdfObjects(bytes, password);
  const get = r => (r && r.ref !== undefined ? objs[r.ref] : null) || { dict: r, stream: null };
  const catalog = Object.keys(objs).map(k => objs[k]).find(o => o.dict && o.dict.Type && o.dict.Type.n === 'Catalog');
  if (!catalog) throw new Error('PDF: no document catalog');
  const pages = [];
  const walk = (node, inherited) => {
    const d = get(node).dict || {};
    const res = d.Resources || inherited;
    if (d.Type && d.Type.n === 'Pages') (d.Kids || []).forEach(k => walk(k, res));
    else pages.push({ dict: d, resources: res });
  };
  walk(catalog.dict.Pages, null);
  const pageTexts = pages.map(p => {
    const res = p.resources && p.resources.ref !== undefined ? get(p.resources).dict : (p.resources || {});
    const fontDict = res.Font && res.Font.ref !== undefined ? get(res.Font).dict : (res.Font || {});
    const fonts = {};
    Object.keys(fontDict || {}).forEach(name => { const f = get(fontDict[name]).dict; if (f) fonts[name] = pdfFont(f, get); });
    const parts = [].concat(p.dict.Contents || []).map(c => get(c));
    parts.forEach(c => { if (c.unsupported) throw new Error('PDF: content compressed with ' + c.unsupported + ' is not supported'); });
    const total = parts.reduce((n, c) => n + (c.stream ? c.stream.length + 1 : 0), 0), content = new Uint8Array(total);
    let at = 0;
    parts.forEach(c => { if (c.stream) { content.set(c.stream, at); at += c.stream.length; content[at++] = 10; } });
    const pieces = pdfPagePieces(content, fonts).sort((a, b) => (b.y - a.y) || (a.x - b.x) || (a.order - b.order));
    const lines = [];
    pieces.forEach(pc => {
      const line = lines.length && Math.abs(lines[lines.length - 1].y - pc.y) <= Math.max(2, pc.size * 0.3) ? lines[lines.length - 1] : null;
      if (line) line.items.push(pc); else lines.push({ y: pc.y, items: [pc] });
    });
    return lines.map(l => l.items.sort((a, b) => (a.x - b.x) || (a.order - b.order)).reduce((s, pc, i, all) => {
      if (!i) return pc.text;
      const prev = all[i - 1], gap = pc.x - (prev.x + prev.width);   // a word space is ~0.25 em; kerning is far less
      return s + (gap > Math.min(prev.size, pc.size) * 0.12 ? ' ' : '') + pc.text;
    }, '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
  });
  return pageTexts.join('\n\f\n');
}

// ====================================================================================================
// 10_ibkr.gs
// ====================================================================================================

/**
 * INTERACTIVE BROKERS (IBKR) — v1.1.80
 *
 * IBKR doesn't email its movements with amounts (its "Deposit Activity Update" says "A USD ****** … deposit"), so the
 * tracker reads its Flex Web Service: a report ("Activity Flex Query") the user defines once in IBKR's portal, fetched
 * with a token that can only read reports — it can't trade or move money, and the user can revoke it there.
 *
 *   1. SendRequest?t=<token>&q=<query id>&v=3  → a reference code
 *   2. GetStatement?t=<token>&q=<reference>&v=3 → the report (XML), or "generation in progress" (try again shortly)
 *
 * IBKR builds the report from each business day's closing data, overnight: a movement shows up the day after.
 *
 * The token and the query id live in the script's properties — never in a sheet, the log or a summary (the token
 * travels in the URL, so URLs are never logged).
 */
const IBKR_ACCOUNT = 'IBKR';
const IBKR_TOKEN_PROPERTY = 'IBKR_FLEX_TOKEN';
const IBKR_QUERY_PROPERTY = 'IBKR_FLEX_QUERY_ID';
const IBKR_FLEX_BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';
// the waits before each new GetStatement attempt while IBKR builds the report: 100 s in all. Seen in Apps Script on the
// first test: "in progress" (1019) for the whole 30 s the first version waited.
const IBKR_FLEX_WAITS_MS = [5000, 5000, 10000, 10000, 15000, 15000, 20000, 20000];
// a report IBKR hasn't finished stays requested: the next attempt collects it instead of asking for a new one (and
// starting the wait over). Its reference — useless without the token — is kept for up to IBKR_PENDING_MAX_AGE_MS.
const IBKR_PENDING_PROPERTY = 'IBKR_FLEX_PENDING';
const IBKR_PENDING_MAX_AGE_MS = 6 * 60 * 60 * 1000;
// GetStatement answers these for a reference it no longer has: ask for a new report
const IBKR_STALE_REFERENCE_CODES = ['1003', '1017'];
// GetStatement answers these while the report isn't ready (or IBKR is busy): wait and ask again
const IBKR_FLEX_RETRY_CODES = ['1001', '1004', '1005', '1006', '1007', '1008', '1009', '1019', '1021'];
// what the user can fix, said in words (the codes are IBKR's)
const IBKR_FLEX_ERROR_HINTS = {
  '1003': 'IBKR has no report for this query right now — try again later.',
  '1010': 'this is a legacy Flex Query, which IBKR no longer serves — create an Activity Flex Query.',
  '1011': 'the Flex Web Service is not active — turn it on in IBKR (Flex Queries › Flex Web Service Configuration).',
  '1012': 'the token has expired — generate a new one in IBKR and save it in 📊 Tracker › 🔗 Connect IBKR.',
  '1013': 'IBKR refused the request because of an IP restriction on the token — remove the restriction (Google runs the script from changing IPs).',
  '1014': 'the Query ID is not valid — check it in IBKR (Flex Queries, the number next to the query).',
  '1015': 'the token is not valid — copy it again from IBKR (Flex Web Service Configuration).',
  '1016': 'the account in the query is not valid.',
  '1018': 'too many requests to IBKR in a short time — wait a minute and try again.',
  '1020': 'IBKR could not validate the request — check the token and the Query ID.'
};

/** The saved connection → { queryId, token } (token '' if none). */
function ibkrConnection() {
  const props = PropertiesService.getScriptProperties();
  return { queryId: String(props.getProperty(IBKR_QUERY_PROPERTY) || ''), token: String(props.getProperty(IBKR_TOKEN_PROPERTY) || '') };
}

function isIbkrConnected() {
  const c = ibkrConnection();
  return !!(c.queryId && c.token);
}

/** XML text → its characters (the five entities and numeric references). */
function xmlUnescape(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&'; if (k === 'lt') return '<'; if (k === 'gt') return '>';
    if (k === 'quot') return '"'; if (k === 'apos') return "'";
    const code = k.charAt(1) === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return isFinite(code) ? String.fromCharCode(code) : m;
  });
}

/**
 * Every <tag …> element of a Flex report → an object of its attributes. Flex reports keep each row's data in the
 * attributes of one element (<CashTransaction currency="USD" amount="500" … />), so this is all the reading they need,
 * and it is plain JavaScript (testable in Node, unlike XmlService). Pure.
 */
function flexElements(xml, tag) {
  const out = [];
  // attribute by attribute, so a ">" inside a quoted value (legal in XML) doesn't end the element
  const re = new RegExp('<' + tag + '((?:\\s+[^\\s=>/]+\\s*=\\s*(?:"[^"]*"|\'[^\']*\'))*)\\s*/?>', 'g');
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const attrs = {};
    const attrRe = /([A-Za-z_][\w.\-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a;
    while ((a = attrRe.exec(m[1] || ''))) attrs[a[1]] = xmlUnescape(a[2] !== undefined ? a[2] : a[3]);
    out.push(attrs);
  }
  return out;
}

/** The text inside the first <tag>…</tag>, or ''. Pure. */
function flexText(xml, tag) {
  const m = String(xml || '').match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>'));
  return m ? xmlUnescape(m[1]).trim() : '';
}

/**
 * A Flex Web Service answer → { kind: 'statement' } (the report itself), { kind: 'reference', reference, url }
 * (SendRequest accepted), { kind: 'wait', code, message } (not ready yet) or { kind: 'error', code, message }. Pure.
 */
function parseFlexServiceResponse(text) {
  const body = String(text || '');
  if (/<FlexQueryResponse[\s>]/.test(body)) return { kind: 'statement' };
  if (!/<FlexStatementResponse[\s>]/.test(body)) {
    return { kind: 'error', code: '', message: 'IBKR answered something that is not a Flex response' };
  }
  const status = flexText(body, 'Status');
  const code = flexText(body, 'ErrorCode');
  const message = flexText(body, 'ErrorMessage');
  if (/^success$/i.test(status) && flexText(body, 'ReferenceCode')) {
    return { kind: 'reference', reference: flexText(body, 'ReferenceCode'), url: flexText(body, 'Url') };
  }
  if (code && IBKR_FLEX_RETRY_CODES.indexOf(code) !== -1) return { kind: 'wait', code: code, message: message };
  return { kind: 'error', code: code, message: message || ('status "' + status + '"') };
}

/** An IBKR error → a sentence for the user (the hint when there is one, IBKR's own words otherwise). */
function describeFlexError(r) {
  const hint = IBKR_FLEX_ERROR_HINTS[r.code];
  return 'IBKR' + (r.code ? ' error ' + r.code : '') + ': ' + (hint || r.message || 'unknown error');
}

/**
 * v1.1.81: a network error in words, without its URL. Apps Script quotes the whole address ("DNS error: https://…?t=…&q=…"):
 * the token was masked, but the rest of the URL still reached the log. Now only the host is kept.
 */
function ibkrErrorText(error) {
  return String(error && error.message || error).replace(/https?:\/\/([^\/\s?#]+)\S*/g, '$1').replace(/t=[^&\s]+/g, 't=…');
}

/** v1.1.81: the host of an address (for the log). */
function ibkrHost(url) { const m = /^https?:\/\/([^\/?#]+)/.exec(String(url || '')); return m ? m[1] : ''; }

function ibkrFlexGet(url) {
  // muteHttpExceptions: an HTTP error comes back as a response, read below — never as an exception carrying the URL (token)
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  const code = response.getResponseCode();
  if (code !== 200) throw new Error('IBKR answered HTTP ' + code);
  return response.getContentText();
}

/**
 * Fetches the report of the saved query → { ok: true, xml } or { ok: false, error, pending }. Asks for it (SendRequest)
 * — or reuses a report requested before and not finished then — and collects it (GetStatement), waiting while IBKR
 * builds it. `pending`: IBKR is still at it; the next attempt collects the same report. opts.onWait() is called once,
 * before the first wait (a progress message). Never throws, never logs a URL.
 */
/** The report requested before and not collected yet, if it is of this query and recent enough → its reference, or null. */
function ibkrPendingReport(props, queryId) {
  let pending = null;
  try { pending = JSON.parse(props.getProperty(IBKR_PENDING_PROPERTY) || 'null'); } catch (error) { pending = null; }
  return pending && pending.queryId === queryId && pending.reference && pending.base &&
    Date.now() - Number(pending.at) < IBKR_PENDING_MAX_AGE_MS ? pending : null;
}

/** SendRequest: asks IBKR for a new report and keeps its reference → { ref } or { error }. Throws only on a network error. */
function ibkrSendRequest(c, props) {
  const sent = parseFlexServiceResponse(ibkrFlexGet(IBKR_FLEX_BASE + 'SendRequest?t=' + encodeURIComponent(c.token) +
    '&q=' + encodeURIComponent(c.queryId) + '&v=3'));
  if (sent.kind !== 'reference') return { error: describeFlexError(sent) };
  // IBKR names where to collect the report; only its own address is used (the token goes there)
  const ref = { queryId: c.queryId, reference: sent.reference, at: Date.now(),
    base: /^https:\/\/[a-z0-9.\-]+\.interactivebrokers\.com\//i.test(sent.url) ? sent.url : IBKR_FLEX_BASE + 'GetStatement' };
  props.setProperty(IBKR_PENDING_PROPERTY, JSON.stringify(ref));
  return { ref: ref };
}

/**
 * v1.1.80: the daily run asks IBKR for the report as it starts, and collects it in its investments step, minutes later
 * — IBKR builds it meanwhile (seen in Apps Script: more than 30 s). Does nothing if a recent request is still pending.
 * Never throws; returns whether a report is on its way.
 */
function requestIbkrReport() {
  try {
    const c = ibkrConnection();
    if (!c.queryId || !c.token) return false;
    const props = PropertiesService.getScriptProperties();
    if (ibkrPendingReport(props, c.queryId)) return true;
    const sent = ibkrSendRequest(c, props);
    if (sent.error) Logger.log('IBKR: could not request the report — ' + sent.error);
    else Logger.log('IBKR: report requested; it is collected in the investments step');
    return !sent.error;
  } catch (error) {
    Logger.log('IBKR: could not request the report — ' + ibkrErrorText(error));
    return false;
  }
}

function fetchIbkrFlexStatement(connection, opts) {
  opts = opts || {};
  const waits = opts.waits || IBKR_FLEX_WAITS_MS;
  const c = connection || ibkrConnection();
  if (!c.queryId || !c.token) return { ok: false, error: 'IBKR is not connected — 📊 Tracker › 🔗 Connect IBKR.' };
  const props = PropertiesService.getScriptProperties();
  const t = encodeURIComponent(c.token);
  let pending = ibkrPendingReport(props, c.queryId);
  let waited = false;
  try {
    for (let round = 0; round < 2; round++) {
      const reused = !!pending;
      let ref = pending;
      if (ref) {
        Logger.log('IBKR: collecting the report requested before');
      } else {
        const sent = ibkrSendRequest(c, props);
        if (sent.error) return { ok: false, error: sent.error };
        ref = sent.ref;
      }
      let last = null, stale = false;
      for (let attempt = 0; attempt <= waits.length; attempt++) {
        if (attempt) {
          if (!waited && opts.onWait) { try { opts.onWait(); } catch (error) { /* only a progress message */ } }
          waited = true;
          Utilities.sleep(waits[attempt - 1]);
        }
        const collect = () => ibkrFlexGet(ref.base + '?t=' + t + '&q=' + encodeURIComponent(ref.reference) + '&v=3');
        let text;
        try {
          text = collect();
        } catch (error) {
          // v1.1.81: IBKR names the server to collect from (seen: gdcdyn.…); when Google can't reach it ("DNS error",
          // Nov 5), the report is collected from the address the request went to
          const main = IBKR_FLEX_BASE + 'GetStatement';
          if (ref.base === main) throw error;
          Logger.log('IBKR: ' + ibkrHost(ref.base) + ' could not be reached (' + ibkrErrorText(error) + ') — collecting from ' + ibkrHost(main));
          ref = Object.assign({}, ref, { base: main });
          props.setProperty(IBKR_PENDING_PROPERTY, JSON.stringify(ref));
          text = collect();
        }
        const r = parseFlexServiceResponse(text);
        if (r.kind === 'statement') { props.deleteProperty(IBKR_PENDING_PROPERTY); return { ok: true, xml: text }; }
        if (r.kind === 'wait') { last = r; Logger.log('IBKR: report not ready yet (' + r.code + '), waiting'); continue; }
        props.deleteProperty(IBKR_PENDING_PROPERTY);
        if (reused && IBKR_STALE_REFERENCE_CODES.indexOf(r.code) !== -1) {
          Logger.log('IBKR: the report requested before is no longer there (' + r.code + ') — asking for a new one');
          stale = true;
          break;
        }
        return { ok: false, error: describeFlexError(r) };
      }
      if (stale) { pending = null; continue; }
      return { ok: false, pending: true, error: 'IBKR is still preparing the report (' + (last && last.message || 'in progress') +
        '). Try again in a few minutes: the next attempt collects this same report.' };
    }
    return { ok: false, error: 'IBKR did not keep the report it was asked for — try again.' };
  } catch (error) {
    return { ok: false, error: 'Could not reach IBKR: ' + ibkrErrorText(error) };
  }
}

/** A Flex report → what it holds, for the connection test. Pure. */
function summarizeFlexStatement(xml) {
  const st = flexElements(xml, 'FlexStatement')[0] || {};
  const account = String(st.accountId || '');
  return {
    account: account ? (account.length > 4 ? '…' + account.slice(-4) : account) : '',   // never the whole account number
    from: st.fromDate || '', to: st.toDate || '', generated: st.whenGenerated || '',
    statements: flexElements(xml, 'FlexStatement').length,
    cashTransactions: flexElements(xml, 'CashTransaction').length,
    trades: flexElements(xml, 'Trade').length,
    openPositions: flexElements(xml, 'OpenPosition').length,
    cashReport: flexElements(xml, 'CashReportCurrency').length
  };
}

/* ----------------------------------------------------------------------------------------------------------------------
 * v1.1.80: the report → Investment Ledger. Every row carries IBKR's own id (transactionID, tradeID), so the 30 days the
 * report repeats every day are saved once. Anything the tracker can't read with certainty goes to Unrecognized with the
 * reason — never a guess. First real report (Nov 2026): a deposit; the rows carry no accountId, a date without a time
 * ("20261102"), and empty sections come as <Trades>\n</Trades>.
 * -------------------------------------------------------------------------------------------------------------------- */
const IBKR_LAST_READ_PROPERTY = 'IBKR_LAST_READ';
// the daily run waits at most this long in its investments step (the report was requested as the run started);
// a report not ready by then stays pending and the next run, or 📈 Refresh Investments, collects it
const IBKR_RUN_WAITS_MS = [5000, 10000, 15000];
const IBKR_CASH_TOLERANCE = 0.01;   // US$: the Ledger's cash and IBKR's Cash Report must agree to the cent
const IBKR_START_HERE_STALE_DAYS = 3;
// Cash Transactions "type" → what it is in the Ledger. withholding: a Dividend row with a negative amount, so a
// dividend counts net — as HAPI's email gives it. interest: a Dividend row without a ticker (income, like a dividend).
const IBKR_CASH_TYPES = {
  'deposits/withdrawals': 'transfer',
  'dividends': 'dividend', 'payment in lieu of dividends': 'dividend',
  'withholding tax': 'withholding', '871(m) withholding': 'withholding',
  'broker interest received': 'interest', 'bond interest received': 'interest',
  'broker interest paid': 'fee', 'bond interest paid': 'fee', 'other fees': 'fee', 'broker fees': 'fee',
  'commission adjustments': 'fee', 'advisor fees': 'fee'
};

/** "20261102", "20261028;202000", "2026-11-02" → "2026-11-02", or ''. Pure. */
function flexDay(s) {
  const m = String(s || '').match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
}

/** A Flex date → that day at noon, local time (never the day before, whatever the time zone). Pure. */
function flexDate(s) {
  const k = flexDay(s);
  return k ? new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)), 12) : null;
}

/** A Flex number → a number, or NaN when it is empty or not a number. Pure. */
function flexNumber(s) {
  const t = String(s === undefined || s === null ? '' : s).replace(/,/g, '').trim();
  return t === '' ? NaN : Number(t);
}

/**
 * A Flex report → { error } or { from, to, events, unread, readIds, cash, positions }:
 *   events     Ledger events (Deposit, Withdrawal, Dividend, Fee, Buy, Sell), source 'ibkr', id 'ibkr:…'
 *   unread     rows not read, for Unrecognized ({ id, date, bank, subject, reason, snippet })
 *   readIds    the ids read cleanly (their Unrecognized rows, if any, are resolved)
 *   cash       { starting, ending } from the Cash Report (Base Currency Summary), or null if the query leaves it out
 *   positions  [{ ticker, qty, price, cost }] from Open Positions, or null if the query leaves the section out
 * Pure.
 */
function readIbkrReport(xml) {
  const statements = flexElements(xml, 'FlexStatement');
  if (statements.length !== 1) {
    return { error: statements.length ? 'the report has ' + statements.length + ' statements — make the Flex Query cover one account'
      : 'the report has no statement' };
  }
  const st = statements[0];
  const out = { from: flexDay(st.fromDate), to: flexDay(st.toDate), events: [], unread: [], readIds: [], cash: null, positions: null };
  const base = { account: IBKR_ACCOUNT, currency: 'USD', source: 'ibkr', ticker: '', qty: '', price: '', fee: '', notes: '' };
  const money = n => +(+n).toFixed(2);
  const unread = (id, row, section, reason) => {
    out.unread.push({ id: id, date: flexDate(row.tradeDate || row.dateTime) || flexDate(st.toDate) || new Date(), bank: IBKR_ACCOUNT,
      subject: 'IBKR report — ' + section, reason: 'IBKR row not read: ' + reason,
      snippet: [row.type || row.buySell || '', row.symbol || '', row.description || '', row.quantity ? 'quantity ' + row.quantity : '',
        row.amount || row.proceeds ? (row.currency || '') + ' ' + (row.amount || row.proceeds) : '', flexDay(row.tradeDate || row.dateTime)]
        .filter(Boolean).join(' · ') });
  };
  const missing = (row, fields) => fields.filter(f => String(row[f] === undefined ? '' : row[f]).trim() === '');

  flexElements(xml, 'CashTransaction').forEach(row => {
    const id = row.transactionID ? 'ibkr:' + row.transactionID : 'ibkr:cash:' + flexDay(row.dateTime) + ':' + (row.type || '') + ':' + (row.amount || '');
    const lacking = missing(row, ['transactionID', 'type', 'amount', 'currency', 'dateTime']);
    if (lacking.length) return unread(id, row, 'cash', 'the Flex Query leaves out ' + lacking.join(', ') + ' (Cash Transactions) — add it in IBKR');
    const kind = IBKR_CASH_TYPES[String(row.type).trim().toLowerCase()];
    if (!kind) return unread(id, row, 'cash', 'type "' + row.type + '" is not one the tracker knows — add it by hand if it moved money');
    const cur = String(row.currency).toUpperCase();
    if (cur !== 'USD') return unread(id, row, 'cash', 'in ' + cur + ' — the Ledger keeps IBKR in dollars; add it by hand, in US$');
    const amount = flexNumber(row.amount);
    if (!isFinite(amount)) return unread(id, row, 'cash', 'amount "' + row.amount + '" is not a number');
    if (Math.abs(amount) < 0.005) { out.readIds.push(id); return; }
    const ticker = String(row.symbol || '').trim().toUpperCase().replace(/\s+/g, '.');
    const e = Object.assign({}, base, { date: flexDate(row.dateTime), id: id });
    if (kind === 'transfer') Object.assign(e, { type: amount > 0 ? 'Deposit' : 'Withdrawal', amount: money(Math.abs(amount)),
      notes: amount > 0 ? 'Deposit (IBKR)' : 'Withdrawal (IBKR)' });
    else if (kind === 'dividend') Object.assign(e, { type: 'Dividend', ticker: ticker, amount: money(amount), notes: 'Dividend (IBKR), before tax' });
    else if (kind === 'withholding') Object.assign(e, { type: 'Dividend', ticker: ticker, amount: money(amount),
      notes: 'Tax withheld on the dividend (IBKR)' });
    else if (kind === 'interest') Object.assign(e, { type: 'Dividend', amount: money(amount), notes: 'Interest (IBKR)' });
    else Object.assign(e, { type: 'Fee', ticker: ticker, amount: money(-amount), notes: String(row.description || row.type).trim() });
    out.events.push(e);
    out.readIds.push(id);
  });

  flexElements(xml, 'Trade').forEach(row => {
    // only executions: an Order or Closed Lot row repeats them (if the query asks for those levels too)
    if (row.levelOfDetail && !/^EXECUTION$/i.test(row.levelOfDetail)) return;
    const ref = row.tradeID || row.transactionID;
    const id = ref ? 'ibkr:trade:' + ref : 'ibkr:trade:' + flexDay(row.tradeDate || row.dateTime) + ':' + (row.symbol || '') + ':' + (row.quantity || '');
    const lacking = missing(row, ['symbol', 'quantity', 'tradePrice', 'currency', 'buySell']).concat(ref ? [] : ['tradeID'])
      .concat(row.tradeDate || row.dateTime ? [] : ['tradeDate']);
    if (lacking.length) return unread(id, row, 'trade', 'the Flex Query leaves out ' + lacking.join(', ') + ' (Trades) — add it in IBKR');
    if (row.assetCategory && String(row.assetCategory).toUpperCase() !== 'STK') {
      return unread(id, row, 'trade', 'not a stock or ETF (' + row.assetCategory + ') — add it by hand');
    }
    const side = String(row.buySell).trim().toUpperCase();
    // "BUY (Ca.)" and the like: a trade cancelled or corrected by IBKR — its pair is another row
    if (side !== 'BUY' && side !== 'SELL') return unread(id, row, 'trade', 'side "' + row.buySell + '" (cancelled or corrected?) — check it by hand');
    const cur = String(row.currency).toUpperCase();
    if (cur !== 'USD') return unread(id, row, 'trade', 'in ' + cur + ' — the Ledger keeps IBKR in dollars; add it by hand');
    const qty = flexNumber(row.quantity), price = flexNumber(row.tradePrice);
    if (!(Math.abs(qty) > 0) || !(price > 0) || (side === 'BUY') !== (qty > 0)) {
      return unread(id, row, 'trade', 'quantity ' + row.quantity + ' and price ' + row.tradePrice + ' do not make a ' + side.toLowerCase());
    }
    const gross = Math.abs(qty) * price;
    const proceeds = flexNumber(row.proceeds);
    // a multiplier (options, futures) or a changed report would break quantity × price = proceeds: not read
    if (isFinite(proceeds) && Math.abs(Math.abs(proceeds) - gross) > Math.max(0.05, gross * 0.005)) {
      return unread(id, row, 'trade', 'quantity × price (' + gross.toFixed(2) + ') does not match the proceeds (' + row.proceeds + ')');
    }
    const commissionCur = String(row.ibCommissionCurrency || cur).toUpperCase();
    if (commissionCur !== cur) return unread(id, row, 'trade', 'commission in ' + commissionCur + ' — add it by hand');
    const commission = flexNumber(row.ibCommission);
    out.events.push(Object.assign({}, base, { date: flexDate(row.tradeDate || row.dateTime), id: id,
      type: side === 'BUY' ? 'Buy' : 'Sell', ticker: String(row.symbol).trim().toUpperCase().replace(/\s+/g, '.'),
      qty: Math.abs(qty), price: price, amount: money(isFinite(proceeds) ? Math.abs(proceeds) : gross),
      fee: isFinite(commission) ? money(-commission) : 0, notes: /^LMT$/i.test(row.orderType || '') ? 'Limit order' : '' }));
    out.readIds.push(id);
  });

  const cashRows = flexElements(xml, 'CashReportCurrency');
  const summary = cashRows.find(r => /^BASE_SUMMARY$/i.test(r.currency || '')) || cashRows.find(r => /^USD$/i.test(r.currency || ''));
  if (summary && isFinite(flexNumber(summary.endingCash))) {
    out.cash = { starting: flexNumber(summary.startingCash) || 0, ending: flexNumber(summary.endingCash) };
  }
  if (/<OpenPositions[\s>/]/.test(String(xml))) {
    out.positions = flexElements(xml, 'OpenPosition')
      .filter(p => !p.levelOfDetail || /^SUMMARY$/i.test(p.levelOfDetail))
      .map(p => ({ ticker: String(p.symbol || '').trim().toUpperCase().replace(/\s+/g, '.'), category: String(p.assetCategory || 'STK').toUpperCase(),
        qty: flexNumber(p.position !== undefined ? p.position : p.quantity), price: flexNumber(p.markPrice), cost: flexNumber(p.costBasisMoney) }))
      .filter(p => p.ticker && isFinite(p.qty) && Math.abs(p.qty) > 1e-9);
  }
  return out;
}

/**
 * The Ledger's first IBKR rows: when the report's 30 days don't reach back to the account's beginning — it starts with
 * cash, or holds shares its trades don't explain — a Snapshot on the report's last day (cash and positions as IBKR shows
 * them) is where the positions start; the movements of those days stay as history. Otherwise (an account opened within
 * the 30 days) the movements alone are the whole story: no Snapshot. Pure.
 */
function ibkrStartSnapshot(report) {
  if (!report.cash || !report.to) return [];
  const traded = {};
  report.events.filter(e => e.type === 'Buy' || e.type === 'Sell')
    .forEach(e => { traded[e.ticker] = (traded[e.ticker] || 0) + (e.type === 'Buy' ? e.qty : -e.qty); });
  const positions = report.positions || [];
  const heldBefore = positions.some(p => Math.abs(p.qty - (traded[p.ticker] || 0)) > 1e-6);
  if (Math.abs(report.cash.starting) <= IBKR_CASH_TOLERANCE && !heldBefore) return [];
  const day = flexDate(report.to);
  const row = (ticker, qty, price, amount) => ({ date: day, account: IBKR_ACCOUNT, type: 'Snapshot', ticker: ticker, qty: qty, price: price,
    amount: amount, fee: '', currency: 'USD', source: 'ibkr', notes: "From IBKR's report: where positions start", id: 'ibkr:snapshot:' + report.to + ':' + ticker });
  return [row('CASH', '', '', +report.cash.ending.toFixed(2))].concat(positions.map(p =>
    row(p.ticker, p.qty, isFinite(p.price) ? p.price : '', +(isFinite(p.cost) ? p.cost : p.qty * (p.price || 0)).toFixed(2))));
}

/**
 * The Ledger against IBKR's own figures on the report's last day: cash (Cash Report) and shares per ticker (Open
 * Positions) → warnings, [] when they agree. A difference means a row is missing or doubled (a row typed by hand, one in
 * Unrecognized, a Snapshot that is off). Pure.
 */
function checkIbkrLedger(ledgerValues, report) {
  if (!report.to) return [];
  const header = ledgerValues[0] || LEDGER_HEADERS;
  const mine = ledgerValues.slice(1).filter(r => String(r[LG.ACCOUNT] || '').trim() === IBKR_ACCOUNT && r[LG.DATE] &&
    normalizeDateForCompare(r[LG.DATE]) <= report.to);
  if (!mine.length) return [];
  const h = computeHoldings([header].concat(mine), { year: report.to.slice(0, 4) });
  const warnings = [];
  const usd = n => 'US$ ' + n.toFixed(2);
  if (report.cash) {
    const cash = (h.cash.find(c => c.account === IBKR_ACCOUNT) || { amount: 0 }).amount;
    if (Math.abs(cash - report.cash.ending) > IBKR_CASH_TOLERANCE) {
      warnings.push('IBKR: cash on ' + report.to + ' is ' + usd(cash) + ' in the Investment Ledger but ' + usd(report.cash.ending) +
        " in IBKR's report — a movement is missing or doubled (see Unrecognized and the IBKR rows of the ledger)");
    }
  }
  if (report.positions) {
    const held = {};
    h.positions.filter(p => p.account === IBKR_ACCOUNT).forEach(p => { held[p.ticker] = p.qty; });
    report.positions.filter(p => p.category === 'STK').forEach(p => { if (!(p.ticker in held)) held[p.ticker] = 0; });
    Object.keys(held).sort().forEach(t => {
      const theirs = (report.positions.find(p => p.ticker === t) || { qty: 0 }).qty;
      if (Math.abs(held[t] - theirs) > 1e-6) {
        warnings.push('IBKR: ' + t + ' is ' + +held[t].toFixed(6) + ' share(s) in the Investment Ledger but ' + +theirs.toFixed(6) +
          " in IBKR's report on " + report.to);
      }
    });
  }
  return warnings;
}

/** The last time the tracker read IBKR → { at, ok, pending, error, rows, to } or null. */
function ibkrLastRead() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(IBKR_LAST_READ_PROPERTY) || 'null'); } catch (error) { return null; }
}

/**
 * The IBKR part of the investments step: fetches the report and turns it into Ledger events (the start Snapshot the
 * first time, if the report needs one) → null when IBKR isn't connected, or { ok, error, pending, events, unrecognized,
 * readIds, report }. Saving is runInvestmentsStep's; checkIbkrLedger runs after it. Never throws.
 */
function readIbkrForLedger(ledgerValues, opts) {
  opts = opts || {};
  if (!isIbkrConnected()) return null;
  const none = { events: [], unrecognized: [], readIds: [], report: null };
  const fetched = fetchIbkrFlexStatement(null, { waits: opts.waits, onWait: opts.onWait });
  if (!fetched.ok) {
    Logger.log((fetched.pending ? '⏳ ' : '⚠️ ') + fetched.error);
    return Object.assign(none, { ok: false, pending: !!fetched.pending, error: fetched.error });
  }
  let report;
  try { report = readIbkrReport(fetched.xml); } catch (error) { report = { error: String(error) }; }
  if (report.error) {
    Logger.log('⚠️ IBKR report not read: ' + report.error);
    return Object.assign(none, { ok: false, pending: false, error: 'IBKR report not read: ' + report.error });
  }
  const started = ledgerValues.slice(1).some(r => String(r[LG.ACCOUNT] || '').trim() === IBKR_ACCOUNT);
  const events = (started ? [] : ibkrStartSnapshot(report)).concat(report.events);
  Logger.log('IBKR: report ' + report.from + ' to ' + report.to + ' — ' + report.events.length + ' movement(s), ' +
    report.unread.length + ' not read' + (events.length > report.events.length ? ', plus the start Snapshot' : ''));
  return { ok: true, pending: false, error: '', events: events, unrecognized: report.unread, readIds: report.readIds, report: report };
}

/**
 * v1.1.80: everything here counts on IBKR's report covering 30 days, so a day missed (the report not ready, a run cut
 * off) is read the next day. Reported: the report the 6 AM run got covered ONE day ("2026-11-03 to 2026-11-03") while
 * the ones run by hand from the portal covered 30 — with a report of a few days, a missed day is lost. → '' or what to
 * do. Pure.
 */
const IBKR_MIN_REPORT_DAYS = 7;
function ibkrPeriodWarning(report) {
  if (!report || !report.from || !report.to) return '';
  const days = daysBetween(report.from, report.to) + 1;
  if (!(days > 0) || days >= IBKR_MIN_REPORT_DAYS) return '';
  return "IBKR's report covers only " + days + ' day' + (days === 1 ? '' : 's') + ' (' + report.from +
    (days > 1 ? ' to ' + report.to : '') + '): a day the update misses would not be read. In IBKR, edit the Flex Query ' +
    '(Performance & Reports › Flex Queries) and set its Period to "Last 30 Calendar Days".';
}

/** Keeps how the last read went (for 📘 Start here and the summary): when, whether it worked, how many rows were new. */
function recordIbkrRead(r, fresh) {
  try {
    PropertiesService.getScriptProperties().setProperty(IBKR_LAST_READ_PROPERTY, JSON.stringify({ at: new Date().toISOString(),
      ok: !!r.ok, pending: !!r.pending, error: r.ok ? '' : String(r.error || ''), rows: fresh || 0,
      to: r.report ? r.report.to : '', unread: r.unrecognized ? r.unrecognized.length : 0,
      period: r.report ? ibkrPeriodWarning(r.report) : '' }));
  } catch (error) { /* only a status */ }
}

/** Checks the inputs of the Connect IBKR window → an error sentence, or null. Pure. */
function validateIbkrConnection(input, hasSavedToken) {
  if (!input || typeof input !== 'object') return 'Nothing received.';
  if (!/^\d{4,12}$/.test(String(input.queryId || '').trim())) return 'The Query ID is the number IBKR shows next to the query (digits only).';
  const token = String(input.token || '').trim();
  if (!token && !hasSavedToken) return 'Paste the token from IBKR (Flex Web Service Configuration).';
  if (token && !/^[A-Za-z0-9]{10,64}$/.test(token)) return 'The token is the code IBKR shows in Flex Web Service Configuration (letters and digits only).';
  const expires = String(input.expires || '').trim();   // v1.1.89
  if (expires && !isIbkrDateKey(expires)) return 'The expiry date is the day IBKR shows for the token, as yyyy-mm-dd (or leave it empty).';
  return null;
}

/**
 * v1.1.89 (asked): a warning before the token expires. IBKR's API doesn't say when a token expires (it only answers
 * error 1012 once it has), so the date IBKR shows next to the token is typed in 🔗 Connect IBKR and kept in the script
 * properties. From IBKR_TOKEN_WARN_DAYS before it, the run summary, the daily email and 📘 Start here say so.
 */
const IBKR_TOKEN_EXPIRES_PROPERTY = 'IBKR_FLEX_TOKEN_EXPIRES';
const IBKR_TOKEN_WARN_DAYS = 14;
function isIbkrDateKey(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
/** → null, or { tone: 'warn'|'error', title, text } when the token expires within IBKR_TOKEN_WARN_DAYS or has. Pure, ASCII. */
function ibkrTokenNotice(expiresKey, todayKey) {
  if (!isIbkrDateKey(expiresKey) || !isIbkrDateKey(todayKey)) return null;
  const days = daysBetween(todayKey, expiresKey);
  if (days > IBKR_TOKEN_WARN_DAYS) return null;
  const renew = 'generate a new one in IBKR (Performance & Reports > Flex Queries > Flex Web Service Configuration) and save it, ' +
    'with its new expiry date, in Connect IBKR (Tracker menu).';
  if (days < 0) {
    return { tone: 'error', title: 'Interactive Brokers: the token expired on ' + expiresKey,
      text: "IBKR's token expired on " + expiresKey + ': its report is not read until you ' + renew };
  }
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'in ' + days + ' days';
  return { tone: 'warn', title: 'Interactive Brokers: the token expires ' + when,
    text: "IBKR's token expires " + when + ' (' + expiresKey + '): ' + renew };
}
/** The saved expiry date ('' if none). */
function ibkrTokenExpires() {
  try { return String(PropertiesService.getScriptProperties().getProperty(IBKR_TOKEN_EXPIRES_PROPERTY) || ''); } catch (error) { return ''; }
}
/** The notice for today, or null (IBKR not connected, no date saved, or far off). */
function ibkrTokenWarning(now) {
  if (!isIbkrConnected()) return null;
  return ibkrTokenNotice(ibkrTokenExpires(), normalizeDateForCompare(now || new Date()));
}

/** Menu "🔗 Connect IBKR": the Query ID and the token. The token is never sent back to the window. */
function openIbkrDialog() {
  const c = ibkrConnection();
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html = HtmlService.createHtmlOutput(`
<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 18px 20px; color: #1F2937; font-size: 14px; }
  label { display: block; font-weight: 600; font-size: 13px; margin: 14px 0 5px; }
  input { width: 100%; box-sizing: border-box; padding: 9px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 14px; }
  .hint { font-size: 12px; color: #6B7280; margin-top: 5px; line-height: 1.4; }
  .intro { font-size: 13px; line-height: 1.5; margin: 0 0 4px; }
  button { margin-top: 18px; width: 100%; padding: 11px; border: 0; border-radius: 7px; background: #0F766E; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  button.secondary { background: #fff; color: #B91C1C; border: 1px solid #FCA5A5; margin-top: 10px; padding: 8px; font-size: 13px; }
  button:disabled { opacity: .6; }
  #status { display: none; margin-top: 12px; padding: 10px; border-radius: 6px; font-size: 13px; }
  #status.error { display: block; background: #FDECEC; color: #B91C1C; } #status.info { display: block; background: #EAF1FE; color: #1D4ED8; }
</style></head><body>
  <p class="intro">The tracker reads Interactive Brokers through a <b>Flex Query</b> report: deposits, trades, dividends and
    positions, once a day. The token can only read reports — it cannot trade or move money.</p>
  <label for="queryId">Query ID</label>
  <input id="queryId" inputmode="numeric" placeholder="e.g. 1234567" value="${esc(c.queryId)}">
  <div class="hint">IBKR › Performance &amp; Reports › Flex Queries: the number next to your Activity Flex Query.</div>
  <label for="token">Token</label>
  <input id="token" type="password" autocomplete="off" placeholder="${c.token ? 'A token is saved — leave empty to keep it' : 'Paste the token'}">
  <div class="hint">Same page › Flex Web Service Configuration. It is kept in the script properties, never in a sheet.
    It expires on the date IBKR shows: then generate a new one and save it here.</div>
  <label for="expires">Token expires on (optional)</label>
  <input id="expires" type="date" value="${esc(ibkrTokenExpires())}">
  <div class="hint">The date IBKR shows next to the token. ${IBKR_TOKEN_WARN_DAYS} days before it, the daily email, the update
    summary and Start here remind you to renew it. With a new token, change it too.</div>
  <button id="save" onclick="save()">Save and test</button>
  ${c.token ? '<button class="secondary" id="remove" onclick="removeIt()">Disconnect IBKR (delete the saved token)</button>' : ''}
  <div id="status"></div>
<script>
  function el(id) { return document.getElementById(id); }
  function fail(m) { el('status').className = 'error'; el('status').textContent = m; el('save').disabled = false; }
  function save() {
    const e = { queryId: el('queryId').value.trim(), token: el('token').value.trim(), expires: el('expires').value.trim() };
    if (!/^[0-9]{4,12}$/.test(e.queryId)) return fail('The Query ID is digits only.');
    if (e.expires && !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(e.expires)) return fail('Pick the expiry date in the calendar, or leave it empty.');
    el('save').disabled = true;
    el('status').className = 'info';
    el('status').textContent = 'Saving and asking IBKR for the report (up to 2 minutes) — the result pops up in the sheet. This window will close.';
    google.script.run.withFailureHandler(function(err) { fail('Error: ' + err); }).saveIbkrConnection(e);
    setTimeout(function() { google.script.host.close(); }, 1500);
  }
  function removeIt() {
    el('remove').disabled = true;
    google.script.run.withFailureHandler(function(err) { fail('Error: ' + err); }).removeIbkrConnection();
    setTimeout(function() { google.script.host.close(); }, 800);
  }
</script></body></html>`).setWidth(460).setHeight(c.token ? 620 : 570);
  SpreadsheetApp.getUi().showModalDialog(html, '🔗 Connect IBKR');
}

/** Saves the connection, then asks IBKR for the report and says what came. */
function saveIbkrConnection(input) {
  const saved = ibkrConnection();
  const problem = validateIbkrConnection(input, !!saved.token);
  if (problem) { safeAlert('❌ IBKR not connected: ' + problem); return false; }
  const props = PropertiesService.getScriptProperties();
  const connection = { queryId: String(input.queryId).trim(), token: String(input.token || '').trim() || saved.token };
  props.setProperty(IBKR_QUERY_PROPERTY, connection.queryId);
  props.setProperty(IBKR_TOKEN_PROPERTY, connection.token);
  // v1.1.89: the window shows the saved date, so an empty field means none
  const expires = String(input.expires || '').trim();
  if (expires) props.setProperty(IBKR_TOKEN_EXPIRES_PROPERTY, expires);
  else props.deleteProperty(IBKR_TOKEN_EXPIRES_PROPERTY);
  const expiryLine = '\n\n' + (expires ? '📅 Token expires on ' + expires + ': you are reminded ' + IBKR_TOKEN_WARN_DAYS + ' days before.'
    : '📅 No expiry date saved: add the one IBKR shows for the token to be reminded before it expires.');
  Logger.log('IBKR: connection saved (query ' + connection.queryId + ')');
  safeToast('Asking IBKR for the report...', '🔗 IBKR', -1);
  const result = fetchIbkrFlexStatement(connection, {
    onWait: () => safeToast('Waiting for IBKR to prepare the report (up to 2 minutes)...', '🔗 IBKR', -1) });
  safeToast('Done.', '🔗 IBKR', 3);
  // v1.1.162 (reported): 📘 Start here kept showing the read that failed with the old token
  const last = ibkrLastRead();
  if (!result.ok && !result.pending) recordIbkrRead(result, 0);
  else if (last && !last.ok) props.deleteProperty(IBKR_LAST_READ_PROPERTY);
  if (!result.ok) {
    safeAlert((result.pending ? '⏳ IBKR connection saved: the token and the Query ID work.\n\n' + result.error
      : '⚠️ IBKR connection saved, but the test failed.\n\n' + result.error) + expiryLine);
    return false;
  }
  const s = summarizeFlexStatement(result.xml);
  safeAlert('✅ IBKR connected.\n\n' +
    'Report' + (s.account ? ' of account ' + s.account : '') + (s.from ? ', ' + s.from + ' to ' + s.to : '') + ':\n' +
    '· ' + s.cashTransactions + ' cash transaction(s) (deposits, dividends, fees)\n' +
    '· ' + s.trades + ' trade(s)\n' +
    '· ' + s.openPositions + ' open position(s)\n' +
    '· ' + s.cashReport + ' cash balance row(s)' +
    (s.statements !== 1 ? '\n\n⚠️ The report has ' + s.statements + ' statements — the query should cover one account.'
      : '\n\nThey go to the Investment Ledger with the next update (6 AM), or now with 📊 Tracker › 📈 Refresh Investments.') +
    expiryLine);
  return true;
}

function removeIbkrConnection() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(IBKR_TOKEN_PROPERTY);
  props.deleteProperty(IBKR_QUERY_PROPERTY);
  props.deleteProperty(IBKR_PENDING_PROPERTY);
  props.deleteProperty(IBKR_TOKEN_EXPIRES_PROPERTY);   // v1.1.89
  props.deleteProperty(IBKR_LAST_READ_PROPERTY);   // v1.1.162
  safeAlert('🔌 IBKR disconnected: the token and the Query ID were deleted from the script.\n' +
    'What was already read stays in the Investment Ledger. To revoke the token itself, do it in IBKR.');
  return true;
}

/** v1.1.80: what a run says about IBKR besides its warnings (a failed read is one of those) → lines. Pure. */
function ibkrRunLine(ibkr) {
  const lines = [];
  if (!ibkr) return lines;
  if (ibkr.pending) lines.push('⏳ IBKR: its report was not ready yet — the next update collects it (or 📈 Refresh Investments in a few minutes).');
  if (ibkr.unread) lines.push('🔎 IBKR: ' + ibkr.unread + ' row(s) of its report not read — see the Unrecognized sheet');
  return lines;
}

// ====================================================================================================
// 11_split.gs
// ====================================================================================================

/**
 * ✂️ SPLIT TRANSACTION — v1.1.80
 *
 * One movement shared among several categories (requested: a roommate's transfer that paid back several October
 * expenses; a supermarket purchase that was half food, half things for the house). The row itself stays, with the
 * reserved category Split (never spending, never income: isReservedCategory), so it still pairs with its statement row
 * or its email and nothing is saved twice. Its PARTS are new rows: same date, bank, type, currency and email subject,
 * "↳ <merchant>", each with its own category and amount, adding up to the row's; their id is "split:<row id>:<n>".
 *  - A part is never a notice for pairing (buildExistingIndex), nor a ride alert or a reversal's original.
 *  - Recategorize keeps the row's Split (no rule gives it) and each part's category (set by hand: AUTO_NONE).
 *  - Splitting again replaces the parts; "Undo the split" deletes them and gives the row the category the tracker
 *    would give it.
 *  - 📘 Start here warns about parts that no longer add up to their row, parts without their row, and a Split without
 *    parts (e.g. "Split" typed by hand).
 */
const SPLIT_ID_PREFIX = 'split:';
const SPLIT_PART_MARK = '↳ ';
const SPLIT_TYPES = { 'Transaction': true, 'Transfer': true, 'Incoming': true };
const SPLIT_MAX_PARTS = 12;

function isSplitPart(id) { return String(id === null || id === undefined ? '' : id).indexOf(SPLIT_ID_PREFIX) === 0; }
/** The id of the row a part belongs to ("split:<row id>:<n>" → "<row id>"). */
function splitParentId(partId) { return String(partId).slice(SPLIT_ID_PREFIX.length).replace(/:\d+$/, ''); }
function splitCents(n) { return Math.round(Math.abs(Number(n) || 0) * 100); }

/** The Transactions id of the selected row: in Transactions, Bank Transfers or Incoming Transfers. */
function splitSelectedId() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  const name = sheet.getName();
  const row = sheet.getActiveCell().getRow();
  if (row < 2) throw new Error('Select a row (not the header) in Transactions, Bank Transfers or Incoming Transfers, then try again.');
  let col = 0;
  if (name === TRANSACTIONS_SHEET) col = TX_COL.MESSAGE_ID + 1;
  else if (name === 'Bank Transfers' || name === INCOMING_SHEET) col = TRANSFERS_HEADERS.length;   // the hidden Id
  else throw new Error('Select the row to split in Transactions, Bank Transfers or Incoming Transfers (now on "' + name + '").');
  const id = String(sheet.getRange(row, col).getValue() || '').trim();
  if (!id) throw new Error('This row has no Id yet (typed by hand and not saved). Run 📊 Tracker › 🔄 Monitor Gmail Now, then split it.');
  return id;
}

/** Everything the window needs about a row (or the row a part belongs to). Throws a message for the user. */
function splitContext(id) {
  const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  const values = tx && tx.getLastRow() > 1 ? tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues() : [];
  const parentId = isSplitPart(id) ? splitParentId(id) : String(id);
  const row = values.find(r => String(r[TX_COL.MESSAGE_ID] || '') === parentId);
  if (!row) throw new Error('That row is not in Transactions any more (Id ' + parentId + ').');
  const type = row[TX_COL.TYPE] || 'Transaction';
  if (!SPLIT_TYPES[type]) throw new Error('A ' + type + ' is not split: only purchases, transfers sent and money received.');
  if (!(splitCents(row[TX_COL.AMOUNT]) > 0)) throw new Error('A row without an amount cannot be split.');
  const parts = values.filter(r => isSplitPart(r[TX_COL.MESSAGE_ID]) && splitParentId(r[TX_COL.MESSAGE_ID]) === parentId)
    .map(r => ({ category: String(r[TX_COL.CATEGORY] || ''), amount: splitCents(r[TX_COL.AMOUNT]) / 100,
      date: normalizeDateForCompare(r[TX_COL.DATE]) }));   // v1.1.80: a date per part (requested)
  let custom = [];
  try { custom = getCustomCategoryNames(getConfig().email); } catch (error) { custom = []; }
  return {
    id: parentId, date: normalizeDateForCompare(row[TX_COL.DATE]), bank: String(row[TX_COL.BANK] || ''),
    merchant: String(row[TX_COL.MERCHANT] || ''), amount: splitCents(row[TX_COL.AMOUNT]) / 100,
    currency: String(row[TX_COL.CURRENCY] || 'DOP'), type: type, category: String(row[TX_COL.CATEGORY] || ''), parts: parts,
    categories: getCategories().concat(custom, [EXCLUDE_CATEGORY, INVESTMENT_CATEGORY])
  };
}

/** A part's date as typed ("yyyy-mm-dd", or empty: the row's) → that day's key, or null when it isn't a real day. */
function splitPartDay(text, rowDay) {
  const t = String(text === null || text === undefined ? '' : text).trim();
  if (!t) return rowDay;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? t : null;
}

/** Parts as typed → [{category, cents, day}], or a message saying what is wrong. `rowDay`: the row's yyyy-mm-dd. Pure. */
function validateSplitParts(parts, totalCents, rowDay) {
  const list = (parts || []).map(p => ({ category: String(p && p.category || '').trim(), cents: Math.round(Number(p && p.amount) * 100),
    day: splitPartDay(p && p.date, rowDay || '') }));
  if (list.length < 2) return { error: 'A split needs at least 2 parts.' };
  if (list.length > SPLIT_MAX_PARTS) return { error: 'At most ' + SPLIT_MAX_PARTS + ' parts.' };
  if (list.some(p => !p.category)) return { error: 'Every part needs a category.' };
  if (list.some(p => p.category.toUpperCase() === SPLIT_CATEGORY.toUpperCase())) return { error: 'A part cannot be "' + SPLIT_CATEGORY + '".' };
  if (list.some(p => !(p.cents > 0))) return { error: 'Every part needs an amount above 0.' };
  const bad = list.find(p => p.day === null);
  if (bad) return { error: 'A part\'s date is not a date (' + bad.category + '): use the calendar, or leave it empty for the row\'s date.' };
  // at most a year from the row's date, by the calendar (the same day a year before or after): a typo (2062) is caught
  const shift = n => (Number(rowDay.slice(0, 4)) + n) + rowDay.slice(4);
  const far = rowDay ? list.find(p => p.day && (p.day < shift(-1) || p.day > shift(1))) : null;
  if (far) return { error: 'A part\'s date (' + far.day + ') is more than a year from the row\'s (' + rowDay + ').' };
  const sum = list.reduce((a, p) => a + p.cents, 0);
  if (sum !== totalCents) return { error: 'The parts add up to ' + (sum / 100).toFixed(2) + '; the row is ' + (totalCents / 100).toFixed(2) + '.' };
  return { parts: list };
}

/** Deletes the parts of a row (bottom up, so row numbers stay right). Returns how many. */
function deleteSplitParts(tx, parentId) {
  if (tx.getLastRow() < 2) return 0;
  const ids = tx.getRange(2, TX_COL.MESSAGE_ID + 1, tx.getLastRow() - 1, 1).getValues().map(r => String(r[0] || ''));
  let n = 0;
  for (let i = ids.length - 1; i >= 0; i--) {
    if (isSplitPart(ids[i]) && splitParentId(ids[i]) === parentId) { tx.deleteRow(i + 2); n++; }
  }
  return n;
}

/** Splits the row with this id into these parts ([{category, amount}]): replaces any earlier parts. → {ok, message}. */
function saveSplit(id, parts) {
  const result = withRunLock(() => {
    const ctx = splitContext(id);
    const checked = validateSplitParts(parts, Math.round(ctx.amount * 100), ctx.date);
    if (checked.error) return { ok: false, message: checked.error };
    const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
    deleteSplitParts(tx, ctx.id);
    const values = tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues();
    const i = values.findIndex(r => String(r[TX_COL.MESSAGE_ID] || '') === ctx.id);
    const row = values[i];
    const sign = Number(row[TX_COL.AMOUNT]) < 0 ? -1 : 1;
    const description = String(row[TX_COL.DESCRIPTION] || row[TX_COL.MERCHANT] || '').replace(OWN_ACCOUNT_SUFFIX, '');
    const now = new Date().toISOString();
    // v1.1.80: each part on its own day (noon, as the rows typed by hand and the statements' rows)
    const partDate = day => { const p = day.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
    const rows = checked.parts.map((p, n) => transactionToRow({
      date: partDate(p.day), bank: row[TX_COL.BANK], merchant: SPLIT_PART_MARK + row[TX_COL.MERCHANT], amount: sign * p.cents / 100,
      currency: row[TX_COL.CURRENCY], category: p.category, autoCategory: AUTO_NONE, description: SPLIT_PART_MARK + description,
      subject: row[TX_COL.SUBJECT], timestamp: now, isCredit: row[TX_COL.IS_CREDIT] === 'YES' || row[TX_COL.IS_CREDIT] === true,
      isCashback: false, type: row[TX_COL.TYPE] || 'Transaction', reversal: false, timeKey: '', txRef: '',
      messageId: SPLIT_ID_PREFIX + ctx.id + ':' + (n + 1) }));
    tx.getRange(i + 2, TX_COL.CATEGORY + 1).setValue(SPLIT_CATEGORY);
    tx.getRange(tx.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    sortSheetByDateDesc(tx, TX_COL.DATE + 1);   // each part where its date goes, not at the end (reported)
    try { rebuildDerivedSheets(); } catch (error) { Logger.log('Split saved; the transfer sheets update at the next run: ' + error); }
    Logger.log('✂️ Split ' + ctx.id + ' into ' + rows.length + ' parts');
    safeToast(rows.length + ' parts saved — the row stays as "' + SPLIT_CATEGORY + '".', '✂️ Split', 6);
    return { ok: true, message: '✂️ Split into ' + rows.length + ' parts: ' + checked.parts.map(p => p.category + ' ' +
      (p.cents / 100).toFixed(2)).join(', ') + '. The Dashboard counts the parts; the row stays (as "' + SPLIT_CATEGORY + '").' };
  });
  return result || { ok: false, message: 'Another run is in progress — try again when it finishes.' };
}

/** Deletes the parts and gives the row the category the tracker would give it. → {ok, message}. */
function removeSplit(id) {
  const result = withRunLock(() => {
    const ctx = splitContext(id);
    const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
    const n = deleteSplitParts(tx, ctx.id);
    const values = tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues();
    const i = values.findIndex(r => String(r[TX_COL.MESSAGE_ID] || '') === ctx.id);
    let rules = {};
    try { rules = getUserCustomRules(getConfig().email); } catch (error) { rules = {}; }
    let keywords = [];
    try { keywords = investmentDepositKeywords(); } catch (error) { keywords = []; }
    const row = values[i].slice();
    row[TX_COL.CATEGORY] = '';
    const category = computeRecategorization(row, rules, keywords).category || '';
    tx.getRange(i + 2, TX_COL.CATEGORY + 1).setValue(category);
    tx.getRange(i + 2, TX_COL.AUTO_CATEGORY + 1).setValue(category || AUTO_NONE);
    try { rebuildDerivedSheets(); } catch (error) { Logger.log('Split undone; the transfer sheets update at the next run: ' + error); }
    safeToast(n + ' part(s) deleted.', '✂️ Split undone', 6);
    return { ok: true, message: '✂️ Split undone: ' + n + ' part(s) deleted' + (category ? '; the row is "' + category + '" again.' : '.') };
  });
  return result || { ok: false, message: 'Another run is in progress — try again when it finishes.' };
}

/** Rows whose split no longer holds: parts that don't add up, parts without their row, a Split without parts. Pure. */
function splitProblems(values) {
  const rows = (values || []).filter(r => r && r[TX_COL.MESSAGE_ID] !== undefined);
  const byId = {}, parts = {};
  rows.forEach(r => {
    const id = String(r[TX_COL.MESSAGE_ID] || '');
    if (isSplitPart(id)) (parts[splitParentId(id)] = parts[splitParentId(id)] || []).push(r);
    else if (id) byId[id] = r;
  });
  const out = [];
  Object.keys(parts).forEach(pid => {
    const parent = byId[pid];
    const sum = parts[pid].reduce((a, r) => a + splitCents(r[TX_COL.AMOUNT]), 0);
    if (!parent) out.push({ kind: 'orphan', merchant: String(parts[pid][0][TX_COL.MERCHANT] || ''), date: normalizeDateForCompare(parts[pid][0][TX_COL.DATE]) });
    else if (String(parent[TX_COL.CATEGORY] || '').trim().toUpperCase() !== SPLIT_CATEGORY.toUpperCase())
      out.push({ kind: 'notSplit', merchant: String(parent[TX_COL.MERCHANT] || ''), date: normalizeDateForCompare(parent[TX_COL.DATE]) });
    else if (sum !== splitCents(parent[TX_COL.AMOUNT]))
      out.push({ kind: 'sum', merchant: String(parent[TX_COL.MERCHANT] || ''), date: normalizeDateForCompare(parent[TX_COL.DATE]) });
  });
  Object.keys(byId).forEach(id => {
    const r = byId[id];
    if (String(r[TX_COL.CATEGORY] || '').trim().toUpperCase() === SPLIT_CATEGORY.toUpperCase() && !parts[id])
      out.push({ kind: 'noParts', merchant: String(r[TX_COL.MERCHANT] || ''), date: normalizeDateForCompare(r[TX_COL.DATE]) });
  });
  return out;
}

/** ✂️ Split transaction: the window for the selected row. */
function openSplitDialog() {
  let ctx;
  try { ctx = splitContext(splitSelectedId()); } catch (error) { safeAlert('✂️ ' + (error && error.message ? error.message : error)); return; }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const data = JSON.stringify(ctx).replace(/</g, '\\u003c');
  const html = HtmlService.createHtmlOutput(`
<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 16px 20px; color: #1F2937; font-size: 14px; }
  .row { font-size: 13px; background: #F3F4F6; border-radius: 6px; padding: 9px 11px; line-height: 1.5; }
  .row b { font-size: 15px; }
  .part { display: flex; gap: 8px; margin-top: 8px; align-items: center; }
  select { flex: 1; min-width: 0; padding: 8px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 14px; }
  input { padding: 8px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 14px; }
  input.amount { width: 105px; text-align: right; } input.day { width: 132px; font-size: 13px; }
  .cols { display: flex; gap: 8px; margin-top: 12px; font-size: 11px; color: #6B7280; text-transform: uppercase; letter-spacing: .03em; }
  .cols span:first-child { flex: 1; } .cols .c-day { width: 150px; } .cols .c-amt { width: 123px; text-align: right; } .cols .c-x { width: 28px; }
  .x { background: none; border: 0; color: #9CA3AF; font-size: 18px; cursor: pointer; width: 28px; }
  .add { margin-top: 10px; background: none; border: 1px dashed #9CA3AF; border-radius: 6px; padding: 7px; width: 100%; color: #374151; cursor: pointer; }
  #left { margin-top: 12px; font-size: 13px; font-weight: 600; }
  #left.ok { color: #047857; } #left.off { color: #B91C1C; }
  .hint { font-size: 12px; color: #6B7280; margin-top: 8px; line-height: 1.4; }
  button.main { margin-top: 14px; width: 100%; padding: 11px; border: 0; border-radius: 7px; background: #0F766E; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  button.main:disabled { opacity: .5; cursor: default; }
  button.undo { margin-top: 8px; width: 100%; padding: 8px; background: #fff; color: #B91C1C; border: 1px solid #FCA5A5; border-radius: 7px; font-size: 13px; cursor: pointer; }
  #status { display: none; margin-top: 12px; padding: 9px; border-radius: 6px; font-size: 13px; line-height: 1.4; }
  #status.error { display: block; background: #FDECEC; color: #B91C1C; } #status.info { display: block; background: #EAF1FE; color: #1D4ED8; }
</style></head><body>
  <div class="row"><b>${esc(ctx.currency)} ${esc(ctx.amount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','))}</b> · ${esc(ctx.date)} · ${esc(ctx.bank)}<br>${esc(ctx.merchant)}</div>
  <div class="cols"><span>Category</span><span class="c-day">Date</span><span class="c-amt">Amount</span><span class="c-x"></span></div>
  <div id="parts"></div>
  <button class="add" id="add" onclick="addPart()">+ Add a part</button>
  <div id="left"></div>
  <div class="hint">The row stays (as "${SPLIT_CATEGORY}"), so it still matches its statement or email. The parts count in the
    Dashboard and the summaries, each in its category.</div>
  <div id="status"></div>
  <button class="main" id="save" onclick="save()" disabled>Save the split</button>
  ${ctx.parts.length ? '<button class="undo" id="undo" onclick="undoSplit()">Undo the split (delete the parts)</button>' : ''}
<script>
  var DATA = ${data};
  function el(id) { return document.getElementById(id); }
  function money(c) { return (c / 100).toFixed(2).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ','); }   // \\ : this page is a template literal
  function cents(v) { var n = parseFloat(String(v).replace(/,/g, '')); return isNaN(n) ? NaN : Math.round(n * 100); }
  function addPart(category, amount, day) {
    var div = document.createElement('div'); div.className = 'part';
    var sel = document.createElement('select');
    var blank = document.createElement('option'); blank.value = ''; blank.textContent = 'Category...'; sel.appendChild(blank);
    DATA.categories.forEach(function (c) { var o = document.createElement('option'); o.value = c; o.textContent = c; sel.appendChild(o); });
    sel.value = category || '';
    var dt = document.createElement('input'); dt.type = 'date'; dt.className = 'day'; dt.value = day || DATA.date;   // v1.1.80
    dt.title = 'The day this part counts on (the row stays on ' + DATA.date + ')';
    var inp = document.createElement('input'); inp.className = 'amount'; inp.inputMode = 'decimal'; inp.placeholder = '0.00';
    inp.value = amount ? Number(amount).toFixed(2) : '';
    var x = document.createElement('button'); x.className = 'x'; x.textContent = '×'; x.title = 'Remove this part';
    x.addEventListener('click', function () { div.remove(); update(); });
    sel.addEventListener('change', update); inp.addEventListener('input', update);
    div.appendChild(sel); div.appendChild(dt); div.appendChild(inp); div.appendChild(x); el('parts').appendChild(div);
    update();
  }
  function parts() {
    return Array.prototype.map.call(document.querySelectorAll('.part'), function (d) {
      return { category: d.querySelector('select').value, amount: cents(d.querySelector('input.amount').value) / 100,
        date: d.querySelector('input.day').value };
    });
  }
  function update() {
    var list = parts(), total = Math.round(DATA.amount * 100), sum = 0, ok = list.length >= 2;
    list.forEach(function (p) { var c = Math.round(p.amount * 100); if (!p.category || !(c > 0)) ok = false; else sum += c; });
    var left = total - sum;
    el('left').textContent = left === 0 ? 'Adds up to ' + DATA.currency + ' ' + money(total) :
      (left > 0 ? 'Left to assign: ' : 'Over by: ') + DATA.currency + ' ' + money(Math.abs(left));
    el('left').className = left === 0 ? 'ok' : 'off';
    el('save').disabled = !(ok && left === 0);
  }
  // the message sits right above the button and is scrolled into view: with many parts it was below the fold (reported)
  function say(kind, m) { var s = el('status'); s.className = kind; s.textContent = m; s.scrollIntoView({ block: 'nearest' }); }
  function busy(on) { el('save').disabled = on; el('add').disabled = on; if (el('undo')) el('undo').disabled = on; if (!on) update(); }
  function fail(m) { say('error', m); busy(false); }
  // a failure of the connection to Google (reported: an HTTP 500 while the split was saved): the server may have
  // finished anyway, and saving again replaces the parts, so trying again is safe
  function lost(e) {
    fail('Google did not answer (' + e + '). The split may have been saved anyway: check the rows in the sheet, or press ' +
      'the button again — saving again replaces the parts, it never adds them twice.');
  }
  function done(r) { if (r && r.ok) { google.script.host.close(); } else { fail(r && r.message ? r.message : 'Not saved.'); } }
  function save() {
    busy(true);
    say('info', 'Saving... the window closes when it is done.');
    google.script.run.withSuccessHandler(done).withFailureHandler(lost).saveSplit(DATA.id, parts());
  }
  function undoSplit() {
    busy(true);
    say('info', 'Deleting the parts... the window closes when it is done.');
    google.script.run.withSuccessHandler(done).withFailureHandler(lost).removeSplit(DATA.id);
  }
  if (DATA.parts.length) DATA.parts.forEach(function (p) { addPart(p.category, p.amount, p.date); });
  else { addPart(DATA.category && DATA.category !== '${SPLIT_CATEGORY}' ? DATA.category : '', ''); addPart('', ''); }
</script></body></html>`).setWidth(560).setHeight(620);
  SpreadsheetApp.getUi().showModalDialog(html, '✂️ Split transaction');
}

// ====================================================================================================
// 12_pdfDecrypt.gs
// ====================================================================================================

/**
 * PASSWORD-PROTECTED PDFs — v1.1.97
 *
 * Opens a bank statement that asks for a password (the cédula, in BDI's and Popular's), inside Apps Script and with no
 * service: PDF's "Standard security handler", in plain JavaScript. Three kinds, all from real statements: RC4 40 bits
 * (Popular), RC4 128 bits (BDI's card) and AES-256 (BDI's accounts); AES-128, the one in between, is here too.
 * Only the streams are decrypted (the text is there); pictures are skipped.
 *
 * The password is kept in the USER properties: only the Google account that saved it can read it — the script
 * properties (where the IBKR token is) can be read by anyone who can edit the sheet. It is never written to a sheet,
 * the log or an email, and the Wizard never gets it back (only whether there is one).
 */
const PDF_PASSWORD_PROPERTY = 'PDF_STATEMENT_PASSWORD';
const PDF_PASSWORD_HELP = '📊 Tracker › Setup Wizard › Password of your PDF statements';

function pdfPassword() {
  try { return String(PropertiesService.getUserProperties().getProperty(PDF_PASSWORD_PROPERTY) || ''); } catch (error) { return ''; }
}

/** What the Wizard sends: { value } to save it, { remove: true } to delete it; anything else keeps what is saved. */
function savePdfPassword(input) {
  const value = String(input && input.value || '').trim(), remove = !!(input && input.remove);
  if (!value && !remove) return;
  const props = PropertiesService.getUserProperties();
  if (remove) props.deleteProperty(PDF_PASSWORD_PROPERTY); else props.setProperty(PDF_PASSWORD_PROPERTY, value);
}

/* ---------- hashes ---------- */
function pdfBytes(latin1) { const b = new Uint8Array(latin1.length); for (let i = 0; i < b.length; i++) b[i] = latin1.charCodeAt(i) & 255; return b; }
function pdfConcat(list) {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0));
  let at = 0;
  list.forEach(b => { out.set(b, at); at += b.length; });
  return out;
}
/** A message padded to whole blocks: 0x80, zeros and its length in bits (little or big endian). */
function pdfHashPad(msg, block, lengthBytes, little) {
  const total = Math.ceil((msg.length + 1 + lengthBytes) / block) * block, out = new Uint8Array(total);
  out.set(msg); out[msg.length] = 0x80;
  let bits = msg.length * 8;
  for (let i = 0; i < 6; i++) { out[little ? total - 8 + i : total - 1 - i] = bits % 256; bits = Math.floor(bits / 256); }
  return out;
}

const PDF_MD5_SHIFTS = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
function pdfMd5(msg) {
  const p = pdfHashPad(msg, 64, 8, true), h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476], w = new Int32Array(16);
  for (let off = 0; off < p.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = p[off + 4 * i] | p[off + 4 * i + 1] << 8 | p[off + 4 * i + 2] << 16 | p[off + 4 * i + 3] << 24;
    let a = h[0], b = h[1], c = h[2], d = h[3];
    for (let i = 0; i < 64; i++) {
      const r = i >> 4;
      const f = r === 0 ? (b & c) | (~b & d) : r === 1 ? (d & b) | (~d & c) : r === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const g = r === 0 ? i : r === 1 ? (5 * i + 1) % 16 : r === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
      const x = (a + f + (Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0) + w[g]) | 0, s = PDF_MD5_SHIFTS[r][i % 4];
      a = d; d = c; c = b; b = (b + (x << s | x >>> (32 - s))) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = h[i >> 2] >>> (8 * (i % 4));
  return out;
}

/** SHA-2's constants are the fractions of the primes' roots: worked out once, as [high, low] 32-bit halves. */
let pdfShaCache = null;
function pdfShaConstants() {
  if (pdfShaCache) return pdfShaCache;
  const primes = [];
  for (let n = 2; primes.length < 80; n++) if (primes.every(p => n % p)) primes.push(n);
  const root = (prime, k) => {   // floor(prime^(1/k) · 2^64), its low 64 bits
    const target = BigInt(prime) << BigInt(64 * k);
    let lo = BigInt(0), hi = BigInt(1) << BigInt(70);
    while (hi - lo > BigInt(1)) { const mid = (lo + hi) >> BigInt(1); if ((k === 2 ? mid * mid : mid * mid * mid) <= target) lo = mid; else hi = mid; }
    return [Number((lo >> BigInt(32)) & BigInt(0xffffffff)) | 0, Number(lo & BigInt(0xffffffff)) | 0];
  };
  pdfShaCache = { k: primes.map(p => root(p, 3)), iv: primes.slice(0, 16).map(p => root(p, 2)) };
  return pdfShaCache;
}

function pdfSha256(msg) {
  const c = pdfShaConstants(), p = pdfHashPad(msg, 64, 8, false), h = c.iv.slice(0, 8).map(x => x[0]), w = new Int32Array(64);
  const rot = (x, n) => x >>> n | x << (32 - n);
  for (let off = 0; off < p.length; off += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = p[off + 4 * i] << 24 | p[off + 4 * i + 1] << 16 | p[off + 4 * i + 2] << 8 | p[off + 4 * i + 3]; continue; }
      const x = w[i - 15], y = w[i - 2];
      w[i] = w[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ x >>> 3) + w[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ y >>> 10);
    }
    const v = h.slice();
    for (let i = 0; i < 64; i++) {
      const t1 = v[7] + (rot(v[4], 6) ^ rot(v[4], 11) ^ rot(v[4], 25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + c.k[i][0] + w[i] | 0;
      const t2 = (rot(v[0], 2) ^ rot(v[0], 13) ^ rot(v[0], 22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2])) | 0;
      v.pop(); v.unshift(t1 + t2 | 0); v[4] = v[4] + t1 | 0;
    }
    for (let i = 0; i < 8; i++) h[i] = h[i] + v[i] | 0;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = h[i >> 2] >>> (24 - 8 * (i % 4));
  return out;
}

/** SHA-512, or SHA-384 (other initial values, 48 bytes) — 64-bit sums on pairs of 32-bit halves. */
function pdfSha512(msg, is384) {
  const c = pdfShaConstants(), p = pdfHashPad(msg, 128, 16, false), iv = is384 ? c.iv.slice(8, 16) : c.iv.slice(0, 8);
  const hh = new Int32Array(8), hl = new Int32Array(8), wh = new Int32Array(80), wl = new Int32Array(80);
  iv.forEach((x, i) => { hh[i] = x[0]; hl[i] = x[1]; });
  const rh = (h, l, n) => n < 32 ? h >>> n | l << (32 - n) : l >>> (n - 32) | h << (64 - n);   // the high half, rotated right n
  const vh = new Int32Array(8), vl = new Int32Array(8);
  for (let off = 0; off < p.length; off += 128) {
    for (let i = 0; i < 80; i++) {
      if (i < 16) {
        const o = off + 8 * i;
        wh[i] = p[o] << 24 | p[o + 1] << 16 | p[o + 2] << 8 | p[o + 3]; wl[i] = p[o + 4] << 24 | p[o + 5] << 16 | p[o + 6] << 8 | p[o + 7];
        continue;
      }
      const ah = wh[i - 15], al = wl[i - 15], bh = wh[i - 2], bl = wl[i - 2];
      const s0h = rh(ah, al, 1) ^ rh(ah, al, 8) ^ ah >>> 7, s0l = rh(al, ah, 1) ^ rh(al, ah, 8) ^ (al >>> 7 | ah << 25);
      const s1h = rh(bh, bl, 19) ^ rh(bh, bl, 61) ^ bh >>> 6, s1l = rh(bl, bh, 19) ^ rh(bl, bh, 61) ^ (bl >>> 6 | bh << 26);
      const lo = (wl[i - 16] >>> 0) + (s0l >>> 0) + (wl[i - 7] >>> 0) + (s1l >>> 0);
      wl[i] = lo; wh[i] = wh[i - 16] + s0h + wh[i - 7] + s1h + Math.floor(lo / 4294967296);
    }
    vh.set(hh); vl.set(hl);
    for (let i = 0; i < 80; i++) {
      const eh = vh[4], el = vl[4], ah = vh[0], al = vl[0];
      const lo1 = (vl[7] >>> 0) + ((rh(el, eh, 14) ^ rh(el, eh, 18) ^ rh(el, eh, 41)) >>> 0) + (((el & vl[5]) ^ (~el & vl[6])) >>> 0) +
        (c.k[i][1] >>> 0) + (wl[i] >>> 0);
      const hi1 = vh[7] + (rh(eh, el, 14) ^ rh(eh, el, 18) ^ rh(eh, el, 41)) + ((eh & vh[5]) ^ (~eh & vh[6])) + c.k[i][0] + wh[i] +
        Math.floor(lo1 / 4294967296) | 0;
      const lo2 = ((rh(al, ah, 28) ^ rh(al, ah, 34) ^ rh(al, ah, 39)) >>> 0) + (((al & vl[1]) ^ (al & vl[2]) ^ (vl[1] & vl[2])) >>> 0);
      const hi2 = (rh(ah, al, 28) ^ rh(ah, al, 34) ^ rh(ah, al, 39)) + ((ah & vh[1]) ^ (ah & vh[2]) ^ (vh[1] & vh[2])) + Math.floor(lo2 / 4294967296) | 0;
      for (let k = 7; k > 0; k--) { vh[k] = vh[k - 1]; vl[k] = vl[k - 1]; }
      const t1 = lo1 | 0, t2 = lo2 | 0, e = (vl[4] >>> 0) + (t1 >>> 0), a = (t1 >>> 0) + (t2 >>> 0);
      vl[4] = e; vh[4] = vh[4] + hi1 + Math.floor(e / 4294967296);
      vl[0] = a; vh[0] = hi1 + hi2 + Math.floor(a / 4294967296);
    }
    for (let i = 0; i < 8; i++) { const lo = (hl[i] >>> 0) + (vl[i] >>> 0); hl[i] = lo; hh[i] = hh[i] + vh[i] + Math.floor(lo / 4294967296); }
  }
  const out = new Uint8Array(is384 ? 48 : 64);
  for (let i = 0; i < out.length; i++) out[i] = (i % 8 < 4 ? hh : hl)[i >> 3] >>> (24 - 8 * (i % 4));
  return out;
}

/* ---------- ciphers ---------- */
function pdfRc4(key, data) {
  const s = new Uint8Array(256), out = new Uint8Array(data.length);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t; }
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255; j = (j + s[i]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t;
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

let pdfAesCache = null;
function pdfAesTables() {
  if (pdfAesCache) return pdfAesCache;
  const sbox = new Uint8Array(256), inv = new Uint8Array(256), exp = new Uint8Array(510), log = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { exp[i] = exp[i + 255] = x; log[x] = i; x ^= (x << 1) ^ (x & 128 ? 0x11b : 0); }   // powers of 3
  for (let i = 0; i < 256; i++) {
    const q = i ? exp[255 - log[i]] : 0;
    sbox[i] = 0x63 ^ q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4);
    inv[sbox[i]] = i;
  }
  const times = n => { const t = new Uint8Array(256); for (let i = 1; i < 256; i++) t[i] = exp[log[i] + log[n]]; return t; };
  pdfAesCache = { sbox: sbox, inv: inv, m2: times(2), m3: times(3), m9: times(9), m11: times(11), m13: times(13), m14: times(14) };
  return pdfAesCache;
}

function pdfAesKey(key) {
  const T = pdfAesTables(), nk = key.length / 4, rounds = nk + 6, w = new Uint8Array(16 * (rounds + 1));
  w.set(key);
  for (let i = nk, rcon = 1; i < 4 * (rounds + 1); i++) {
    let t = [w[4 * i - 4], w[4 * i - 3], w[4 * i - 2], w[4 * i - 1]];
    if (i % nk === 0) { t = [T.sbox[t[1]] ^ rcon, T.sbox[t[2]], T.sbox[t[3]], T.sbox[t[0]]]; rcon = T.m2[rcon]; }
    else if (nk > 6 && i % nk === 4) t = t.map(x => T.sbox[x]);
    for (let k = 0; k < 4; k++) w[4 * i + k] = w[4 * (i - nk) + k] ^ t[k];
  }
  return { w: w, rounds: rounds };
}

/** AES in CBC over whole blocks, without padding. */
function pdfAesCbc(key, iv, data, decrypt) {
  const T = pdfAesTables(), ks = pdfAesKey(key), w = ks.w, n = data.length - data.length % 16, out = new Uint8Array(n);
  const s = new Uint8Array(16), t = new Uint8Array(16), prev = new Uint8Array(iv);
  for (let off = 0; off < n; off += 16) {
    if (!decrypt) {
      for (let i = 0; i < 16; i++) s[i] = data[off + i] ^ prev[i] ^ w[i];
      for (let r = 1; r <= ks.rounds; r++) {
        for (let i = 0; i < 16; i++) t[i] = T.sbox[s[(i + 4 * (i % 4)) % 16]];   // SubBytes + ShiftRows
        for (let c = 0; c < 16; c += 4) {
          const a = t[c], b = t[c + 1], d = t[c + 2], e = t[c + 3], last = r === ks.rounds;
          s[c] = (last ? a : T.m2[a] ^ T.m3[b] ^ d ^ e) ^ w[16 * r + c];
          s[c + 1] = (last ? b : a ^ T.m2[b] ^ T.m3[d] ^ e) ^ w[16 * r + c + 1];
          s[c + 2] = (last ? d : a ^ b ^ T.m2[d] ^ T.m3[e]) ^ w[16 * r + c + 2];
          s[c + 3] = (last ? e : T.m3[a] ^ b ^ d ^ T.m2[e]) ^ w[16 * r + c + 3];
        }
      }
      for (let i = 0; i < 16; i++) out[off + i] = prev[i] = s[i];
      continue;
    }
    for (let i = 0; i < 16; i++) s[i] = data[off + i] ^ w[16 * ks.rounds + i];
    for (let r = ks.rounds - 1; r >= 0; r--) {
      for (let i = 0; i < 16; i++) t[(i + 4 * (i % 4)) % 16] = T.inv[s[i]];
      for (let i = 0; i < 16; i++) t[i] ^= w[16 * r + i];
      if (!r) { s.set(t); break; }
      for (let c = 0; c < 16; c += 4) {
        const a = t[c], b = t[c + 1], d = t[c + 2], e = t[c + 3];
        s[c] = T.m14[a] ^ T.m11[b] ^ T.m13[d] ^ T.m9[e]; s[c + 1] = T.m9[a] ^ T.m14[b] ^ T.m11[d] ^ T.m13[e];
        s[c + 2] = T.m13[a] ^ T.m9[b] ^ T.m14[d] ^ T.m11[e]; s[c + 3] = T.m11[a] ^ T.m13[b] ^ T.m9[d] ^ T.m14[e];
      }
    }
    for (let i = 0; i < 16; i++) { out[off + i] = s[i] ^ prev[i]; prev[i] = data[off + i]; }
  }
  return out;
}

/** A stream encrypted with AES: 16 bytes of IV, then the data with its padding. */
function pdfAesStream(key, data) {
  if (data.length < 32) return new Uint8Array(0);
  const out = pdfAesCbc(key, data.subarray(0, 16), data.subarray(16), true), pad = out[out.length - 1];
  return pad >= 1 && pad <= 16 ? out.slice(0, out.length - pad) : out;
}

/* ---------- the Standard security handler ---------- */
const PDF_PASSWORD_PAD = [0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
  0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A];
function pdfSameBytes(a, b, n) { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; }

/** The hash of revision 6 (PDF 2.0, algorithm 2.B); revision 5 is its first step alone. */
function pdfHashR6(password, salt, revision, user) {
  const extra = user || new Uint8Array(0);   // the owner's password also hashes /U
  let k = pdfSha256(pdfConcat([password, salt, extra]));
  if (revision < 6) return k;
  for (let i = 0, last = 0; i < 64 || last > i - 32; i++) {
    const one = pdfConcat([password, k, extra]), k1 = new Uint8Array(one.length * 64);
    for (let r = 0; r < 64; r++) k1.set(one, r * one.length);
    const e = pdfAesCbc(k.subarray(0, 16), k.subarray(16, 32), k1, false);
    let mod = 0;
    for (let b = 0; b < 16; b++) mod += e[b];
    k = mod % 3 === 0 ? pdfSha256(e) : pdfSha512(e, mod % 3 === 1);
    last = e[e.length - 1];
  }
  return k.slice(0, 32);
}

/** The file's key for this password, or null when it isn't the password. `enc` is the /Encrypt dictionary. Pure. */
function pdfFileKey(enc, id, password) {
  const O = pdfBytes(enc.O.s), U = pdfBytes(enc.U.s), R = enc.R;
  if (enc.V >= 5) {
    const pass = pdfBytes(unescape(encodeURIComponent(password))).slice(0, 127);
    const u48 = U.slice(0, 48);
    // the owner's password opens it too, as in any PDF reader
    if (pdfSameBytes(pdfHashR6(pass, O.subarray(32, 40), R, u48), O, 32)) {
      return pdfAesCbc(pdfHashR6(pass, O.subarray(40, 48), R, u48), new Uint8Array(16), pdfBytes(enc.OE.s), true);
    }
    if (!pdfSameBytes(pdfHashR6(pass, U.subarray(32, 40), R), U, 32)) return null;
    return pdfAesCbc(pdfHashR6(pass, U.subarray(40, 48), R), new Uint8Array(16), pdfBytes(enc.UE.s), true);
  }
  const pad = pdfBytes(String.fromCharCode.apply(null, PDF_PASSWORD_PAD)), n = enc.V === 1 ? 5 : (enc.Length || 40) / 8;
  const P = enc.P | 0, parts = [pdfConcat([pdfBytes(password), pad]).slice(0, 32), O.slice(0, 32), Uint8Array.from([P, P >> 8, P >> 16, P >> 24]), id];
  if (R >= 4 && enc.EncryptMetadata === false) parts.push(Uint8Array.from([255, 255, 255, 255]));
  let key = pdfMd5(pdfConcat(parts)).slice(0, n);
  if (R >= 3) for (let i = 0; i < 50; i++) key = pdfMd5(key).slice(0, n);
  let check = R >= 3 ? pdfMd5(pdfConcat([pad, id])) : pad;
  check = pdfRc4(key, check);
  if (R >= 3) for (let i = 1; i < 20; i++) check = pdfRc4(key.map(b => b ^ i), check);
  return pdfSameBytes(check, U, R >= 3 ? 16 : 32) ? key : null;
}

/**
 * The PDF's decrypter — (data, object number, generation) → data — or an Error that says what to do. `text` is the file
 * as latin1 and `objs` its objects (pdfObjects, 09_pdfText.gs).
 */
function pdfDecrypter(text, objs, password) {
  // the newest trailer that names it: "/Encrypt 142 0 R" (or the dictionary itself) and the file's /ID
  const at = text.lastIndexOf('/Encrypt');
  const ref = pdfParseValue(text, at + '/Encrypt'.length).v;
  const enc = ref.ref !== undefined ? (objs[ref.ref] || {}).dict : ref;
  const idAt = text.lastIndexOf('/ID');
  const id = idAt === -1 ? null : pdfParseValue(text, idAt + 3).v;
  if (!enc || !enc.Filter || enc.Filter.n !== 'Standard' || !enc.O || !enc.U) throw new Error('the PDF is password-protected in a way this tracker cannot open');
  let cipher = 'RC4';
  if (enc.V >= 4) {
    const filter = enc.StmF && enc.CF && enc.CF[enc.StmF.n], cfm = filter && filter.CFM ? filter.CFM.n : 'None';
    cipher = { V2: 'RC4', AESV2: 'AES128', AESV3: 'AES256' }[cfm];
    if (cipher === 'RC4' || cipher === 'AES128') enc.Length = 128;
  }
  if (!cipher || [1, 2, 4, 5].indexOf(enc.V) === -1) throw new Error('the PDF is password-protected in a way this tracker cannot open (V' + enc.V + ')');
  if (!password) throw new Error('the PDF is password-protected — save its password in ' + PDF_PASSWORD_HELP + ' (banks use your cédula)');
  const idBytes = pdfBytes(Array.isArray(id) && id[0] && id[0].s || '');
  const digits = password.replace(/[\s-]/g, '');   // "001-1234567-8": the banks ask for it without dashes
  const key = pdfFileKey(enc, idBytes, digits) || (digits !== password ? pdfFileKey(enc, idBytes, password) : null);
  if (!key) throw new Error('the saved password does not open this PDF — check it in ' + PDF_PASSWORD_HELP);
  return (data, n, gen) => {
    if (cipher === 'AES256') return pdfAesStream(key, data);
    const salt = [n, n >> 8, n >> 16, gen, gen >> 8].concat(cipher === 'AES128' ? [0x73, 0x41, 0x6c, 0x54] : []);
    const k = pdfMd5(pdfConcat([key, Uint8Array.from(salt)])).slice(0, Math.min(16, key.length + 5));
    return cipher === 'AES128' ? pdfAesStream(k, data) : pdfRc4(k, data);
  };
}

// ====================================================================================================
// 13_promotions.gs
// ====================================================================================================

/**
 * PROMOTIONS — v1.1.101
 *
 * The banks' temporary offers (a % back at a merchant or in a category, some days of the week, until a date) from two
 * places: the shared list in the repository (data/promotions.json, PROMOTIONS_URL: BANESCO, BDI and LAFISE, read from the
 * banks' sites by a scheduled task and reviewed in a pull request before it counts — v1.1.102), and the "Promotions"
 * sheet, one row each, typed by hand. Each bank's page is read outside Apps Script: in December 2026 BANESCO's page has
 * its promotions as text, LAFISE publishes a JSON file, BDI's are a picture; Popular's and BHD's refuse automated requests.
 *
 * The daily summary reads the sheet: the promotions of your banks running today, and, for yesterday's purchases, a
 * promotion of another of your cards that would have given more back. Only your configured banks and cards count, and
 * a promotion out of its dates is left out by itself.
 */
const PROMOTIONS_SHEET = 'Promotions';
const PROMOTIONS_HEADERS = ['Bank', 'Card (empty = any)', 'Category', 'Merchant keyword', '% back', 'Days (empty = every day)',
  'From', 'Until', 'Cap (RD$)', 'Notes / link'];
const PROMO_COL = { BANK: 0, CARD: 1, CATEGORY: 2, MERCHANT: 3, RATE: 4, DAYS: 5, FROM: 6, UNTIL: 7, CAP: 8, NOTES: 9 };
const PROMO_SUMMARY_MAX = 8;
const PROMOTIONS_URL = 'https://raw.githubusercontent.com/joaquinganan/agentic-fin-tracker/main/data/promotions.json';

// days by their first letters, Spanish or English: "Lunes", "mar", "Fri", "sáb"
const PROMO_DAY_WORDS = [['DOM', 'SUN'], ['LUN', 'MON'], ['MAR', 'TUE'], ['MIE', 'WED'], ['JUE', 'THU'], ['VIE', 'FRI'], ['SAB', 'SAT']];
function promoDayNumber(word) {
  const w = String(word || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().slice(0, 3);
  return PROMO_DAY_WORDS.findIndex(pair => pair.indexOf(w) !== -1);
}

/** "Mon", "martes y jueves", "Fri-Sun", "viernes a domingo" → the days (0 = Sunday), all seven when empty; null if not read. Pure. */
function parsePromoDays(text) {
  const t = String(text || '').trim();
  if (!t) return [0, 1, 2, 3, 4, 5, 6];
  const days = [];
  const parts = t.split(/\s*(?:,|;|\/|\by\b|\band\b|&)\s*/i).filter(Boolean);
  for (const part of parts) {
    const range = part.split(/\s*(?:-|–|\ba\b|\bal\b|\bto\b)\s*/i).filter(Boolean);
    const ends = range.map(promoDayNumber);
    if (!ends.length || ends.length > 2 || ends.some(d => d === -1)) return null;
    for (let d = ends[0]; ; d = (d + 1) % 7) { if (days.indexOf(d) === -1) days.push(d); if (d === ends[ends.length - 1]) break; }
  }
  return days.sort();
}

/** A date cell (a Date, or "yyyy-mm-dd") → "yyyy-mm-dd", '' when empty, null when it isn't a date. Pure. */
function promoDay(value) {
  if (value === '' || value === null || value === undefined) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') return isNaN(value) ? null : normalizeDateForCompare(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  return m ? m[0] : null;
}

/**
 * The sheet's values (with its header row) → { promotions, problems }. A row needs a bank, a % (15 or 0.15) and a
 * category or a merchant keyword; days and dates must be readable. A row that isn't is named in `problems`. Pure.
 */
function parsePromotionRows(values) {
  const out = { promotions: [], problems: [] };
  (values || []).slice(1).forEach((r, i) => {
    const row = i + 2, bank = String(r[PROMO_COL.BANK] || '').trim().toUpperCase();
    if (!r.some(c => String(c === null || c === undefined ? '' : c).trim())) return;
    let rate = Number(String(r[PROMO_COL.RATE]).replace('%', '').trim());
    if (rate >= 1) rate /= 100;
    const category = String(r[PROMO_COL.CATEGORY] || '').trim(), merchant = String(r[PROMO_COL.MERCHANT] || '').trim();
    const days = parsePromoDays(r[PROMO_COL.DAYS]), from = promoDay(r[PROMO_COL.FROM]), until = promoDay(r[PROMO_COL.UNTIL]);
    const problem = BANK_ORDER.indexOf(bank) === -1 ? 'the bank is not one of ' + BANK_ORDER.join(', ') :
      !(rate > 0 && rate < 1) ? 'the % back is not a number between 0 and 100' :
      !category && !merchant ? 'it needs a category or a merchant keyword' :
      category && !DEFAULT_CATEGORIES[category] ? '"' + category + '" is not a category' :
      days === null ? 'the days are not read (write them as "Mon", "martes", "Fri-Sun"…)' :
      from === null || until === null ? 'a date is not yyyy-mm-dd' : '';
    if (problem) { out.problems.push('row ' + row + ': ' + problem); return; }
    out.promotions.push({ row: row, bank: bank, cards: String(r[PROMO_COL.CARD] || '').split(/\s*,\s*/).filter(Boolean),
      categories: category ? [category] : [], merchants: merchant ? [merchant] : [], title: merchant || category,
      rate: rate, days: days, from: from, until: until, cap: Number(r[PROMO_COL.CAP]) > 0 ? Number(r[PROMO_COL.CAP]) : null,
      min: null, minPer: null, notes: String(r[PROMO_COL.NOTES] || '').trim() });
  });
  return out;
}

/**
 * v1.1.102: the shared list (data/promotions.json, version 1) → { promotions, problems }, the same promotions as the
 * sheet's. Each needs an id, one of the banks, a rate between 0 and 1, a category or merchant, and its dates. Pure.
 */
function parsePromotionJson(text) {
  const out = { promotions: [], problems: [], banks: {} };
  let data;
  try { data = JSON.parse(text); } catch (error) { out.problems.push('the shared list is not valid JSON'); return out; }
  if (!data || data.version !== 1 || !Array.isArray(data.promotions)) { out.problems.push('the shared list is not version 1'); return out; }
  // v1.1.106: per bank, the last month whose promotions it published ("yyyy-mm") and when its site was last checked
  out.banks = {};
  Object.keys(data.banks || {}).forEach(b => {
    const x = data.banks[b] || {};
    if (BANK_ORDER.indexOf(b) !== -1 && /^\d{4}-\d{2}$/.test(String(x.published || ''))) out.banks[b] = { published: x.published, checked: String(x.checked || '') };
  });
  const day = v => (v === null || v === undefined ? '' : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null);
  const list = v => (Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : null);
  data.promotions.forEach((p, i) => {
    const id = String(p && p.id || '#' + (i + 1)), cards = list(p.cards), categories = list(p.categories), merchants = list(p.merchants);
    const days = Array.isArray(p.days) && p.days.length ? p.days.map(Number) : [0, 1, 2, 3, 4, 5, 6];
    const from = day(p.from), until = day(p.until);
    const problem = BANK_ORDER.indexOf(String(p.bank)) === -1 ? 'unknown bank' : !(p.rate > 0 && p.rate < 1) ? 'rate is not between 0 and 1' :
      !cards || !categories || !merchants ? 'cards, categories and merchants must be lists' :
      !categories.length && !merchants.length ? 'no category or merchant' :
      categories.some(c => !DEFAULT_CATEGORIES[c]) ? 'unknown category' : days.some(d => !(d >= 0 && d <= 6)) ? 'days are not 0-6' :
      from === null || until === null || !until ? 'dates are not yyyy-mm-dd (until is required)' : '';
    if (problem) { out.problems.push(id + ': ' + problem); return; }
    out.promotions.push({ id: id, bank: p.bank, title: String(p.title || ''), cards: cards, categories: categories, merchants: merchants,
      rate: Number(p.rate), days: days, from: from, until: until, min: Number(p.min) > 0 ? Number(p.min) : null,
      minPer: p.minPer === 'purchase' ? 'purchase' : p.minPer ? 'period' : null, cap: Number(p.cap) > 0 ? Number(p.cap) : null,
      notes: String(p.notes || ''), source: String(p.source || '') });
  });
  return out;
}

const promoCardKey = name => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * The card of yours a promotion is for ({bank, name}), or null when you don't have it. No cards listed: any of the bank's.
 * A listed name matches a card whose name contains it ("Clásica" → "Visa Clásica"): BANESCO's promotions name
 * Clásica, Gold, Platinum and Black, so its Super Cashback, which they exclude, gets none.
 */
function promoCard(promo, cards) {
  const mine = (cards || []).filter(c => String(c.bank || '').toUpperCase() === promo.bank);
  if (!(promo.cards || []).length) return mine[0] || null;
  return mine.find(c => promo.cards.some(n => promoCardKey(n) && promoCardKey(c.name).indexOf(promoCardKey(n)) !== -1)) || null;
}

/** The promotions running on a day ("yyyy-mm-dd") for your cards, best first. Pure. */
function activePromotions(promotions, dayKey, cards) {
  const weekday = new Date(Number(dayKey.slice(0, 4)), Number(dayKey.slice(5, 7)) - 1, Number(dayKey.slice(8, 10)), 12).getDay();
  return (promotions || []).filter(p => (!p.from || p.from <= dayKey) && (!p.until || dayKey <= p.until) && p.days.indexOf(weekday) !== -1)
    .map(p => Object.assign({}, p, { cardOf: promoCard(p, cards) })).filter(p => p.cardOf).sort((a, b) => b.rate - a.rate);
}

/** Whether a promotion covers a purchase: its merchant keyword in the merchant, or its category. */
function promoCovers(promo, item) {
  if (isCashWithdrawal(item)) return false;   // v1.1.169
  const text = normalizeKeyword(item.merchant);
  return promo.merchants.some(m => keywordMatches(text, m)) || promo.categories.indexOf(item.category) !== -1;
}

const PROMO_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "yyyy-mm-dd" → "Dec 12". */
function promoShortDay(key) { return PROMO_MONTHS[Number(key.slice(5, 7)) - 1] + ' ' + Number(key.slice(8, 10)); }

/** "Groceries · until Dec 31 · min RD$500 a purchase · cap RD$1,000" — what a promotion covers and its terms. The days of
 *  the week are left out (v1.1.103): the summary lists the ones running today. */
function describePromotion(p) {
  return [p.title || p.merchants.concat(p.categories).join(', '), p.until ? 'until ' + promoShortDay(p.until) : '', p.min ? 'min ' + summaryMoney(p.min) + (p.minPer === 'purchase' ? ' a purchase' : '') : '',
    p.cap ? 'cap ' + summaryMoney(p.cap) : ''].filter(Boolean).join(' · ');
}

/**
 * For the daily summary → { today: [{card, items: [text…]}], tips: [{text}] }: the promotions of your cards running today,
 * one group per card (v1.1.103; the best promotion first, and the card with the best one first), and for each of
 * yesterday's purchases, a promotion of yesterday that gives more than the card used did (its own promotions included). Pure.
 */
function promotionSummary(promotions, todayKey, dayKey, items, cards) {
  const card = p => p.bank + (p.cardOf && p.cardOf.name ? ' ' + p.cardOf.name : '');
  const today = [];
  activePromotions(promotions, todayKey, cards).slice(0, PROMO_SUMMARY_MAX).forEach(p => {
    let group = today.find(g => g.card === card(p));
    if (!group) today.push(group = { card: card(p), items: [], promos: [] });
    group.items.push(summaryPct(p.rate) + ' back · ' + describePromotion(p));
    group.promos.push(p);   // v1.1.135: for the grouped email
  });
  const yesterday = activePromotions(promotions, dayKey, cards), tips = [], seen = {};
  (items || []).forEach(it => {
    if (it.type !== 'Transaction' || !(it.amount > 0) || seen[it.merchant]) return;
    const used = Math.max.apply(null, [0].concat((cards || []).filter(c => c.bank === it.bank).map(c => c.rate || 0))
      .concat(yesterday.filter(p => p.bank === it.bank && promoCovers(p, it)).map(p => p.rate)));
    // a minimum per purchase that this one doesn't reach: no promotion (one for the whole period may still be reached)
    const best = yesterday.find(p => promoCovers(p, it) && p.rate > used && !(p.minPer === 'purchase' && it.amount < p.min));
    if (!best) return;
    seen[it.merchant] = true;
    const back = Math.min(it.amount * best.rate, best.cap || Infinity);
    tips.push({ text: it.merchant + ' (' + summaryMoney(it.amount) + ' on ' + it.bank + '): a promotion gave ' + summaryPct(best.rate) +
      ' back with your ' + card(best) + ' that day — about ' + summaryMoney(back) + '.' });
  });
  return { today: today, tips: tips };
}

/** The sheet's promotions ({ promotions, problems }), or none when there is no sheet. */
function readPromotions(ss) {
  const sheet = ss.getSheetByName(PROMOTIONS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return { promotions: [], problems: [] };
  return parsePromotionRows(sheet.getDataRange().getValues());
}

/** v1.1.102: the shared list, fetched (one request); an empty list when it can't be read — the summary goes on without it. */
function fetchSharedPromotions() {
  return fetchSharedList().promotions;
}

/** v1.1.106: the shared list → { promotions, banks } (banks: the month each bank last published), fetched once per
 *  execution — the daily summary reads it for today's promotions and for a month newly published. */
let sharedListCache = null;
function fetchSharedList() {
  if (sharedListCache) return sharedListCache;
  const none = { promotions: [], banks: {} };
  try {
    const response = UrlFetchApp.fetch(PROMOTIONS_URL, { muteHttpExceptions: true });
    if (response.getResponseCode() !== 200) { Logger.log('Promotions: the shared list answered ' + response.getResponseCode()); return none; }
    const parsed = parsePromotionJson(response.getContentText());
    if (parsed.problems.length) Logger.log('Promotions: ' + parsed.problems.length + ' not read from the shared list: ' + parsed.problems.slice(0, 5).join('; '));
    sharedListCache = { promotions: parsed.promotions, banks: parsed.banks };
    return sharedListCache;
  } catch (error) {
    Logger.log('Promotions: the shared list could not be fetched (' + String(error).replace(/https?:\S+/g, '') + ')');
    return none;
  }
}

/** Both sources: the sheet's rows and the shared list. */
function allPromotions(ss) {
  return readPromotions(ss).promotions.concat(fetchSharedPromotions());
}

/** 📊 Tracker › 🏷️ Promotions: opens the sheet, made with its header, lists and formats the first time. */
function openPromotions() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(PROMOTIONS_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(PROMOTIONS_SHEET);
    const width = PROMOTIONS_HEADERS.length;
    sheet.getRange(1, 1, 1, width).setValues([PROMOTIONS_HEADERS]).setFontWeight('bold').setBackground('#1F3864').setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
    const rows = 200, list = (col, values) => sheet.getRange(2, col, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(values, true).setAllowInvalid(false).build());
    list(PROMO_COL.BANK + 1, BANK_ORDER);
    list(PROMO_COL.CATEGORY + 1, Object.keys(DEFAULT_CATEGORIES).filter(isSpendingCategory));
    sheet.getRange(2, PROMO_COL.FROM + 1, rows, 2).setNumberFormat('yyyy-mm-dd');
    sheet.getRange(2, PROMO_COL.RATE + 1, rows, 1).setNumberFormat('0"%"');
    [110, 150, 170, 170, 70, 170, 95, 95, 90, 360].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
    sheet.getRange(1, 1).setNote('One promotion per row: a % back at a merchant (its name as the bank writes it) or in a category, ' +
      'on some days, between two dates. Only your banks and cards (Setup Wizard) count. The daily summary lists the ones running ' +
      'today and says when a purchase would have earned more with another of your cards.');
    ensureSheetOrder();
  }
  ss.setActiveSheet(sheet);
  const problems = parsePromotionRows(sheet.getDataRange().getValues()).problems;
  if (problems.length) safeAlert('🏷️ Some promotions are not read:\n\n' + problems.slice(0, 10).join('\n'));
  return sheet;
}

// ====================================================================================================
// 14_rewards.gs
// ====================================================================================================

/**
 * CARD REWARDS IN THE SUMMARIES — v1.1.104; "Which card for what" from the same terms — v1.1.105
 *
 * What each card program pays, as rules the summaries can compute with (the Dashboard's "Which card for what" is the
 * same terms written for people): how far this calendar month is from a minimum or a cap, the card payments coming up,
 * the cashback a month left on the table, and the charges that repeat every month.
 *
 * Approximations, said where they show: the banks pay by the merchant's MCC, which alerts don't carry, so a rule
 * matches the tracker's category or the merchant's name; one tracker category can hold two of a program's (LAFISE
 * pays fast food from RD$2,000 and restaurants from RD$5,000: here "Restaurants & cafés" takes the higher minimum); and
 * purchases are told apart by bank, not by card, so a bank with two of your cards is left out of the month's progress.
 */

/**
 * Each card program's terms (CARD_PRODUCTS), the one source of v1.1.105's "Which card for what" and of the summaries'
 * computations. A rule names the kind of spending it pays (a row of SPENDING_KINDS), how a purchase is recognized
 * (categories or merchants; '*' for all; none: it only shows in the table, as when two kinds share one category), its
 * rate, the minimum spend of the calendar month below which the kind pays nothing (LAFISE 10/10), its cap per month, and
 * the words the table adds ("(shared with liquor)"). `rest`: what everything else earns (BHD Stars).
 */
const CARD_PROGRAMS = {
  LAFISE_CLASICA: { header: 'LAFISE 10/10', rules: [
    { kind: 'Restaurants', categories: ['Restaurants & cafés'], rate: 0.10, min: 5000, cap: 1000, note: 'fast food from RD$2,000' },
    { kind: 'Fast food', rate: 0.10, min: 2000, cap: 1000 },
    { kind: 'Gas stations', categories: ['Fuel & vehicle'], rate: 0.10, min: 5000, cap: 1000 },
    { kind: 'Telecommunications', categories: ['Phone & internet'], rate: 0.10, min: 3000, cap: 1000 },
    { kind: 'Taxi apps (Uber, DiDi)', categories: ['Ride apps & taxis'], rate: 0.10, min: 3000, cap: 500 },
    { kind: 'Salons & barbershops', categories: ['Personal care'], rate: 0.10, min: 1500, cap: 500 },
    { kind: 'Gyms', categories: ['Gym'], rate: 0.10, min: 1500, cap: 500 },
    { kind: 'Streaming', categories: ['Subscriptions'], rate: 0.10, min: 600, minText: 'US$10', cap: 500, note: 'US$10 minimum' },
    { kind: 'Cinema', merchants: ['CINE', 'CINEMA', 'CINEMAS'], rate: 0.10, min: 1000, cap: 500 },
    { kind: 'Couriers', rate: 0.10, min: 1000, cap: 500 },
    { kind: 'Electricity, water, public services', excluded: true }
  ], notes: ['LAFISE 10/10 — all or nothing per category: below the minimum in a calendar month that category earns RD$0. ' +
    'Total cap RD$7,000/month. Credited on the next statement. Excludes cash advances, taxes & public services, fees, gambling, balance transfers.'] },
  LAFISE_VISA_GOLD: { header: 'LAFISE Visa Gold 10/10', rules: [
    { kind: 'Supermarkets', categories: ['Groceries'], rate: 0.10, min: 10000, cap: 4000 },
    { kind: 'Restaurants', categories: ['Restaurants & cafés'], rate: 0.10, min: 3000, minNote: ' (with fast food)', cap: 1000, capNote: ' (shared)' },
    { kind: 'Fast food', rate: 0.10, min: 3000, minNote: ' (with restaurants)', cap: 1000, capNote: ' (shared)' },
    { kind: 'Gas stations', categories: ['Fuel & vehicle'], rate: 0.10, min: 5000, cap: 1000 },
    { kind: 'Telecommunications', categories: ['Phone & internet'], rate: 0.10, min: 1500, cap: 500 },
    { kind: 'Amazon', merchants: ['AMAZON'], rate: 0.10, min: 6000, minText: 'US$100', cap: 1000, note: 'US$100 minimum' },
    { kind: 'Insurance', categories: ['Insurance'], rate: 0.10, min: 1500, cap: 500 },
    { kind: 'Salons & barbershops', categories: ['Personal care'], rate: 0.10, min: 500, cap: 500 },
    { kind: 'Laundries', rate: 0.10, min: 500, cap: 500 },
    { kind: 'Streaming', categories: ['Subscriptions'], rate: 0.10, min: 500, cap: 500 },
    { kind: 'Cinema', merchants: ['CINE', 'CINEMA', 'CINEMAS'], rate: 0.10, min: 1000, cap: 500 },
    { kind: 'Electricity, water, public services', excluded: true }
  ], notes: ['LAFISE Visa Gold 10/10 — all or nothing per category: below the minimum in a calendar month that category earns RD$0. ' +
    'Total cap RD$10,000/month. Amazon counts by the merchant name ("AMAZON"), not its MCC. Credited on the next statement. ' +
    'Excludes cash advances, taxes & government services, fees, gambling, balance transfers.'] },
  BANESCO_SUPERCASHBACK: { header: 'BANESCO SuperCashBack', rules: [
    { kind: 'Supermarkets', categories: ['Groceries'], rate: 0.07, cap: 5000, capNote: ' (shared with liquor)' },
    { kind: 'Liquor stores', merchants: ['LICOR', 'LICORERIA', 'LICORMART'], rate: 0.07, text: '7% (supermarket cap)' },
    { kind: 'Electricity, water, public services', categories: ['Utilities'], rate: 0.07, cap: 2000 },
    { kind: 'Fast food', rate: 0.07, cap: 500 },
    { kind: 'Salons & barbershops', categories: ['Personal care'], rate: 0.07, cap: 1000, capNote: ' (with spa)' },
    { kind: 'Spa', rate: 0.07, text: '7% (salon cap)' }
  ], notes: ['BANESCO SuperCashBack — no minimum spend; caps are per calendar month (supermarkets + liquor share one cap, salons + spa share another). ' +
    'Credited on a later statement.'] },
  BHD_MIPAIS: { header: 'BHD Visa Mi País', rest: 'Stars', rules: [
    { kind: 'Pharmacies', categories: ['Health & pharmacy'], rate: 0.05 },
    { kind: 'Restaurants', categories: ['Restaurants & cafés'], rate: 0.05 },
    { kind: 'Fast food', rate: 0.05 },
    { kind: 'Ferretería Listo', merchants: ['FERRETERIA LISTO'], rate: 0.08, text: '8% (incl. 3% off at checkout)' },
    { kind: 'Tiendas Corripio', merchants: ['CORRIPIO'], rate: 0.06, text: '6% (incl. 3% off at checkout)' }
  ], notes: ['BHD Visa Mi País — from the product page: caps, minimums and the value of BHD Stars are not stated there. ' +
    'Only purchases with the credit card count (the Visa Débito Intl earns nothing).'] },
  BHD_LIFEMILES: { header: 'BHD Visa LifeMiles', rest: 'Miles', rules: [], milesPerUsd: 1 },   // v1.1.146: 1 per US$1 outside airlines
  // v1.1.108: no base cashback — 15–20% on set days at specific merchants (its yearly program and monthly promotions,
  // in the promotions block): shown, never the pick
  BDI_VISA_CLASICA: { header: 'BDI Visa Clásica', rest: '15–20% on set days and merchants', restPick: false, rules: [],
    notes: ['BDI Visa Clásica — no base cashback: 15–20% back on set days at specific merchants (BDI Beneficios, minimum per ' +
      'purchase, caps per month). Which ones, when: the promotions block below.'] },
  // v1.1.107: miles on everything, no cashback
  POPULAR_MILEAGEPLUS: { header: 'POPULAR MileagePlus', rest: 'Miles (1 per US$1)', rules: [], milesPerUsd: 1,
    notes: ['POPULAR Mastercard MileagePlus — 1 United MileagePlus mile per US$1 (or its RD$ equivalent) on every purchase; ' +
      '2,000 miles with the first use. Miles, not cashback: the pick names a cashback card where one pays.'] },
  SCOTIABANK_AMEX_GOLD: { header: 'Scotiabank Amex Gold', rest: 'Points', rules: [] },
  QIK_MASTERCARD: { header: 'QIK Mastercard', rules: [{ kind: 'Everything else', categories: ['*'], rate: 0.01 }],
    notes: ['QIK Mastercard — 1% on every purchase, no cap, credited weekly.'] }
};
// the rows of "Which card for what", in order: [kind, MCC, the tracker's category for it]
const SPENDING_KINDS = [
  ['Supermarkets', '5411', 'Groceries'], ['Liquor stores', '5921', 'Groceries'], ['Pharmacies', '—', 'Health & pharmacy'],
  ['Electricity, water, public services', '4900, 9399', 'Utilities'], ['Restaurants', '5812', 'Restaurants & cafés'],
  ['Fast food', '5814', 'Restaurants & cafés'], ['Gas stations', '5541, 5542', 'Fuel & vehicle'],
  ['Telecommunications', '4814, 4899', 'Phone & internet'], ['Taxi apps (Uber, DiDi)', '4121', 'Ride apps & taxis'],
  ['Salons & barbershops', '7230', 'Personal care'], ['Spa', '7298', 'Personal care'], ['Gyms', '7997', 'Gym'],
  ['Streaming', '5815, 5968', 'Subscriptions'], ['Cinema', '7832, 7922', 'Leisure & going out'], ['Couriers', '4215', 'Shopping & home'],
  ['Amazon', 'name "AMAZON"', 'Shopping & home'], ['Insurance', '6300', 'Insurance'], ['Laundries', '7210, 7211, 7216', 'Shopping & home'],
  ['Ferretería Listo', '—', 'Shopping & home'], ['Tiendas Corripio', '—', 'Shopping & home'],
  ['Everything else', '—', 'the rest']
];
const CARD_MATRIX_MAX_CARDS = 5;   // v1.1.108: 5 (the pick then takes N:O)
// with no card set up yet, the table shows these three programs (as before v1.1.105)
const CARD_MATRIX_DEFAULT = ['LAFISE_CLASICA', 'BANESCO_SUPERCASHBACK', 'BHD_MIPAIS'];
const CARD_MATRIX_MCC_NOTE = 'All programs pay by the merchant\'s MCC, which bank emails don\'t include — the tracker\'s categories are an ' +
  'approximation. Cashback arrives as a statement credit, never by email.';
const REWARDS_PROGRESS_MAX = 4;
const CARD_DUE_PROPERTY = 'CARD_STATEMENT_DUE';
const CARD_DUE_NOTICE_DAYS = 3;

/** A card's rules: its program's; for an "other" card, one rule for everything at the rate typed; for a card with no
 *  product (an older Dashboard's card table), its rate where the daily tips use it (CARD_TIP_RULES), as before. */
function cardRules(card) {
  if (card.product && CARD_PROGRAMS[card.product]) return CARD_PROGRAMS[card.product].rules.filter(r => !r.excluded).map(r => Object.assign({ label: r.kind }, r));
  if (!(card.rate > 0)) return [];
  if (card.product) return [{ label: 'Everything else', kind: 'Everything else', categories: ['*'], rate: card.rate }];
  return CARD_TIP_RULES.filter(r => r.bank === card.bank).map(r => ({ label: r.label, test: r.test, rate: card.rate }));
}

function ruleCovers(rule, item) {
  if (isCashWithdrawal(item)) return false;   // v1.1.169
  const text = normalizeKeyword(item.merchant);
  return (rule.test && rule.test.test(text)) || (rule.merchants || []).some(m => keywordMatches(text, m)) ||
    (rule.categories || []).some(c => c === '*' ? isSpendingCategory(item.category) : c === item.category);
}

/** v1.1.169: a cash withdrawal (Código Cash, TuEfectivo, an ATM) is spending, not a card purchase: no miles, no cashback. */
function isCashWithdrawal(r) { return r.category === 'Cash' || /\(cash withdrawal\)/i.test(String(r.merchant || '')); }

/** The rule of a card that pays most for a purchase, or null. Merchant rules first (they are more specific). */
function bestCardRule(card, item) {
  const rules = cardRules(card).filter(r => ruleCovers(r, item));
  return rules.sort((a, b) => (b.merchants ? 1 : 0) - (a.merchants ? 1 : 0) || b.rate - a.rate)[0] || null;
}

const rewardsDayKey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const rewardsDaysIn = (y, m) => new Date(y, m + 1, 0).getDate();   // m: 0-11

/**
 * The calendar month that contains `dayKey` → { start, end } ("yyyy-mm-dd"). Pure. v1.1.128: the banks compute the
 * base cashback (its minimums and caps) on the whole previous calendar month, not on the billing cycle that ends on the
 * statement day (v1.1.104 used the cycle: "RD$… more by Dec 14" for a card that closes on the 14th).
 */
function rewardsMonth(dayKey) {
  const y = Number(dayKey.slice(0, 4)), m = Number(dayKey.slice(5, 7)) - 1;
  return { start: dayKey.slice(0, 7) + '-01', end: rewardsDayKey(new Date(y, m, rewardsDaysIn(y, m), 12)) };
}

/**
 * Daily: how far this calendar month is from each rule's minimum or cap, for your cards → [{tone, text}], the nearest
 * minimum first. `rows`: [{day, bank, merchant, category, amount (DOP), type}]. Pure.
 */
function cycleProgress(rows, cards, dayKey) {
  const out = [];
  const perBank = {};
  (cards || []).forEach(c => { perBank[c.bank] = (perBank[c.bank] || 0) + 1; });
  (cards || []).filter(c => perBank[c.bank] === 1).forEach(card => {
    const cycle = rewardsMonth(dayKey);
    const mine = rows.filter(r => r.type === 'Transaction' && r.amount > 0 && r.bank === card.bank && r.day >= cycle.start && r.day <= dayKey);
    cardRules(card).filter(r => r.min || r.cap).forEach(rule => {
      const spent = mine.filter(r => ruleCovers(rule, r)).reduce((s, r) => s + r.amount, 0);
      if (!(spent > 0)) return;
      const name = card.bank + (card.name ? ' ' + card.name : '') + ' · ' + rule.label;
      const until = promoShortDay(cycle.end);
      if (rule.min && spent < rule.min) {
        const gap = rule.min - spent, back = Math.min(rule.min * rule.rate, rule.cap || Infinity);
        out.push({ gap: gap / rule.min, tone: 'info', card: card, share: spent / rule.min,
          // v1.1.127: the Dashboard card's line (the whole sentence beside the bar was cut)
          short: rule.label + ': ' + summaryMoney(spent) + ' of ' + summaryMoney(rule.min) + ' · ' + summaryMoney(gap) + ' more by ' + until,
          text: name + ': ' + summaryMoney(spent) + ' of ' + summaryMoney(rule.min) +
          ' this month. ' + summaryMoney(gap) + ' more by ' + until + ' and it all earns ' + summaryPct(rule.rate) +
          ' (at least ' + summaryMoney(back) + ' back); below it, nothing.' + (rule.note ? ' (' + rule.note + ')' : '') });
      } else if (rule.cap && spent * rule.rate >= rule.cap) {
        out.push({ gap: 2, tone: 'warn', card: card, share: 1, short: rule.label + ': cap reached (' + summaryMoney(rule.cap) + ' back) · until ' + until,
          text: name + ': cap reached (' + summaryMoney(rule.cap) + ' back, ' + summaryMoney(spent) +
          ' spent). Until ' + until + ' another card earns more there.' });
      }
    });
  });
  return out.sort((a, b) => a.gap - b.gap).slice(0, REWARDS_PROGRESS_MAX).map(x => ({ tone: x.tone, text: x.text, short: x.short, card: x.card, share: x.share }));
}

/**
 * v1.1.129: daily — for each of yesterday's purchases, a card of yours whose program pays more than the card used
 * (its program, or a promotion of that day for it) → [{text}]. The same rules as missedCashback. A minimum of the
 * calendar month counts the month so far on any card (as the monthly does); not reached yet, the tip says how far it is.
 * Promotions only count for the card used: a promotion of another card is promotionSummary's tip. Pure.
 */
const DAILY_TIP_MIN_BACK = 10;   // RD$: less than this back is not worth a tip
function dailyCardTips(items, cards, monthRows, promotions, dayKey) {
  const bought = monthRows.filter(r => r.type === 'Transaction' && r.amount > 0);
  // v1.1.136: a minimum counts that card's purchases (as "Card rewards this month" does) — it summed every bank's
  const spentUnder = (rule, bank) => bought.filter(r => r.bank === bank && ruleCovers(rule, r)).reduce((s, r) => s + r.amount, 0);
  const ruleOf = (card, item) => {
    const rule = bestCardRule(card, item);
    if (!rule) return null;
    const spent = rule.min ? spentUnder(rule, card.bank) : 0;
    return { rule: rule, card: card, reached: !rule.min || spent >= rule.min, spent: spent };
  };
  const promos = dayKey ? activePromotions(promotions, dayKey, cards) : [];
  const tips = [], seen = {};
  (items || []).forEach(it => {
    if (it.type !== 'Transaction' || !(it.amount > 0) || seen[it.merchant]) return;
    const used = Math.max.apply(null, [0].concat(cards.filter(c => c.bank === it.bank).map(c => {
      const r = ruleOf(c, it);
      return r && r.reached ? r.rule.rate : 0;
    })).concat(promos.filter(p => p.bank === it.bank && promoCovers(p, it) && !(p.minPer === 'purchase' && it.amount < p.min)).map(p => p.rate)));
    // v1.1.136 (reported: "a coffee on LAFISE: restaurants earn 5% with your BHD", under "RD$… more by Dec 31 and it all
    // earns 10%"): a purchase toward the used card's minimum not reached yet still earns its rate if the month gets
    // there — no tip unless another card pays more than that too
    const pending = Math.max.apply(null, [0].concat(cards.filter(c => c.bank === it.bank).map(c => {
      const r = ruleOf(c, it);
      return r && !r.reached ? r.rule.rate : 0;
    })));
    // another bank's card (two cards of one bank can't be told apart): the best that pays now; one whose minimum the
    // month hasn't reached only when the card used earned nothing (otherwise a tip for every purchase of the kind)
    const others = cards.filter(c => c.bank !== it.bank).map(c => ruleOf(c, it)).filter(r => r && r.rule.rate > Math.max(used, pending))
      .sort((a, b) => b.rule.rate - a.rule.rate);
    const best = others.find(r => r.reached) || (used === 0 ? others[0] : null);
    if (!best || it.amount * best.rule.rate < DAILY_TIP_MIN_BACK) return;
    seen[it.merchant] = true;
    const name = best.card.bank + (best.card.name ? ' ' + best.card.name : '');
    const kind = best.rule.label === 'Everything else' ? 'purchases like this' : best.rule.label.charAt(0).toLowerCase() + best.rule.label.slice(1);
    const head = it.merchant + ' (' + summaryMoney(it.amount) + ' on ' + it.bank + '): ' + kind + ' earn ' + summaryPct(best.rule.rate) +
      ' with your ' + name + ' card';
    tips.push({ text: best.reached ? head + ' — about ' + summaryMoney(it.amount * best.rule.rate) + ' back.'
      : head + ' once the month reaches ' + (best.rule.minText || summaryMoney(best.rule.min)) + ' there (' + summaryMoney(best.spent) + ' so far).' });
  });
  return tips;
}

/** The statements' due dates and balances ({bank: {cut, due, closing, minimum}}), kept when a statement is read. */
function readCardDues() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(CARD_DUE_PROPERTY) || '{}') || {}; } catch (error) { return {}; }
}
function rememberCardDue(bank, due) {
  if (!due || !due.due) return;
  try {
    const all = readCardDues();
    if (all[bank] && all[bank].cut > due.cut) return;   // an older statement read again keeps the newer one
    all[bank] = due;
    PropertiesService.getScriptProperties().setProperty(CARD_DUE_PROPERTY, JSON.stringify(all));
  } catch (error) { Logger.log('Card due date not kept: ' + error); }
}

/**
 * Daily: card payments due in the next CARD_DUE_NOTICE_DAYS days → [{tone, text}]. From the statement when one was read
 * (its balance and minimum; nothing once card payments since its cut cover the balance), otherwise from the payment day
 * in the Setup Wizard (nothing when the card was paid in the last 20 days). `payments`: [{day, bank, amount}]. Pure.
 */
function dueNotices(cards, dues, payments, todayKey) {
  const out = [], seen = {};
  const dayNum = k => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10))) / 86400000;
  const when = left => left === 0 ? 'today' : left === 1 ? 'tomorrow' : 'in ' + left + ' days';
  (cards || []).forEach(card => {
    if (seen[card.bank]) return;
    seen[card.bank] = true;
    const paidSince = from => (payments || []).filter(p => p.bank === card.bank && p.day >= from).reduce((s, p) => s + p.amount, 0);
    const st = (dues || {})[card.bank];
    if (st && st.due >= todayKey) {
      const left = dayNum(st.due) - dayNum(todayKey);
      if (left > CARD_DUE_NOTICE_DAYS || !(st.closing > 0) || paidSince(st.cut) >= st.closing - 0.01) return;
      out.push({ tone: left <= 1 ? 'warn' : 'info', text: card.bank + ' card payment due ' + when(left) + ' (' + promoShortDay(st.due) +
        '): ' + summaryMoney(st.closing) + (st.minimum ? ' (minimum ' + summaryMoney(st.minimum) + ')' : '') + ', from the statement of ' +
        promoShortDay(st.cut) + '.' });
      return;
    }
    if (!card.dueDay) return;
    const y = Number(todayKey.slice(0, 4)), m = Number(todayKey.slice(5, 7)) - 1, d = Number(todayKey.slice(8, 10));
    const dueThis = Math.min(card.dueDay, rewardsDaysIn(y, m));
    const due = d <= dueThis ? new Date(y, m, dueThis, 12) : new Date(y, m + 1, Math.min(card.dueDay, rewardsDaysIn(y, m + 1)), 12);
    const dueKey = rewardsDayKey(due), left = dayNum(dueKey) - dayNum(todayKey);
    const recent = rewardsDayKey(new Date(y, m, d - 20, 12));
    if (left > CARD_DUE_NOTICE_DAYS || paidSince(recent) > 0) return;
    out.push({ tone: left <= 1 ? 'warn' : 'info', text: card.bank + ' card payment due ' + when(left) + ' (' + promoShortDay(dueKey) +
      ', the day in the Setup Wizard).' });
  });
  return out;
}

/**
 * Monthly: the cashback a month left on the table → { total, list: [{label, paidWith, best, spent, cashback}] }, the
 * biggest first. For each purchase, the best of your cards that day — its program, or a promotion of the day for it
 * (a minimum per purchase must be reached) — against what the card used pays. A program's minimum per month counts as
 * reached when the month's spending under that rule (on any card) reaches it; caps are left out. Pure.
 * v1.1.141: also `earned`, what the cards used earned by the same rules (each program rule's and promotion's cap applied).
 */
function missedCashback(rows, cards, promotions) {
  const spentUnder = {};
  rows.forEach(r => (cards || []).forEach(c => cardRules(c).forEach(rule => {
    if (rule.min && ruleCovers(rule, r)) spentUnder[c.bank + '|' + rule.label] = (spentUnder[c.bank + '|' + rule.label] || 0) + r.amount;
  })));
  const pays = (card, item) => {
    const rule = bestCardRule(card, item);
    return rule && (!rule.min || (spentUnder[card.bank + '|' + rule.label] || 0) >= rule.min) ? rule.rate : 0;
  };
  const out = { total: 0, list: [], earned: 0 };
  const earnedBy = {}, capOf = {};   // v1.1.141: what the cards used earned, per program rule or promotion (its cap applies)
  rows.filter(r => r.type === 'Transaction' && r.amount > 0).forEach(r => {
    const promos = activePromotions(promotions || [], r.day, cards).filter(p => promoCovers(p, r) && !(p.minPer === 'purchase' && r.amount < p.min));
    const own = promos.filter(p => p.bank === r.bank).sort((a, b) => b.rate - a.rate)[0];
    const program = (cards || []).filter(c => c.bank === r.bank).map(c => ({ c: c, rate: pays(c, r) })).sort((a, b) => b.rate - a.rate)[0];
    const used = Math.max(0, own ? own.rate : 0, program ? program.rate : 0);
    if (used > 0) {
      const promoWins = own && own.rate >= used;
      const rule = promoWins ? null : bestCardRule(program.c, r);
      const key = promoWins ? 'P|' + (own.id || own.row) + '|' + own.bank : 'R|' + r.bank + '|' + rule.label;
      earnedBy[key] = (earnedBy[key] || 0) + r.amount * used;
      capOf[key] = promoWins ? own.cap : rule.cap;
    }
    let best = null;
    (cards || []).forEach(c => { const rate = pays(c, r); if (rate > used && (!best || rate > best.rate)) best = { rate: rate, name: c.bank + (c.name ? ' ' + c.name : '') }; });
    promos.forEach(p => { if (p.rate > used && (!best || p.rate > best.rate)) best = { rate: p.rate, name: p.bank + (p.cardOf && p.cardOf.name ? ' ' + p.cardOf.name : '') + ' (promotion)' }; });
    if (!best) return;
    const lost = r.amount * (best.rate - used);
    out.total += lost;
    out.list.push({ label: r.merchant, paidWith: r.bank, best: best.name, spent: r.amount, cashback: lost });
  });
  out.list.sort((a, b) => b.cashback - a.cashback);
  out.earned = Object.keys(earnedBy).reduce((a, k) => a + (capOf[k] > 0 ? Math.min(earnedBy[k], capOf[k]) : earnedBy[k]), 0);
  return out;
}

/**
 * Monthly: charges that repeat every month — one a month from the same merchant, at a similar amount (±15%), in this
 * month and in at least two of the three before → [{merchant, amount, previous, change, isNew}]. Also those that started
 * last month (this month and the one before only). A price change of more than 5% (and RD$50) is noted. Pure.
 * v1.1.143 (reported: a fast-food meal and a tank of fuel, once a month at a similar amount, came out as "new" and as a
 * price change): day-to-day categories are left out — one purchase a month there is a habit, not a charge.
 */
const RECURRING_SKIP_CATEGORIES = ['Groceries', 'Restaurants & cafés', 'Delivery', 'Ride apps & taxis', 'Public transport & parking',
  'Fuel & vehicle', 'Shopping & home', 'Leisure & going out', 'Cash'];
function recurringCharges(rows, monthKey) {
  const shift = (key, n) => { const d = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + n, 1, 12); return rewardsDayKey(d).slice(0, 7); };
  const months = [0, -1, -2, -3].map(n => shift(monthKey, n));
  const byMerchant = {};
  rows.filter(r => r.amount > 0 && (r.type === 'Transaction' || r.type === 'Transfer') && months.indexOf(r.day.slice(0, 7)) !== -1 &&
    RECURRING_SKIP_CATEGORIES.indexOf(r.category) === -1).forEach(r => {
    const key = normalizedWords(r.merchant).slice(0, 3).join(' ');
    if (!key) return;
    const e = byMerchant[key] || (byMerchant[key] = { merchant: r.merchant, by: {} });
    (e.by[r.day.slice(0, 7)] = e.by[r.day.slice(0, 7)] || []).push(r.amount);
  });
  const out = [];
  Object.keys(byMerchant).forEach(k => {
    const e = byMerchant[k], one = mk => (e.by[mk] || []).length === 1 ? e.by[mk][0] : null;
    const now = one(months[0]), prev = one(months[1]);
    if (now === null || prev === null || Object.keys(e.by).some(mk => e.by[mk].length > 1)) return;
    const similar = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.15;
    const before = [months[2], months[3]].map(one).filter(x => x !== null);
    // established: last month like the one before (this month's may differ: a new price, up to half again)
    if (before.length && similar(prev, before[0]) && Math.abs(now - prev) <= prev * 0.5) {
      out.push({ merchant: e.merchant, amount: now, previous: prev, change: Math.abs(now - prev) > Math.max(50, prev * 0.05) ? now - prev : 0, isNew: false });
    } else if (!before.length && similar(now, prev)) {   // started last month
      out.push({ merchant: e.merchant, amount: now, previous: prev, change: 0, isNew: true });
    }
  });
  return out.sort((a, b) => b.amount - a.amount);
}

/** The promotions of your cards running on some day of the 7 from `startKey` → [{card, promo, days: "Thu–Sun"|"every day"}]. */
function weekPromotions(promotions, startKey, cards) {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const start = new Date(Number(startKey.slice(0, 4)), Number(startKey.slice(5, 7)) - 1, Number(startKey.slice(8, 10)), 12);
  const seen = {};
  for (let i = 0; i < 7; i++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12);
    activePromotions(promotions, rewardsDayKey(day), cards).forEach(p => {
      const key = (p.id || p.row) + '|' + p.bank;
      (seen[key] = seen[key] || { promo: p, days: [] }).days.push(day.getDay());
    });
  }
  return Object.keys(seen).map(k => seen[k]).map(x => ({
    card: x.promo.bank + (x.promo.cardOf && x.promo.cardOf.name ? ' ' + x.promo.cardOf.name : ''), promo: x.promo,
    days: x.days.length === 7 ? 'every day' : x.days.length > 2 && x.days.every((d, i) => i === 0 || d === (x.days[i - 1] + 1) % 7)
      ? names[x.days[0]] + '–' + names[x.days[x.days.length - 1]] : x.days.map(d => names[d]).join(', ')
  })).sort((a, b) => b.promo.rate - a.promo.rate);
}

/**
 * v1.1.135 (requested, screenshot of the email: one box per promotion, BDI's eight in a column): the promotions grouped
 * → [{card, until, tiers: [{rate, lines: [{names, terms}]}]}]. By card (in the order given), then by rate, highest first;
 * one line per merchant or category, those with the same days, dates and terms on one line ("Liquor stores, Toy
 * stores"), ordered by their first day of the week (Monday first); the date they end goes up to the card when it is the
 * same for all ("all until Dec 31"). `entries`: [{card, promo, days?, dated?}] — `days` the text of the days ("Thu–Sun"; none
 * for today's); `dated` (v1.1.140, the monthly summary) when that text already says the dates ("Dec 11–13"): no "until". Pure.
 */
function groupPromotions(entries) {
  const out = [];
  const firstDay = p => Math.min.apply(null, (p.days && p.days.length ? p.days : [1]).map(d => (d + 6) % 7));   // Mon 0 … Sun 6
  const name = p => p.title || p.merchants.concat(p.categories).join(', ');
  (entries || []).forEach(e => {
    let g = out.find(x => x.card === e.card);
    if (!g) out.push(g = { card: e.card, entries: [] });
    g.entries.push(e);
  });
  return out.map(g => {
    const untils = g.entries.map(e => e.promo.until || '').filter((u, i, a) => a.indexOf(u) === i);
    const until = untils.length === 1 && untils[0] ? untils[0] : null;
    const rates = g.entries.map(e => e.promo.rate).filter((r, i, a) => a.indexOf(r) === i).sort((a, b) => b - a);
    return { card: g.card, until: until, tiers: rates.map(rate => {
      const lines = [];
      g.entries.filter(e => e.promo.rate === rate).sort((a, b) => firstDay(a.promo) - firstDay(b.promo)).forEach(e => {
        const p = e.promo;
        const terms = [e.days || '', !until && p.until && !e.dated ? 'until ' + promoShortDay(p.until) : '',
          p.min ? 'min ' + summaryMoney(p.min) + (p.minPer === 'purchase' ? '' : ' in all') : '', p.cap ? 'cap ' + summaryMoney(p.cap) : '']
          .filter(Boolean).join(' · ');
        const same = lines.find(l => l.terms === terms);
        if (same) same.names.push(name(p)); else lines.push({ names: [name(p)], terms: terms });
      });
      return { rate: rate, lines: lines.map(l => ({ names: l.names.join(', '), terms: l.terms })) };
    }) };
  });
}

/** v1.1.135: the grouped promotions as text, for the plain-text email → lines. Pure. */
function promotionGroupsText(groups) {
  const out = [];
  groups.forEach(g => {
    out.push('  ' + g.card + (g.until ? ' (all until ' + promoShortDay(g.until) + ')' : '') + ':');
    g.tiers.forEach(t => {
      out.push('    ' + summaryPct(t.rate) + ' back');
      t.lines.forEach(l => out.push('      • ' + l.names + (l.terms ? ' · ' + l.terms : '')));
    });
  });
  return out;
}

/* ---------- v1.1.106: promotions by month — banks publish a month's at a time ---------- */
const PROMO_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PROMO_PLURAL_DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const PUBLISHED_SEEN_PROPERTY = 'PROMOTIONS_MONTHS_SEEN';

/** The last day ("yyyy-mm-dd") of the month of `key`. */
function promoMonthEnd(key) {
  const y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7)) - 1;
  return rewardsDayKey(new Date(y, m, rewardsDaysIn(y, m), 12));
}

/**
 * When a promotion runs between two days → "Mondays", "Thu–Sun", "every day" (running all along, on some or all days
 * of the week), otherwise its dates in the window: "Dec 11–13", "Dec 1", or "Dec 23–30, some days". Pure.
 */
function promoWhen(promo, fromKey, toKey) {
  const all = (!promo.from || promo.from <= fromKey) && (!promo.until || promo.until >= toKey);
  const d = promo.days;
  if (all) {
    if (d.length === 7) return 'every day';
    if (d.length === 1) return PROMO_PLURAL_DAYS[d[0]];
    // consecutive days of the week, perhaps across the weekend (Thu, Fri, Sat, Sun)
    const order = d.slice().sort((a, b) => ((a - d[0] + 7) % 7) - ((b - d[0] + 7) % 7));
    const start = order.find(x => d.indexOf((x + 6) % 7) === -1);
    if (start !== undefined) {
      const run = [];
      for (let x = start; d.indexOf(x) !== -1 && run.length < 7; x = (x + 1) % 7) run.push(x);
      if (run.length === d.length && run.length > 2) return PROMO_DAY_NAMES[run[0]] + '–' + PROMO_DAY_NAMES[run[run.length - 1]];
    }
    return d.map(x => PROMO_DAY_NAMES[x]).join(', ');
  }
  const first = promo.from && promo.from > fromKey ? promo.from : fromKey, last = promo.until && promo.until < toKey ? promo.until : toKey;
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  const range = first === last ? promoShortDay(first) : promoShortDay(first) + '–' + (sameMonth ? Number(last.slice(8, 10)) : promoShortDay(last));
  return range + (d.length === 7 ? '' : ', ' + d.map(x => PROMO_DAY_NAMES[x]).join(', '));
}

/** The promotions of your cards running some day between `fromKey` and `toKey` → [{card, promo, when, first}], by the
 *  day each starts (in the window), then the best. */
function periodPromotions(promotions, fromKey, toKey, cards) {
  const days = [];
  for (let d = new Date(Number(fromKey.slice(0, 4)), Number(fromKey.slice(5, 7)) - 1, Number(fromKey.slice(8, 10)), 12); rewardsDayKey(d) <= toKey;
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12)) days.push(rewardsDayKey(d));
  const seen = {};
  days.forEach(k => activePromotions(promotions, k, cards).forEach(p => {
    const id = (p.id || p.row) + '|' + p.bank;
    if (!seen[id]) seen[id] = { promo: p, first: k };
  }));
  return Object.keys(seen).map(id => seen[id]).map(x => ({ card: x.promo.bank + (x.promo.cardOf && x.promo.cardOf.name ? ' ' + x.promo.cardOf.name : ''),
    promo: x.promo, first: x.first, when: promoWhen(x.promo, fromKey, toKey) }))
    .sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : b.promo.rate - a.promo.rate));
}

/**
 * The banks that published a month you haven't been told about → [{bank, month}], this month or later. `seen`: the
 * month last announced per bank. With nothing seen yet (the first time), nothing: what is already there isn't news. Pure.
 */
function newlyPublished(banks, seen, todayKey) {
  if (!seen || !Object.keys(seen).length) return [];
  return Object.keys(banks || {}).filter(b => banks[b].published >= todayKey.slice(0, 7) && banks[b].published > (seen[b] || ''))
    .map(b => ({ bank: b, month: banks[b].published }));
}
function readPublishedSeen() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(PUBLISHED_SEEN_PROPERTY) || '{}') || {}; } catch (error) { return {}; }
}
function rememberPublished(banks) {
  try {
    const seen = readPublishedSeen();
    Object.keys(banks || {}).forEach(b => { if (banks[b].published > (seen[b] || '')) seen[b] = banks[b].published; });
    PropertiesService.getScriptProperties().setProperty(PUBLISHED_SEEN_PROPERTY, JSON.stringify(seen));
  } catch (error) { Logger.log('Promotions: months seen not kept: ' + error); }
}

/** "BANESCO published its January promotions: 5 for your cards." per newly published bank → [{tone, text}]. */
function publicationNotes(published, promotions, cards) {
  return (published || []).map(x => {
    const from = x.month + '-01', count = periodPromotions((promotions || []).filter(p => p.bank === x.bank), from, promoMonthEnd(from), cards).length;
    return { tone: 'info', text: x.bank + ' published its ' + SUMMARY_MONTHS_FULL[Number(x.month.slice(5, 7)) - 1] + ' promotions: ' +
      (count ? count + ' for your cards — they are on the Dashboard.' : 'none for your cards.') };
  });
}

/* ---------- Dashboard: the promotions of your cards, this month (and the next once published) — v1.1.104, by month v1.1.106 ---------- */
const DASH_PROMOS_NAME = 'DASH_PROMOS';
const DASH_PROMOS_ROWS = 20;

/** The rows of the Dashboard's block → [[card, promotion, %, when, terms]] from today to the end of this month, or of the
 *  next one when some bank has published it; a single row saying none, otherwise. Pure. */
function dashboardPromotionRows(promotions, todayKey, cards, banks) {
  const next = promoMonthEnd(rewardsDayKey(new Date(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)), 1, 12)));
  const until = Object.keys(banks || {}).some(b => banks[b].published >= next.slice(0, 7)) ? next : promoMonthEnd(todayKey);
  const found = periodPromotions(promotions, todayKey, until, cards);
  if (!found.length) return [['No promotion of your cards this month', '', '', '', '']];
  // v1.1.135: grouped like the email — by card (in the order they first come), rate (highest first), then the first
  // day of the week; the card and the rate only on the first row of their group
  const cardOrder = found.map(w => w.card).filter((c, i, a) => a.indexOf(c) === i);
  const firstDay = p => Math.min.apply(null, (p.days && p.days.length ? p.days : [1]).map(d => (d + 6) % 7));
  // v1.1.137: within a rate, the first date it runs (Dec 14 before Dec 18), then the weekday
  const sorted = found.slice().sort((a, b) => cardOrder.indexOf(a.card) - cardOrder.indexOf(b.card) || b.promo.rate - a.promo.rate ||
    (a.first < b.first ? -1 : a.first > b.first ? 1 : 0) || firstDay(a.promo) - firstDay(b.promo));
  // v1.1.137: more than the block holds — the last row says how many more, and where they are (they were dropped silently)
  const more = sorted.length > DASH_PROMOS_ROWS ? sorted.length - (DASH_PROMOS_ROWS - 1) : 0;
  const list = more ? sorted.slice(0, DASH_PROMOS_ROWS - 1) : sorted;
  return list.map((w, i) => [i && list[i - 1].card === w.card ? '' : w.card, w.promo.title || w.promo.merchants.concat(w.promo.categories).join(', '),
    i && list[i - 1].card === w.card && list[i - 1].promo.rate === w.promo.rate ? '' : w.promo.rate,
    promoWhen(w.promo, w.first.slice(0, 7) === todayKey.slice(0, 7) ? todayKey : w.first.slice(0, 7) + '-01', promoMonthEnd(w.first)),
    [w.promo.min ? 'min ' + summaryMoney(w.promo.min) + (w.promo.minPer === 'purchase' ? ' a purchase' : '') : '',
      w.promo.cap ? 'cap ' + summaryMoney(w.promo.cap) : ''].filter(Boolean).join(' · ')])
    .concat(more ? [['', '+' + more + ' more — every one in 🏷️ Promotions', '', '', '']] : []);
}

/** Writes the block's rows (the daily run and the Dashboard build). Nothing when the Dashboard has no block yet. */
function refreshDashboardPromotions(promotions, banks) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const range = ss.getRangeByName(DASH_PROMOS_NAME);
  if (!range) return 0;
  const config = getConfig();
  const cards = config && Array.isArray(config.cards) ? resolveCards(config.cards).map(c => ({ bank: c.bank, rate: c.cashback, name: c.name })) : [];
  const shared = promotions ? { banks: banks || {} } : fetchSharedList();
  const rows = dashboardPromotionRows(promotions || readPromotions(ss).promotions.concat(shared.promotions), rewardsDayKey(new Date()), cards, shared.banks);
  const sheet = range.getSheet(), first = range.getRow(), c0 = range.getColumn();
  // FHD: B card · C:F promotion · G % · H:J when · K:O terms — each value in the first cell of its merge.
  // v1.1.138: 2K / 4K, five columns side by side (the block is five wide)
  const wide = range.getNumColumns() === 5;
  const cols = wide ? [c0, c0 + 1, c0 + 2, c0 + 3, c0 + 4] : [2, 3, 7, 8, 11];
  cols.forEach((col, i) => {
    sheet.getRange(first, col, DASH_PROMOS_ROWS, 1).clearContent();
    sheet.getRange(first, col, rows.length, 1).setValues(rows.map(r => [r[i]]));
  });
  sheet.getRange(first, cols[2], DASH_PROMOS_ROWS, 1).setNumberFormat('0%');
  if (wide) {
    // its rows are "Which card for what"'s too: they can't be hidden — the empty ones are left white
    sheet.getRange(first, c0, DASH_PROMOS_ROWS, 5).setBackgrounds(Array.from({ length: DASH_PROMOS_ROWS }, (_, i) =>
      new Array(5).fill(i < rows.length && i % 2 ? DASH_THEME.stripe : '#FFFFFF')));
    return rows.length;
  }
  // v1.1.137 (reported: empty striped rows under the list): the rows without a promotion are hidden, shown again when needed
  sheet.showRows(first, DASH_PROMOS_ROWS);
  if (rows.length < DASH_PROMOS_ROWS) sheet.hideRows(first + rows.length, DASH_PROMOS_ROWS - rows.length);
  return rows.length;
}

/* ---------- Dashboard: "Which card for what", from the programs (v1.1.105) ---------- */

/** What a program pays for a kind of spending → { text, rate, min } (rate 0 and text "—" when nothing). */
function programCell(program, kind) {
  const rule = program.rules.find(r => r.kind === kind), all = program.rules.find(r => (r.categories || []).indexOf('*') !== -1);
  if (rule && rule.excluded) return { text: '— (excluded)', rate: 0 };
  const r = rule || all;   // a rule for everything pays where no other one does
  if (!r) return { text: program.rest || '—', rate: 0, rest: !!program.rest };
  if (r.text) return { text: r.text, rate: r.rate, min: r.min || 0 };
  return { text: summaryPct(r.rate) + (r.min ? ' if ≥ ' + (r.minText || summaryMoney(r.min)) + (r.minNote || '') : '') +
    (r.cap ? ' · cap ' + summaryMoney(r.cap) + (r.capNote || '') : ''), rate: r.rate, min: r.min || 0, minText: r.minText };
}

/**
 * "Which card for what" for your cards → { columns: [{label, bank}], rows: [{kind, mcc, category, cells: [text], best}],
 * notes }. One column per card of yours whose program is known (up to CARD_MATRIX_MAX_CARDS; the default three with no
 * card set up), a row per kind of spending some program pays, "Everything else" last. The pick: the highest rate; a
 * minimum per month says so, with the best card without one as the fallback. Pure.
 */
function cardMatrix(config) {
  const cards = config && Array.isArray(config.cards) ? config.cards.filter(c => c && c.product && c.product !== 'none') : [];
  // an "Other card…" with a cashback typed in the Setup Wizard: that rate on everything
  const other = c => ({ header: c.bank + ' ' + (c.name || 'card'), rules: [{ kind: 'Everything else', categories: ['*'], rate: Number(c.cashback) / 100 }] });
  const programs = cards.length ? cards.map(c => c.product === 'other' ? (Number(c.cashback) > 0 ? { p: 'other', program: other(c), bank: c.bank, name: c.name } : null)
      : CARD_PROGRAMS[c.product] ? { p: c.product, program: CARD_PROGRAMS[c.product], bank: CARD_PRODUCTS[c.product].bank, name: CARD_PRODUCTS[c.product].name } : null)
      .filter(Boolean).filter((x, i, all) => x.p === 'other' || all.findIndex(y => y.p === x.p) === i)
    : CARD_MATRIX_DEFAULT.map(p => ({ p: p, program: CARD_PROGRAMS[p], bank: CARD_PRODUCTS[p].bank, name: CARD_PRODUCTS[p].name }));
  const known = programs.slice(0, CARD_MATRIX_MAX_CARDS);
  const columns = known.map(x => ({ program: x.program, bank: x.bank,
    // two cards of one bank are named by the card
    label: known.filter(y => y.bank === x.bank).length > 1 ? x.bank + ' ' + x.name : x.bank }));
  const rows = SPENDING_KINDS.filter(k => k[0] === 'Everything else' || columns.some(c => c.program.rules.some(r => r.kind === k[0])))
    .map(([kind, mcc, category]) => {
      const cells = columns.map(c => programCell(c.program, kind));
      const paying = cells.map((x, i) => ({ x: x, c: columns[i] })).filter(o => o.x.rate > 0);
      let best;
      if (paying.length) {
        const top = paying.slice().sort((a, b) => b.x.rate - a.x.rate || (a.x.min || 0) - (b.x.min || 0))[0];
        const fallback = paying.filter(o => o !== top && !o.x.min).sort((a, b) => b.x.rate - a.x.rate)[0];
        const minText = top.x.minText || summaryMoney(top.x.min);
        best = !top.x.min ? top.c.label : fallback ? top.c.label + ' once the month reaches ' + minText + '; otherwise ' + fallback.c.label
          : top.c.label + ' (pays nothing below ' + minText + ')';
      } else {
        const rest = cells.map((x, i) => ({ x: x, c: columns[i] })).find(o => o.x.rest && columns[cells.indexOf(o.x)].program.restPick !== false);
        best = rest ? rest.c.label + ' (' + rest.x.text + ' — value not in the terms shared)' : '—';
      }
      return { kind: kind, mcc: mcc, category: category, cells: cells.map(x => x.text), best: best };
    });
  const cardsWithout = cards.filter(c => !CARD_PROGRAMS[c.product] && !(c.product === 'other' && Number(c.cashback) > 0))
    .map(c => (CARD_PRODUCTS[c.product] ? CARD_PRODUCTS[c.product].bank + ' ' + CARD_PRODUCTS[c.product].name : c.bank + ' ' + (c.name || 'card')));
  const notes = [].concat.apply([], columns.map(c => c.program.notes || []))
    .concat(programs.length > known.length ? ['Only ' + CARD_MATRIX_MAX_CARDS + ' cards fit here; the summaries count all of them.'] : [])
    .concat(cardsWithout.length ? [cardsWithout.join(', ') + ': no program in the tracker (no base cashback, or one not known) — ' +
      'its promotions are in the block below.'] : [])
    .concat([CARD_MATRIX_MCC_NOTE]);
  return { columns: columns.map(c => ({ label: c.label, header: c.program.header, bank: c.bank, promotionsOnly: c.program.restPick === false })), rows: rows, notes: notes };
}

/* ---------- Dashboard: "Your cards" — v1.1.109 ---------- */
const DASH_CARDSUM_NAME = 'DASH_CARDSUM';
const DASH_CARDSUM_ROWS = 6;

/**
 * One row per card you set up → [[card and its days, what it needs now]]: a payment due (the statement's amount, or the
 * day), how far this month is from a minimum or a cap, or its best promotion running today. Pure.
 * v1.1.146 (requested: three cards said only "—"): with nothing of that, what the card earned this month — its cashback
 * (as the summaries count it), or about how many miles at `usdRate` (a miles program). Only for one card of its bank.
 */
function dashboardCardSummary(cards, rows, dues, payments, promotions, todayKey, usdRate) {
  if (!(cards || []).length) return [['No card set up', '', 'Add your cards in 📊 Tracker › Setup Wizard.', '', '']];
  const seen = {};
  return cards.filter(c => (seen[c.bank + '|' + c.name] ? false : (seen[c.bank + '|' + c.name] = true))).slice(0, DASH_CARDSUM_ROWS).map(c => {
    const days = [c.closeDay ? 'closes ' + c.closeDay : '', c.dueDay ? 'due ' + c.dueDay : ''].filter(Boolean).join(' · ');
    const due = dueNotices([c], dues, payments, todayKey)[0];
    const progress = cycleProgress(rows, [c], todayKey)[0];
    const promo = activePromotions(promotions || [], todayKey, [c])[0];
    const now = due ? '⚠ ' + due.text.replace(/^\S+ card payment /, 'Payment ') : progress ? progress.text.replace(/^.*? · /, '')
      : promo ? 'Today: ' + summaryPct(promo.rate) + ' back · ' + describePromotion(promo) : cardMonthEarned(c, cards, rows, promotions, todayKey, usdRate) || '—';
    // v1.1.116: [name, its days, what it needs now, the month's progress toward a minimum (0–1) or '']; v1.1.127: the
    // progress as a short line, and the whole sentence (the cell's note) last
    const line = !due && progress && progress.short ? progress.short : now;
    return [c.bank + (c.name ? ' ' + c.name : ''), days, line, !due && progress && progress.share >= 0 ? Math.min(1, progress.share) : '', now];
  });
}

/** v1.1.146: "RD$… back this month" or "≈ … miles this month" for a card, from its bank's purchases; '' when nothing. */
function cardMonthEarned(card, cards, rows, promotions, todayKey, usdRate) {
  if ((cards || []).filter(c => c.bank === card.bank).length > 1) return '';   // which card was used isn't saved
  const month = todayKey.slice(0, 7);
  const mine = (rows || []).filter(r => r.bank === card.bank && r.type === 'Transaction' && r.amount > 0 && !isCashWithdrawal(r) && r.day.slice(0, 7) === month && r.day <= todayKey);
  if (!mine.length) return '';
  const program = card.product ? CARD_PROGRAMS[card.product] : null;
  if (program && program.milesPerUsd) {
    const miles = usdRate > 0 ? Math.round(mine.reduce((a, r) => a + r.amount, 0) / usdRate * program.milesPerUsd) : 0;
    return miles > 0 ? '≈ ' + miles.toLocaleString('en-US') + ' miles this month' : '';
  }
  const earned = missedCashback(mine, [card], promotions || []).earned;
  return earned >= 1 ? summaryMoney(earned) + ' back this month' : '';
}

/** Writes "Your cards" (the Dashboard build and every daily run). Nothing when the Dashboard has no block yet. */
function refreshDashboardCards() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const range = ss.getRangeByName(DASH_CARDSUM_NAME);
  if (!range) return 0;
  const cards = readDashboardCards(ss);
  const rates = readDashboardRates(ss);
  const tx = ss.getSheetByName(TRANSACTIONS_SHEET);
  const todayKey = rewardsDayKey(new Date());
  const from = rewardsDayKey(new Date(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)) - 1, Number(todayKey.slice(8, 10)) - 62, 12));
  const toDop = (amount, cur) => (Number(amount) || 0) * ({ USD: rates.USD, EUR: rates.EUR, COP: rates.COP }[cur] || 1);
  const rows = [];
  (tx && tx.getLastRow() > 1 ? tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues() : []).forEach(r => {
    if (!r[TX_COL.DATE]) return;
    const key = normalizeDateForCompare(r[TX_COL.DATE]);
    if (key < from || key > todayKey) return;
    rows.push({ day: key, bank: String(r[TX_COL.BANK] || ''), merchant: String(r[TX_COL.MERCHANT] || ''), category: canonicalCategory(r[TX_COL.CATEGORY]),
      amount: toDop(r[TX_COL.AMOUNT], r[TX_COL.CURRENCY]), type: r[TX_COL.TYPE] || 'Transaction' });
  });
  const payments = rows.filter(r => r.type === 'Card Payment').map(r => ({ day: r.day, bank: r.bank, amount: Math.abs(r.amount) }));
  let promotions = [];
  try { promotions = allPromotions(ss); } catch (error) { promotions = []; }
  const out = dashboardCardSummary(cards, rows, readCardDues(), payments, promotions, todayKey, rates.USD);
  const sheet = range.getSheet(), first = range.getRow(), col = range.getColumn(), slots = range.getNumRows();
  // v1.1.116: two rows a card — its name and days; what it needs now and the month's progress (each value in the first
  // cell of its merge)
  [col, col + 2].forEach(c => sheet.getRange(first, c, slots, 1).clearContent().setNote(''));
  out.slice(0, Math.floor(slots / 2)).forEach((r, k) => {
    const row = first + 2 * k;
    sheet.getRange(row, col).setValue(r[0]);
    sheet.getRange(row, col + 2).setValue(r[1]);
    // v1.1.111: the whole text in the note; v1.1.127: whenever the line is shorter than it
    sheet.getRange(row + 1, col).setValue(r[2]).setNote(String(r[2]).length > 55 || (r[4] && r[4] !== r[2]) ? (r[4] || r[2]) : '');
    if (r[3] !== '') sheet.getRange(row + 1, col + 2).setFormula('=SPARKLINE({' + (+r[3]).toFixed(3) + ',' + (1 - r[3]).toFixed(3) +
      '},{"charttype","bar";"max",1;"color1","#4472C4";"color2","#DCE3EE"})');
  });
  return out.length;
}

// ====================================================================================================
// 15_fundStatements.gs
// ====================================================================================================

/**
 * PENSION AND FUND STATEMENTS — v1.1.108
 *
 * Their balances used to be typed with ➕ Add Balance or Deposit. Both arrive by email as PDFs locked with the cédula
 * (the password saved in the Setup Wizard, v1.1.97), and are read with the broker emails:
 *  - AFP Popular, "Notificación de Balance" (monthly): the balance of the pension account at the month's end → a
 *    Valuation; and what the contributions to date grew since the previous statement → a Deposit, so Holdings doesn't
 *    count your own contributions as return. The six-monthly "Estado de Cuenta periodo …" repeats it: skipped.
 *  - BHD Fondos, "ESTADO DE CUENTA - FONDO DE INVERSIÓN" (monthly): units × the unit's value at the cut → a Valuation;
 *    the month's contributions and redemptions → a Deposit and a Withdrawal. Its other PDF (the fund's fact sheet) is
 *    not read.
 * The account is the one already in Investment Accounts for it (a Pension account with "AFP" in its name, a Fund
 * account with the fund's name), or a new one named after the statement.
 */
const FUND_STATEMENT_PATTERNS = {
  'AFP POPULAR': { searchQuery: 'from:estadodecuenta@afppopular.com.do', sender: 'afppopular.com.do', parse: parseAfpPopularMessage },
  'BHD FONDOS': { searchQuery: 'from:notificacionesbhdfondos@bhd.com.do', sender: 'notificacionesbhdfondos@bhd.com.do', parse: parseBhdFondosMessage }
};
const SPANISH_MONTH_NAMES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9,
  octubre: 10, noviembre: 11, diciembre: 12 };
const statementAmount = s => Number(String(s).replace(/[$,\s]/g, '')) || 0;

/**
 * AFP Popular balance (text of its PDF) → { day, balance, contributions } or { problem }. Pure.
 *   "BALANCE AL 30/11/2026 600,000.00 100.00%" and "Total Aportes Acumulados 400,500.00 66.75%" (invented figures)
 */
function parseAfpBalance(text) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const bal = flat.match(/BALANCE AL (\d{2})\/(\d{2})\/(\d{4}) ([\d,]+\.\d{2})/i);
  const contrib = flat.match(/Total Aportes Acumulados ([\d,]+\.\d{2})/i);
  if (!bal || !contrib) return { problem: 'the balance or the contributions to date were not found' };
  return { day: bal[3] + '-' + bal[2] + '-' + bal[1], balance: statementAmount(bal[4]), contributions: statementAmount(contrib[1]) };
}

/**
 * BHD Fondos statement (text of its PDF) → { fund, day, units, unitValue, balance, contributions, redemptions } or
 * { problem }. The units times the unit's value must give the final balance (to the peso), or nothing is taken. Pure.
 */
function parseBhdFundStatement(text) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const fund = (flat.match(/ESTADO DE CUENTA FONDO .*? - (.+?) R\.N\.C/i) || [])[1];
  const period = flat.match(/hasta (\d{1,2}) ([A-Za-zé]+) (\d{4})/i);
  const unitValue = flat.match(/Valor Cuota al Corte: \$ ?([\d,]+\.\d+)/i);
  const final = flat.match(/Saldo Final (-?[\d,]+\.\d+) \$ ?([\d,]+\.\d{2})/i);
  const aportes = flat.match(/Aportes (-?[\d,]+\.\d+) \$ ?([\d,]*\.\d{2})/i), rescates = flat.match(/Rescates (-?[\d,]+\.\d+) \$ ?([\d,]*\.\d{2})/i);
  const month = period ? SPANISH_MONTH_NAMES[period[2].toLowerCase()] : 0;
  if (!fund || !month || !unitValue || !final) return { problem: 'the fund, the period, the unit value or the final balance were not found' };
  const units = statementAmount(final[1]), value = statementAmount(unitValue[1]), balance = statementAmount(final[2]);
  if (Math.abs(units * value - balance) > 1) {
    return { problem: 'units × unit value (' + (units * value).toFixed(2) + ') is not the final balance (' + balance.toFixed(2) + ')' };
  }
  return { fund: fund.trim().replace(/\s+/g, ' '), day: period[3] + '-' + String(month).padStart(2, '0') + '-' + period[1].padStart(2, '0'),
    units: units, unitValue: value, balance: balance,
    contributions: aportes ? statementAmount(aportes[2]) : 0, redemptions: rescates ? statementAmount(rescates[2]) : 0 };
}

/** "BHD LIQUIDEZ" → "BHD Liquidez". */
function fundAccountName(fund) {
  return String(fund).split(' ').map(w => /^[A-Z]{2,4}$/.test(w) && w !== 'DE' ? w : w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
}

/** v1.1.115: a fund statement's account — the Fund account with the fund's word, else the only Fund account of the issuer
 * (its first word), else the fund's own name. Pure. */
function fundStatementAccount(accounts, fund) {
  const words = String(fund).split(' ');
  const byWord = statementAccount(accounts, 'Fund', words[words.length - 1], '');
  if (byWord) return byWord;
  const issuer = normalizeKeyword(words[0]);
  const same = (accounts || []).filter(a => a.kind === 'Fund' && normalizeKeyword(a.account).indexOf(issuer) !== -1);
  return same.length === 1 ? same[0].account : fundAccountName(fund);
}

/** The account for a statement: one of Investment Accounts of that kind whose name has the word, or the default name. */
function statementAccount(accounts, kind, word, fallback) {
  const k = normalizeKeyword(word);
  const found = (accounts || []).find(a => a.kind === kind && normalizeKeyword(a.account).indexOf(k) !== -1);
  return found ? found.account : fallback;
}

function noonOf(day) { const p = day.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); }

/** The locked PDF of a statement email, as text (with the saved password), or throws. */
function statementAttachmentText(message, nameTest) {
  const pdf = (message.getAttachments() || []).find(a => /\.pdf$/i.test(a.getName() || '') && (!nameTest || nameTest.test(a.getName() || '')));
  if (!pdf) throw new Error('no PDF attached');
  return statementPdfText(pdf.copyBlob());
}

/** AFP Popular email → { kind: 'events', events } (a Valuation; its contributions are turned into a Deposit later). */
function parseAfpPopularMessage(message, accounts) {
  const subject = String(message.getSubject() || '');
  if (!/Notificaci[oó]n de Balance/i.test(subject)) return { kind: 'skipped' };   // the six-monthly statement repeats it
  const r = parseAfpBalance(statementAttachmentText(message));
  if (r.problem) return { kind: 'unparsed', reason: r.problem };
  const account = statementAccount(accounts, 'Pension', 'AFP', 'AFP Popular');
  return { kind: 'events', events: [{ date: noonOf(r.day), account: account, type: 'Valuation', amount: r.balance, currency: 'DOP',
    source: 'statement', notes: 'AFP Popular statement · contributions to date ' + r.contributions.toFixed(2), id: 'afp:' + r.day,
    contributions: r.contributions, day: r.day }] };
}

/** BHD Fondos email → { kind: 'events', events } (a Valuation, and the month's contributions and redemptions). */
function parseBhdFondosMessage(message, accounts) {
  const r = parseBhdFundStatement(statementAttachmentText(message, /^Extracto/i));
  if (r.problem) return { kind: 'unparsed', reason: r.problem };
  // v1.1.115 (reported: "BHD Liquidez" next to the user's own "BHD Liquidity Fund", counted twice): an account named in
  // another language has not the fund's word — then the only Fund account with the issuer's name (BHD) is it
  const name = fundAccountName(r.fund), account = fundStatementAccount(accounts, r.fund);
  const key = 'bhdfondos:' + normalizedWords(r.fund).join('-').toLowerCase() + ':' + r.day;
  const base = { date: noonOf(r.day), account: account, currency: 'DOP', source: 'statement' };
  const events = [Object.assign({ type: 'Valuation', qty: r.units, price: r.unitValue, amount: '', notes: name + ' statement', id: key }, base)];
  if (r.contributions > 0) events.push(Object.assign({ type: 'Deposit', amount: r.contributions, notes: name + ' · contributions of the month', id: key + ':in' }, base));
  if (r.redemptions > 0) events.push(Object.assign({ type: 'Withdrawal', amount: r.redemptions, notes: name + ' · redemptions of the month', id: key + ':out' }, base));
  return { kind: 'events', events: events };
}

/**
 * The AFP Deposits: for each AFP Valuation, what the contributions to date grew since the account's previous AFP
 * statement (in the ledger, or among these events). The first statement read has none: it is where the account starts.
 * Pure: `events` from the parsers, `ledgerValues` the Investment Ledger.
 */
function afpContributionDeposits(events, ledgerValues) {
  const known = (ledgerValues || []).slice(1).filter(r => /^afp:/.test(String(r[LG.ID] || '')))
    .map(r => ({ day: String(r[LG.ID]).slice(4), account: String(r[LG.ACCOUNT]).trim(),
      contributions: Number((String(r[LG.NOTES] || '').match(/contributions to date ([\d.]+)/) || [])[1]) }))
    .filter(x => x.contributions > 0);
  const afp = events.filter(e => /^afp:/.test(e.id || '') && e.type === 'Valuation').sort((a, b) => (a.day < b.day ? -1 : 1));
  const out = [];
  afp.forEach(e => {
    const before = known.concat(out.map(x => x.ref)).filter(x => x.account === e.account && x.day < e.day).sort((a, b) => (a.day < b.day ? 1 : -1))[0];
    const grown = before ? +(e.contributions - before.contributions).toFixed(2) : 0;
    if (grown > 0) out.push({ ref: { day: e.day, account: e.account, contributions: e.contributions },
      event: { date: e.date, account: e.account, type: 'Deposit', amount: grown, currency: 'DOP', source: 'statement',
        notes: 'AFP contributions since the statement of ' + before.day, id: e.id + ':in' } });
    else out.push({ ref: { day: e.day, account: e.account, contributions: e.contributions }, event: null });
  });
  return out.map(x => x.event).filter(Boolean);
}

/** v1.1.167: a pension or fund statement → its entries for noteStatements (03_gmailMonitor.gs), one per balance. Pure. */
function fundStatementNotes(message, events) {
  return events.filter(e => e.type === 'Valuation').map(e => ({ id: message.getId(), name: e.account, kind: 'fund', arrived: new Date(message.getDate().getTime()).toISOString(),
    cut: normalizeDateForCompare(e.date), balance: Number(e.amount) || Math.round(e.qty * e.price * 100) / 100, currency: e.currency }));
}

/** The pension and fund statement emails in a date range → like captureBrokerEmails' result. */
function captureFundStatements(range, skipIds, accounts) {
  const out = { events: [], parsed: 0, skipped: 0, unparsed: 0, queries: [], threads: [], failedThreadIds: new Set(), unrecognized: [], readIds: [], statements: [] };
  Object.keys(FUND_STATEMENT_PATTERNS).forEach(name => {
    const p = FUND_STATEMENT_PATTERNS[name];
    const query = p.searchQuery + ' after:' + toEpochSeconds(range.start) + ' before:' + toEpochSeconds(range.endExclusive);
    out.queries.push(query);   // v1.1.173: to mark only the threads not marked yet
    gmailSearchAll(query, MAX_THREADS_PER_RUN).threads.forEach(thread => {
      thread.getMessages().forEach(message => {
        if (String(message.getFrom()).toLowerCase().indexOf(p.sender) === -1) return;
        const when = message.getDate();
        if (when < range.start || when >= range.endExclusive) return;
        let result;
        try { result = p.parse(message, accounts); } catch (error) { result = { kind: 'unparsed', reason: String(error && error.message || error) }; }
        if (result.kind === 'events') {
          // the ones already in the ledger (an earlier run) are left out
          out.events.push.apply(out.events, result.events.filter(e => !skipIds.has(e.id))); out.parsed++; out.readIds.push(message.getId());
          fundStatementNotes(message, result.events).forEach(x => out.statements.push(x));   // v1.1.167
        } else if (result.kind === 'skipped') { out.skipped++; out.readIds.push(message.getId()); }
        else {
          out.unparsed++;
          out.failedThreadIds.add(thread.getId());
          out.unrecognized.push({ id: message.getId(), date: when, bank: name, subject: message.getSubject() || '',
            reason: 'Statement not read: ' + result.reason, snippet: String(message.getSubject() || '') });
          Logger.log('⚠️ ' + name + ' statement not read (' + result.reason + '): "' + message.getSubject() + '" ' + when);
        }
      });
      out.threads.push(thread);
    });
  });
  return out;
}
