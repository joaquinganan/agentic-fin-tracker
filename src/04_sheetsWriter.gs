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
  "Holdings", "Investment Years", "Year-end Positions", "Investment Ledger", "Portfolio History",   // v1.1.193: the years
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
  "Investment Years": "#0F766E",     // v1.1.193
  "Year-end Positions": "#0F766E",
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
  let opened = [];
  if (current.join('|') !== wanted.join('|')) {
    // v1.1.193: only the tabs out of place, each right after the one before it. All of them were moved, so two new tabs opened every
    // hidden one, and Categories, the last, was seen on screen afterwards
    const inPlace = longestInOrder(current.map(n => wanted.indexOf(n))).map(i => wanted[i]), all = ss.getSheets().map(s => s.getName());
    wanted.forEach((name, i) => {
      if (inPlace.indexOf(name) !== -1) return;
      const sheet = ss.getSheetByName(name);
      if (sheet.isSheetHidden()) opened.push(sheet);
      all.splice(all.indexOf(name), 1);
      const at = i ? all.indexOf(wanted[i - 1]) + 1 : 0;
      all.splice(at, 0, name);
      ss.setActiveSheet(sheet);
      ss.moveActiveSheet(at + 1);
    });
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

  const seen = previousActive && opened.indexOf(previousActive) === -1 && !previousActive.isSheetHidden() ? previousActive
    : opened.length ? ss.getSheets().filter(s => AUTO_HIDDEN_SHEETS.indexOf(s.getName()) === -1 && !s.isSheetHidden())[0] : null;
  if (seen) ss.setActiveSheet(seen);
  // hidden again once another tab is the open one, without asking: Apps Script may say hidden of one that is on screen
  opened.forEach(s => s.hideSheet());
}

/** The longest run of `list` (numbers, none twice) that is already in order: the ones that need no move. Pure. */
function longestInOrder(list) {
  const best = [];   // the longest that ends in each one
  list.forEach((v, i) => {
    let before = [];
    for (let j = 0; j < i; j++) if (list[j] < v && best[j].length > before.length) before = best[j];
    best.push(before.concat([v]));
  });
  return best.reduce((a, b) => (b.length > a.length ? b : a), []);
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
// v1.1.200: right after the Id, hidden too: the category the tracker wrote in the row. Only one that differs from it was typed in that sheet
const TRANSFERS_WRITTEN = "Category written";
const TRANSFERS_WRITTEN_COL = TRANSFERS_HEADERS.length + 1;

function hasWrittenColumn(sheet) { return sheet.getLastColumn() >= TRANSFERS_WRITTEN_COL && sheet.getRange(1, TRANSFERS_WRITTEN_COL).getValue() === TRANSFERS_WRITTEN; }
/** v1.1.200: gives a transfer sheet that column, inside its filter (sorted from its menu, a column outside stays behind). Something of yours there moves right. */
function ensureWrittenColumn(sheet) {
  if (hasWrittenColumn(sheet)) return;
  if (sheet.getLastColumn() >= TRANSFERS_WRITTEN_COL) sheet.insertColumnsAfter(TRANSFERS_HEADERS.length, 1);
  ensureColumnCapacity(sheet, TRANSFERS_WRITTEN_COL);
  sheet.getRange(1, TRANSFERS_WRITTEN_COL).setValue(TRANSFERS_WRITTEN);
  sheet.hideColumns(TRANSFERS_WRITTEN_COL);
  ensureAutoFilter(sheet, TRANSFERS_WRITTEN_COL, 2000);
}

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
 * filter button in the header. Hidden columns are left alone. v1.1.200
 * (reported): no cell at its right cuts the last visible column's text, which
 * ran past the table; that one may reach `edge`.
 */
// v1.1.80: the sheets whose styling sets every column back to a base width on every run (styleLedgerSheet,
// styleHistorySheet, styleAccountsSheet): they get the fitted widths back after it. A test checks this list against
// what the styling does.
function widthsResetByStyle() { return [INVESTMENT_LEDGER_SHEET, HISTORY_SHEET, INVESTMENT_ACCOUNTS_SHEET]; }

function autoFitColumns(sheet, options) {
  const o = Object.assign({ min: 60, max: 420, pad: 24, edge: 0 }, options || {});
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
  // v1.1.200: one fitted before `edge` existed, with that column at the old limit, is fitted once more
  const outer = known ? Object.keys(last.cols).filter(c => last.cols[c].width).pop() : '', cutShort = !!outer && o.edge > o.max && !last.edge && last.cols[outer].width >= o.max;
  if (known && grown === -1 && !cutShort) {
    // nothing wider: only a sheet whose styling just set its base widths gets the fitted ones back (writes, no reads)
    if (STYLED_NOT_FITTED[sheet.getName()]) {   // v1.1.173: only when this run styled it
      Object.keys(last.cols).forEach(c => { if (last.cols[c].width) sheet.setColumnWidth(Number(c), last.cols[c].width); });
    }
    return;
  }
  Logger.log('↔ Column widths fitted: ' + sheet.getName() + ' (' + (!last ? 'first fit' : !known ? 'a new sheet' : grown === -1 ? 'its last column was cut short' : 'longer text') + ')');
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
  if (o.edge) seen.edge = true;
  for (let c = 1; c <= lastCol; c++) seen.cols[c] = { len: lens[c] };   // hidden columns too: no width of theirs is set
  // the cap only limits automatic growth — a width you set by hand is never reduced
  cols.forEach((x, i) => {
    const width = Math.max(x.before, Math.min(i === cols.length - 1 ? Math.max(o.max, o.edge) : o.max, Math.max(o.min, x.fitted)));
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
  if (name === 'Bank Transfers' || name === INCOMING_SHEET) return { cols: TRANSFERS_HEADERS.length, merchant: 3, category: 4, amount: 5, currency: 6, subject: 7, allTransfers: true };
  if (name.indexOf('Raw_') === 0) return { cols: 8, merchant: 3, category: 4, amount: 5, currency: 6, subject: 8, type: 2 };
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
  if (L.subject) sheet.getRange(2, L.subject, rows, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);   // v1.1.200: the last one in sight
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
function rememberSheetStyle(names, signature) {
  try {
    const all = readSheetStyles();
    [].concat(names).forEach(n => { all[n] = signature; });
    PropertiesService.getScriptProperties().setProperty(SHEET_STYLES_PROPERTY, JSON.stringify(all));
  } catch (error) { /* only saves time next run */ }
}
/** v1.1.174: a sheet cleared whole (clear() takes its look too) is styled again by the next run. */
function forgetSheetStyle(names) {   // v1.1.193: one, or several in one write
  [].concat(names).forEach(n => { STYLED_NOT_FITTED[n] = undefined; });
  rememberSheetStyle(names, '');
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

/** v1.1.28: styles every tracker sheet except the Dashboard (built by its own code). v1.1.173: the ones that changed, or all (`force`).
 *  v1.1.193: `force` is Recategorize's, which does not touch the investment sheets: those are left for the next update, which styles
 *  them (a look changed by hand still has its way back). */
function styleTrackerSheets(force) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const config = getConfig();
  const palette = categoryPalette(config && config.email ? getCustomCategoryNames(config.email) : []);
  const opts = { force: !!force, known: readSheetStyles() }, colors = Object.assign({ extra: textHash(JSON.stringify(palette)) }, opts);
  const styled = [], investments = investmentSheetStyles(), left = [];
  ss.getSheets().forEach(sheet => {
    const name = sheet.getName();
    try {
      const layout = dataSheetLayout(name);
      const ran = layout ? styleIfChanged(sheet, s => styleDataSheet(s, layout, palette), colors)
        : name === CUSTOM_RULES_SHEET ? styleIfChanged(sheet, s => styleCustomRulesSheet(s, palette), colors)
        : name === CONFIG_SHEET ? styleIfChanged(sheet, styleConfigurationSheet, opts)
        : investments[name] ? investments[name](sheet, { known: opts.known })   // v1.1.193
        : name === UNRECOGNIZED_SHEET ? styleUnrecognizedIfChanged(sheet, opts) : false;           // v1.1.35
      if (ran) styled.push(name); else if (force && investments[name]) left.push(name);
    } catch (error) {
      Logger.log("Could not style " + name + ": " + error);
    }
  });
  if (left.length) forgetSheetStyle(left);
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
function autoFitDataSheets(only) {   // v1.1.193: `only`, name → whether to fit it
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.getSheets().forEach(sheet => {
    const name = sheet.getName();
    if (only && !only(name)) return;
    const isData = name === TRANSACTIONS_SHEET || name === 'Bank Transfers' || name === INCOMING_SHEET || name.indexOf('Raw_') === 0 ||   // v1.1.53: Incoming
      name === CUSTOM_RULES_SHEET || name === CONFIG_SHEET || name === INVESTMENT_LEDGER_SHEET || name === INVESTMENT_ACCOUNTS_SHEET ||
      name === HISTORY_SHEET;
    if (!isData) return;
    try {
      autoFitColumns(sheet, dataSheetLayout(name) ? { edge: 560 } : {});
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

/**
 * v1.1.187: the rows of a sheet, from `first` (2: under its header), replaced in ONE write; what is left of the ones before is written
 * empty in it. They were cleared, and written after: a run stopped in between (the 6-minute limit, Stop) lost what only that
 * sheet has — the days of Portfolio History, rows typed by hand, notes, your "Ignore".
 */
function replaceRows(sheet, rows, width, first) {
  first = first || 2;
  const n = Math.max(rows.length, sheet.getLastRow() - first + 1);
  if (n < 1) return;
  ensureRowCapacity(sheet, first + n - 1);
  const empty = new Array(width).fill('');
  sheet.getRange(first, 1, n, width).setValues(rows.concat(Array.from({ length: n - rows.length }, () => empty)));
}

/**
 * v1.1.187: a text that comes from outside (an email, a report), for a cell. Sheets takes one that starts with "=" or "+" for a
 * formula, and a formula can send what the sheet has to a web page. Those signs go (an apostrophe too: Sheets keeps it out
 * of the value, and the next rewrite of the cell would make it a formula); the rest stays as it came. Pure.
 */
function cellText(text) {
  return typeof text === 'string' ? text.replace(/^\s*['=+\-][\s'=+\-]*/, '') : text;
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

/**
 * v1.1.192: Banreservas emails the sender's receipt to whoever receives the money (txRef "BANRESERVAS:RCPT:…"), and that person's
 * own bank can notify it, too: two emails of two banks, one transfer. A receipt and another row received (a notice, a statement's
 * credit, a row typed by hand), of the same currency and amount, at most STATEMENT_MATCH_DAYS apart, are the same money when the
 * other names the sender or nobody: the one saved first stays. Each receipt takes one of each kind.
 */
function isReceiptRef(ref) { return /:RCPT:/.test(String(ref || '')); }
/**
 * v1.1.195 (reported: money received in LAFISE was under BANRESERVAS in "By bank"): a receipt's row carries the bank that emailed it,
 * the sender's, until yours is known. The receipt only has the last 4 digits of your account ("BANRESERVAS:RCPT:1111:…"), so your
 * bank comes from its own notice of the same money or from the Bank you set in Transactions, and the account's next receipts use it.
 */
function receiptAccount(ref) { return (/:RCPT:(\d{4}):/.exec(String(ref || '')) || [])[1] || ''; }
function receiptBankPending(bank, ref) { return isReceiptRef(ref) && String(bank || '') === String(ref).split(':')[0]; }
/** Notes the bank of a receipt's account; the latest row wins. */
function learnReceiptAccount(accounts, ref, bank, day) {
  const account = receiptAccount(ref), known = accounts[account];
  if (!account || !bank || bank === 'MANUAL' || receiptBankPending(bank, ref) || (known && known.day > day)) return;
  accounts[account] = { bank: bank, day: day };
}
// what a row received is called when its email doesn't say who sent the money
const NO_SENDER_RE = /^(?:Incoming transfer|Interbank transfer received|LAFISE deposit|Transferencia recibida|Pago al Instante|Cr[ée]dito recibido|Added by hand)/i;
/** Whether a row received can be of this sender: it names them (whole, cut, or a part: "Luis"), or names nobody. Pure. */
function namesTheSender(name, sender) {
  const plain = String(name || '').replace(/\s*\(.*$/, '');   // LAFISE's app adds the motive
  if (NO_SENDER_RE.test(plain)) {
    const bank = /\bdesde\s+(.+)$/i.exec(plain);
    return !bank || /reservas/i.test(bank[1]);
  }
  const words = normalizedWords(plain), theirs = normalizedWords(sender);
  return (words.length > 0 && words.every(w => theirs.indexOf(w) !== -1)) || endsWithHolder(plain, sender);
}
function receivedEntry(date, currency, amount, name, ref, bank) {
  return { key: incomingKey('', currency, amount), day: dayNumber(date), name: name, ref: ref, bank: String(bank || ''), kind: isReceiptRef(ref) ? 'receipt' : isStatementRef(ref) ? 'statement' : 'notice', taken: {} };
}
/** The closest row that is the same money as this one, one of the two a receipt; or null. */
function findReceiptPair(index, e) {
  let best = null;
  (index.received[e.key] || []).forEach(o => {
    if ((o.kind === 'receipt') === (e.kind === 'receipt') || o.taken[e.kind] || !(Math.abs(o.day - e.day) <= STATEMENT_MATCH_DAYS)) return;
    if (!(e.kind === 'receipt' ? namesTheSender(o.name, e.name) : namesTheSender(e.name, o.name))) return;
    if (!best || Math.abs(o.day - e.day) < Math.abs(best.day - e.day)) best = o;
  });
  return best;
}

/**
 * v1.1.200: BDI's transfers to another bank saved before their number was read (no TxRef), by day and amount: how many notices as the sender more
 * than copies as the beneficiary (extractBDITransferTransactions). A copy you delete is read again by the next run: it must not come back. Pure.
 */
function bdiNotice(bank, type, subject) {   // 1 the sender's, -1 the copy, 0 anything else
  const m = bank === 'BDI' && type === 'Transfer' && /Interbancaria( Beneficiario)?\s*$/i.exec(String(subject || ''));
  return m ? (m[1] ? -1 : 1) : 0;
}
function bdiNoticeKey(date, currency, amount) { return normalizeDateForCompare(date) + '|' + incomingKey('BDI', currency, amount); }
function savedWithoutNumber(index, t) {
  const kind = bdiNotice(t.bank, t.type, t.subject), key = kind && bdiNoticeKey(t.date, t.currency, t.amount), extra = (index.unnumbered || {})[key] || 0;
  if (!(extra * kind < 0)) return false;
  index.unnumbered[key] += kind;
  return true;
}

function buildExistingIndex(values) {
  const messageIds = new Set();
  const legacyKeys = new Set();
  const refs = new Set();
  const incoming = {};
  const outgoing = {};   // v1.1.80
  const received = {};   // v1.1.192
  const accounts = {};   // v1.1.195
  const card = {};
  const unnumbered = {};   // v1.1.200
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const id = row[TX_COL.MESSAGE_ID];
    if (id) messageIds.add(String(id));
    else legacyKeys.add(legacyKey(row[TX_COL.DATE], row[TX_COL.BANK], row[TX_COL.AMOUNT]));
    if (row[TX_COL.TX_REF]) refs.add(String(row[TX_COL.TX_REF]));
    if (isSplitPart(id)) continue;   // v1.1.80: a part of a split row is never a notice — the row it splits is
    if (row[TX_COL.TYPE] === 'Incoming' && row[TX_COL.DATE]) {
      const key = incomingKey(row[TX_COL.BANK], row[TX_COL.CURRENCY], row[TX_COL.AMOUNT]);
      // v1.1.195: a receipt pairs only as one (received): under your own bank it would take one of its rows here and another there
      if (!isReceiptRef(row[TX_COL.TX_REF])) (incoming[key] = incoming[key] || []).push({ day: dayNumber(row[TX_COL.DATE]), statement: isStatementRef(row[TX_COL.TX_REF]), paired: false });
      const e = receivedEntry(row[TX_COL.DATE], row[TX_COL.CURRENCY], row[TX_COL.AMOUNT], row[TX_COL.MERCHANT], row[TX_COL.TX_REF], row[TX_COL.BANK]);
      e.id = String(id || '');
      (received[e.key] = received[e.key] || []).push(e);
      learnReceiptAccount(accounts, e.ref, e.bank, e.day);
    }
    const type = row[TX_COL.TYPE] || 'Transaction';
    const notice = row[TX_COL.TX_REF] || !row[TX_COL.DATE] ? 0 : bdiNotice(row[TX_COL.BANK], type, row[TX_COL.SUBJECT]);
    if (notice) { const key = bdiNoticeKey(row[TX_COL.DATE], row[TX_COL.CURRENCY], row[TX_COL.AMOUNT]); unnumbered[key] = (unnumbered[key] || 0) + notice; }
    if (row[TX_COL.DATE] && isOutgoingPairRow(type, row[TX_COL.AMOUNT], row[TX_COL.TX_REF])) {   // v1.1.80
      const key = incomingKey(row[TX_COL.BANK], row[TX_COL.CURRENCY], row[TX_COL.AMOUNT]);
      (outgoing[key] = outgoing[key] || []).push({ day: dayNumber(row[TX_COL.DATE]), statement: isStatementOutRef(row[TX_COL.TX_REF]), paired: false });
    }
    if (CARD_PAIR_TYPES[type] && row[TX_COL.DATE] && !String(row[TX_COL.DESCRIPTION] || '').endsWith(RIDE_HOLD_SUFFIX)) {
      const entry = cardPairEntry(row[TX_COL.DATE], row[TX_COL.CURRENCY], row[TX_COL.AMOUNT], row[TX_COL.MERCHANT], row[TX_COL.TX_REF]);
      addCardEntry({ card: card }, cardPairKey(row[TX_COL.BANK], type, row[TX_COL.AMOUNT]), entry);
    }
  }
  const index = { messageIds: messageIds, legacyKeys: legacyKeys, refs: refs, incoming: incoming, outgoing: outgoing, received: received, accounts: accounts, card: card, unnumbered: unnumbered };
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
  const banks = {};   // v1.1.195: saved receipts whose bank is known now: Id → bank
  let duplicates = 0;
  if (!index.incoming) index.incoming = {};
  if (!index.outgoing) index.outgoing = {};   // v1.1.80
  if (!index.received) index.received = {};   // v1.1.192
  if (!index.accounts) index.accounts = {};   // v1.1.195
  if (!index.card) index.card = {};
  for (const t of transactions) {
    const id = t.messageId ? String(t.messageId) : '';
    const key = legacyKey(t.date, t.bank, t.amount);
    const ref = t.txRef ? String(t.txRef) : '';
    // v1.1.23: the bank's own transaction id wins — the same BANESCO transfer notice
    // arrived twice (identical content, two Gmail messages, so two message ids).
    if ((id && index.messageIds.has(id)) || index.legacyKeys.has(key) || (ref && index.refs.has(ref)) || savedWithoutNumber(index, t)) {
      duplicates++;
      continue;
    }
    if (t.type === 'Incoming') {   // v1.1.66: the same transfer received, from its email and from the statement
      const inKey = incomingKey(t.bank, t.currency, t.amount), day = dayNumber(t.date), statement = isStatementRef(ref);
      const pair = isReceiptRef(ref) ? null : findIncomingPair(index, inKey, day, statement);
      if (pair) {
        pair.paired = true;
        duplicates++;
        Logger.log('Already saved from ' + (statement ? 'its notice' : 'the statement') + ': ' + t.bank + ' ' + (t.currency || 'DOP') + ' ' +
          Math.abs(Number(t.amount)).toFixed(2) + ' received ' + normalizeDateForCompare(t.date) + ' — not saved twice');
        continue;
      }
      const e = receivedEntry(t.date, t.currency, t.amount, t.merchant, ref, t.bank), twin = findReceiptPair(index, e);   // v1.1.192
      if (twin) {
        twin.taken[e.kind] = true;
        if (receiptBankPending(twin.bank, twin.ref) && e.bank && e.bank !== 'MANUAL') {   // v1.1.195: the money is in the bank that notifies it
          if (twin.row) twin.row.bank = e.bank; else if (twin.id) banks[twin.id] = e.bank;
          learnReceiptAccount(index.accounts, twin.ref, e.bank, twin.day);
        }
        duplicates++;
        Logger.log('Already saved from ' + (e.kind === 'receipt' ? 'another notice of it' : 'the sender\'s receipt') + ': ' + t.bank + ' ' + (t.currency || 'DOP') + ' ' +
          Math.abs(Number(t.amount)).toFixed(2) + ' received ' + normalizeDateForCompare(t.date) + ' — not saved twice');
        continue;
      }
      e.row = t;
      (index.received[e.key] = index.received[e.key] || []).push(e);
      if (e.kind !== 'receipt') (index.incoming[inKey] = index.incoming[inKey] || []).push({ day: day, statement: statement, paired: false });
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
  fresh.forEach(t => {   // v1.1.195: at the end, when the whole run has said what it knows of each account
    if (!receiptBankPending(t.bank, t.txRef)) return;
    const account = receiptAccount(t.txRef), known = index.accounts[account];
    if (known) t.bank = known.bank;
    else Logger.log('Received through a ' + t.bank + ' receipt, which doesn\'t name your bank' + (account ? ' (account ending in ' + account + ')' : '') +
      ': if it isn\'t ' + t.bank + ', change its Bank in Transactions' + (account ? '; the next ones to that account will follow' : ''));
  });
  return { fresh: fresh, duplicates: duplicates, banks: banks };
}

function transactionToRow(t) {
  return [
    t.date, t.bank, cellText(t.merchant), t.amount, t.currency || 'DOP', t.category || '',
    cellText(t.description), cellText(t.subject), t.timestamp, t.isCredit ? 'YES' : 'NO',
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
 * v1.1.200: a name without the codes some stores add, others at each charge ("MUSICAPP*P11A222B3C", "TELEFONO PAGO 8095550123"): five digits in a
 * row, or eight letters and digits or more with a letter between two digits. "FD05" is a branch, "2026" a year; the first word is the name. Pure.
 */
function withoutStoreCodes(name) {
  let words = 0;
  return String(name === null || name === undefined ? '' : name).replace(/[A-Za-z0-9]+/g, w => (words++ && (/\d{5}/.test(w) || (w.length >= 8 && /\d[A-Za-z]+\d/.test(w))) ? ' ' : w));
}

/**
 * v1.1.199: a store's name without its city and country, which each bank writes its own way ("X SANTO DOMINGO DOM", "X Santo Domingododom",
 * "X DISTRITO NACI"). A single word keeps its city unless the country follows it: "HOTEL SANTIAGO" is not "HOTEL". v1.1.200: nor its codes. Pure.
 */
const STORE_CITY_RE = /^(.+?) (?:SANTO DOMIN[A-Z]*|DISTRITO NACI[A-Z]*|SANTIAGO|PUNTA CANA)(?: (?:ESTE|OESTE|NORTE|DE GUZ[A-Z]*|REP[A-Z]*))*( DOM)?$/;
function storeKey(name) {
  const text = withoutStoreCodes(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const m = text.match(STORE_CITY_RE);
  if (m && (m[2] || /DODOM$|SDDOM$/.test(text) || m[1].indexOf(' ') !== -1)) return m[1];
  return text.replace(/(.) DOM$/, '$1');
}
/** v1.1.200: whether two storeKeys are one store: the same, or two words or more of one and the other goes on ("X COM CITY", "X COM CITY USA"),
 *  unless those words are any company's ("OPERADORA DE"). Pure. */
function sameStore(a, b) {
  const [less, more] = a.length <= b.length ? [a, b] : [b, a];
  return less === more || (less.indexOf(' ') !== -1 && more.indexOf(less + ' ') === 0 && !less.split(' ').every(w => STORE_COMMON_WORD_RE.test(w)));
}

// v1.1.199: words that don't tell one store from another. Banks cut names short: "INVERSIONES" or "OPERADORA DE" can be any company.
// v1.1.200: nor does the payment company's name alone ("PAYPAL", "CARDNET"), or a word of the charge itself ("PAGO", "VENTAS ONLINE")
const STORE_COMMON_WORD_RE = new RegExp('^(?:[A-Z]|INVERSION[A-Z]*|OPERADOR[A-Z]*|COMERCIAL[A-Z]*|DISTRIBUID[A-Z]*|IMPORTAD[A-Z]*|CORPORACI[A-Z]*|CORP|' +
  'EMPRESA[A-Z]*|SERVICIO[A-Z]*|SOLUCION[A-Z]*|NEGOCIO[A-Z]*|GRUPO|COMPANIA|CIA|CONSORCIO|TIENDAS?|PLAZA|CENTRO|SRL|SA|EIRL|DE|DEL|LA|EL|LOS|LAS|EN|' +
  'PAYPAL|CARDNET|AZUL|VISANET|SQ|SUMUP|STRIPE|MERCADOPAGO|PAYU|EBANX|DLO|DLOCAL|PAGOS?|COMPRAS?|POS|CONSUMOS?|ECOMM[A-Z]*|INTERNET|ONLINE|WEB|VENTAS?|SUCURSAL|OFICINA|' +
  'PRODUCTOS?|INDUSTRIAS?|VARIOS|\\d+|SANTO|DOMINGO|ESTE|OESTE|NORTE|DISTRITO|NACIONAL|SANTIAGO|PUNTA|CANA|DOM|RD)$');

/** v1.1.199: the store of a purchase the tracker has no category for ('' for anything else). `computed`: computeRecategorization's. */
function unknownStore(row, computed) {
  if (computed.type !== 'Transaction' || computed.category !== FALLBACK_CATEGORY || isSplitPart(row[TX_COL.MESSAGE_ID])) return '';
  const name = String(row[TX_COL.DESCRIPTION] || '') || String(row[TX_COL.MERCHANT] || '');
  if ([UNKNOWN_MERCHANT, GARBLED_PLACEHOLDER, REVERSAL_UNMATCHED].indexOf(name) !== -1) return '';
  const store = storeKey(name);
  return store.split(' ').every(word => STORE_COMMON_WORD_RE.test(word)) ? '' : store;
}

/**
 * v1.1.199 (asked: a store categorized by hand was Unclassified again at its next purchase): what your categories teach. One set by hand
 * on a purchase of a store the tracker doesn't know is that store's: { by: { store: category }, mixed: [stores given more than one] }, and
 * a mixed one is not guessed. Exclude, Split and Investments & savings are about one purchase, not its store. Nothing is stored: it is
 * read from Transactions each time, so clearing or changing the category you set undoes or corrects the rest. v1.1.200: `from`, the row that taught it. Pure.
 */
function learnedCategories(values, computed) {
  const by = {}, mixed = {}, from = {};
  values.forEach((row, i) => {
    const store = unknownStore(row, computed[i]);
    if (!store || !isManualCategory(row, computed[i].category)) return;
    const category = canonicalCategory(legacyCategoryFor(row[TX_COL.CATEGORY], FALLBACK_CATEGORY) || row[TX_COL.CATEGORY]);
    if (category === FALLBACK_CATEGORY || !isSpendingCategory(category)) return;
    if (by[store] && by[store] !== category) mixed[store] = true;
    by[store] = category; from[store] = row;
  });
  Object.keys(mixed).forEach(store => { delete by[store]; });
  return { by: by, mixed: Object.keys(mixed), from: from };
}
/** v1.1.200: the same, from what Transactions says now, to show it: { stores: [{ store, category, day, more }], mixed }. Pure. */
function learnedStores(values) {
  const said = values.map(r => ({ type: r[TX_COL.TYPE] || 'Transaction', category: String(r[TX_COL.AUTO_CATEGORY] || '') })), learned = learnedCategories(values, said), more = {};
  values.forEach((r, i) => {   // what it gave to others: its category, by the tracker
    const store = unknownStore(r, { type: said[i].type, category: FALLBACK_CATEGORY });
    if (learned.by[store] === said[i].category && String(r[TX_COL.CATEGORY]) === said[i].category) more[store] = (more[store] || 0) + 1;
  });
  return { mixed: learned.mixed.sort(), stores: Object.keys(learned.by).sort().map(s => ({ store: s, category: learned.by[s], more: more[s] || 0,
    day: learned.from[s][TX_COL.DATE] ? normalizeDateForCompare(learned.from[s][TX_COL.DATE]) : '' })) };
}

/**
 * v1.1.39: Bank Transfers is rebuilt from Transactions on every run, so a category typed THERE was lost. Before
 * recategorizing, a Bank Transfers category that differs from its Transactions row is copied back as your own.
 * Rows are matched by the hidden Id (Gmail message id), or — on a sheet from before it — by date, beneficiary and amount.
 * v1.1.200 (reported: one cleared or changed in Transactions came back): a difference is an edit made there only if it isn't
 * the category the tracker wrote (TRANSFERS_WRITTEN); otherwise the one that changed is Transactions, and it stays.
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
  const idCol = header.indexOf('Id'), written = header.indexOf(TRANSFERS_WRITTEN);
  // a sheet from v1.1.54 to v1.1.199: what is typed there reaches Transactions at once (onEditTransferCategory), so the difference is Transactions'
  if (idCol !== -1 && written === -1) return [];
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
    if (written !== -1 && edited === String(b[written] || '').trim()) return;
    if (edited && edited !== String(txValues[i][TX_COL.CATEGORY] || '').trim()) {
      txValues[i][TX_COL.CATEGORY] = edited;
      changed.push(i);
    }
  });
  return changed;
}

/** v1.1.195: the bank of saved receipts (Id → bank), known now that yours notified the same money; the parts of a split row, too. */
function setReceiptBanks(sheet, values, banks) {
  if (!Object.keys(banks).length) return;
  try {
    for (let i = 1; i < values.length; i++) {
      const id = String(values[i][TX_COL.MESSAGE_ID] || ''), bank = banks[isSplitPart(id) ? splitParentId(id) : id];
      if (!bank) continue;
      sheet.getRange(i + 1, TX_COL.BANK + 1).setValue(bank);
      Logger.log('Bank of a transfer received ' + normalizeDateForCompare(values[i][TX_COL.DATE]) + ': ' + bank + ', which notified it, instead of ' + values[i][TX_COL.BANK]);
    }
  } catch (error) { Logger.log('⚠️ The bank of a transfer received could not be changed: ' + error); }
}

function saveTransactions(transactions) {
  const results = { success: 0, failed: 0, duplicates: 0, reversalsUnmatched: 0, rows: [] };   // v1.1.167: rows, the ones saved
  if (!transactions || transactions.length === 0) return results;

  const sheet = getOrCreateSheet(TRANSACTIONS_SHEET);
  ensureTransactionsSchema(sheet);
  const existing = sheet.getDataRange().getValues();
  const selection = selectNewTransactions(transactions, buildExistingIndex(existing));
  results.duplicates = selection.duplicates;
  setReceiptBanks(sheet, existing, selection.banks);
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
  // v1.1.186: BHD's transfers between your own products saved before they were recognized (no "(own account)" in them)
  if (type === 'Transfer' && !category && BHD_OWN_TRANSFER_RE.test(subject)) category = EXCLUDE_CATEGORY;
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
  const notImported = importTypedTransfers();   // v1.1.54, v1.1.57: the rows typed by hand, before their sheets are rebuilt below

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
    let keptManual = 0, taughtRows = 0;

    const computed = values.map(row => {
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
      return computeRecategorization(row, rawCustomRules, investmentKeywords);
    });
    const learned = learnedCategories(values, computed);   // v1.1.199
    values.forEach((row, i) => {
      const r = computed[i], taught = learned.by[unknownStore(row, r)] || '';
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
      const category = manual ? row[TX_COL.CATEGORY] : taught || r.category;
      if (!manual && taught && asText(row[TX_COL.CATEGORY]) !== taught) taughtRows++;
      // v1.1.199: the row that teaches keeps the tracker's own (it would stop being yours); one you put back to Unclassified, what was
      // learned, for the same reason
      const auto = (manual && row[TX_COL.CATEGORY] !== r.category ? r.category : taught || r.category) || AUTO_NONE;
      if (asText(row[TX_COL.AUTO_CATEGORY]) !== auto) { row[TX_COL.AUTO_CATEGORY] = auto; changedCols.add(TX_COL.AUTO_CATEGORY); }
      [[TX_COL.TYPE, r.type], [TX_COL.CATEGORY, category], [TX_COL.CURRENCY, r.currency],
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
    const stores = Object.keys(learned.by).length;   // v1.1.199
    if (stores) Logger.log('🧠 Learned from the categories you set by hand: ' + stores + ' store(s), ' + taughtRows + ' purchase(s) changed');
    if (learned.mixed.length) Logger.log('🧠 Given more than one category by hand, so not guessed: ' + learned.mixed.join(', '));
  }

  timeLap('categories');
  const rebuildCounts = rebuildDerivedSheets(notImported);
  timeLap('derived sheets');
  // v1.1.24; v1.1.28: styles too (formatDataSheets, in its two parts to time each)
  styleTrackerSheets(opts && opts.restyle);
  timeLap('styles');
  const investments = investmentSheetStyles();   // v1.1.193: from the menu, not those it did not touch
  autoFitDataSheets(opts && opts.restyle ? name => !investments[name] || !!STYLED_NOT_FITTED[name] : null);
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

/** `notImported` (importTypedTransfers): the transfer sheets with rows typed by hand that could not be saved: left as they are. */
function rebuildDerivedSheets(notImported) {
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
    }
    const rows = (byBank[bank] || []).map(r => {
      const note = notes[rawNoteKey(r[0], r[2], r[4], r[7])];
      if (note !== undefined) r[6] = note;
      return r;
    });
    replaceRows(sheet, rows, 8);   // v1.1.187
    if (rows.length > 0) {
      sheet.getRange(2, 1, rows.length, 1).setNumberFormat('yyyy-MM-dd');
      sheet.getRange(2, 5, rows.length, 1).setNumberFormat('#,##0.00');
    }
  });

  const fill = (sheet, rows) => {
    ensureWrittenColumn(sheet);   // v1.1.200
    replaceRows(sheet, rows.map(r => r.concat([r[3]])), TRANSFERS_WRITTEN_COL);   // v1.1.187: one write
    if (!rows.length) return;
    sheet.getRange(2, 1, rows.length, 1).setNumberFormat('yyyy-MM-dd');
    sheet.getRange(2, 5, rows.length, 1).setNumberFormat('#,##0.00');
  };
  const kept = notImported || [];
  if (kept.indexOf('Bank Transfers') === -1) {
    const transfersSheet = getOrCreateTransfersSheet();
    migrateTransfersLayout(transfersSheet);
    fill(transfersSheet, transfers);
  }

  // v1.1.51: Incoming Transfers — created the first time there's money received
  let inSheet = ss.getSheetByName(INCOMING_SHEET);
  if (incoming.length && !inSheet) inSheet = getOrCreateTransfersSheet(INCOMING_SHEET);
  if (inSheet && kept.indexOf(INCOMING_SHEET) === -1) {
    fill(inSheet, incoming);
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
 * v1.1.187: what you typed on the Dashboard and Cards (rates, month, cards' notes), kept while both are cleared and built
 * again: a build cut half way lost it, and the next one started from the default rates. `null`: built, nothing to keep.
 */
const DASH_EDITS_PROPERTY = 'DASHBOARD_EDITS';
function keepDashboardEdits(inputs) {
  try {
    const props = PropertiesService.getScriptProperties();
    if (inputs) props.setProperty(DASH_EDITS_PROPERTY, JSON.stringify(inputs));
    else props.deleteProperty(DASH_EDITS_PROPERTY);
  } catch (error) { Logger.log('Could not keep what you edited on the Dashboard while it is rebuilt: ' + error); }
}
function keptDashboardEdits() {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty(DASH_EDITS_PROPERTY) || '{}',
      (key, v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? new Date(v) : v)) || {};
  } catch (error) { return {}; }
}

/**
 * Reads what the user typed on the current Dashboard: from the named
 * ranges when they exist, otherwise from the v1.1.19/20 addresses (first
 * build of this layout). Pure apart from reading cells.
 */
function readDashboardInputs(ss, sheet) {
  const inputs = Object.assign({ month: DASH_CURRENT_MONTH, year: DASH_CURRENT_YEAR, usd: null, eur: null, cop: null, ratesUpdated: null, cards: null },
    keptDashboardEdits());   // v1.1.187: of a build cut half way; a cell with a value comes first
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

/**
 * v1.1.179 (requested): 📊 Dashboard goes back to "Current year". Another year can be seen without it (every number is a formula
 * over the Year cell). Coming back from another year, its month goes too: December 2026 would become an empty December 2027. Pure.
 */
function dashboardOnCurrentYear(inputs, thisYear) {
  const elsewhere = inputs.year !== DASH_CURRENT_YEAR && inputs.year !== thisYear;
  return Object.assign({}, inputs, { year: DASH_CURRENT_YEAR, month: elsewhere ? DASH_CURRENT_MONTH : inputs.month });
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
/** v1.1.188: what is kept about sheets that are deleted for good (Reset System): their look, groups and column widths. */
function forgetSheets(names) {
  const props = PropertiesService.getScriptProperties();
  [[SHEET_STYLES_PROPERTY, readSheetStyles()], [SHEET_GROUPS_PROPERTY, readSheetGroups()]].forEach(([property, all]) => {
    names.forEach(name => { delete all[name]; });
    props.setProperty(property, JSON.stringify(all));
  });
  names.forEach(name => props.deleteProperty('COLUMN_FIT:' + name));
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
const USUAL_FIXED_MARGIN = 0.02;   // v1.1.181: how far from their average three months of a fixed cost are still "the same" (dollars move with the rate)
const NO_USUAL_YET = 'no other month this year yet';   // v1.1.201
function buildYearSheet(ss, lines, netRef, perYear) {   // perYear: v1.1.201, the usual month starts over each January (Setup Wizard)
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
  sheet.getRange(Y.head, 16).setNote('The average of the other months: all those of the year that have ended, with spending, without the month chosen in the Dashboard. ' +
    (perYear ? 'It starts over each January, as you chose in the Setup Wizard: none in January, and one or two months until April. '
      : 'With fewer than three, the last months of the year before complete them. ') +
    'A fixed category with about the same amount (within 2%) in the three months before the one chosen: that amount. The bars of the Dashboard and the summary emails compare with this number.');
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
  // year has fewer than three others, the last months of the year before complete them (so do the emails since
  // v1.1.191). Hidden: R:T that year's October, November and December; U:V what they add to each row for the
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
  // v1.1.201: starting over each year, those months add nothing here; R:T stay for the bills still to come (W) and "vs. previous month"
  const withSpending = n => perYear ? '0' : ['T', 'S', 'R'].map((L, k) => `IF(AND(${n}<=${2 - k},$${L}$${Y.total}>0),1,0)`).join('+');
  // v1.1.191: only months that have ended count. With a past month on show, the one running was one more, a few days old: on December 2
  // November's usual month was a twelfth lower. J, the first day of the month running; K, whether the month on show has ended
  const heads = `$C$${Y.head}:$N$${Y.head}`;
  sheet.getRange(3, 10, 1, 2).setFormulas([['=DATE(YEAR(TODAY()),MONTH(TODAY()),1)', `=IF(INDEX(${heads},1,$C$3)<$J$3,1,0)`]]);
  sheet.getRange(3, 5, 1, 4).setFormulas([[
    `=COUNTIFS(${totals},">0",${heads},"<"&$J$3)-$K$3*IF(INDEX(${totals},1,$C$3)>0,1,0)`, `=$E$3+${withSpending('$E$3')}`,
    `=COUNTIF(${totals},">0")-IF($D$3=YEAR(TODAY()),IF(INDEX(${totals},1,MONTH(TODAY()))>0,1,0),0)`, `=$G$3+${withSpending('$G$3')}`]]);
  sheet.getRange(Y.first, 21, rowsN, 2).setFormulas(Array.from({ length: rowsN }, (_, i) => ['$E$3', '$G$3'].map(n =>
    perYear ? '=0' : '=' + ['T', 'S', 'R'].map((L, k) => `IF(${n}<=${2 - k},$${L}${Y.first + i},0)`).join('+'))));
  // v1.1.176 (asked: where to see each category's average): P, the usual month — it was only in the Dashboard's hidden
  // column M, which now reads it from here: one number for the column, the bars and the cards. v1.1.177: a month below
  // zero (a refund) is subtracted, as both emails do; left out, the categories added up to more than their group
  // v1.1.181 (requested): a fixed category whose three months before the one on show were about the same (a rent raised in
  // September) has that amount, not the average of the whole year — what the emails' three months already gave. Three months
  // at zero are not "the same": a yearly insurance keeps its average. So groups, subtotals and TOTAL add up their rows.
  // v1.1.191: the emails compute the same in usualMonth() (05_dailySummary.gs): change both
  const prior = (r, k) => `IF($C$3>${k},INDEX($C$${r}:$N$${r},1,MAX(1,$C$3-${k})),INDEX($R$${r}:$T$${r},1,MIN(3,MAX(1,3+$C$3-${k}))))`;
  sheet.getRange(Y.first, 16, rowsN, 1).setFormulas(Array.from({ length: rowsN }, (_, i) => {
    const r = Y.first + i, months = `$C$${r}:$N$${r}`, x = lines[i];
    if (r === Y.pct) return [`=IFERROR($P$${Y.total}/${netRef},0)`];
    if (r === Y.total) return [`=SUM(${groupRows.concat([Y.transfers]).map(g => 'P' + g).join(',')})`];
    if (r > Y.pct) return [`=SUMPRODUCT((${flags}="${r === Y.fixed ? 'Fixed' : 'Variable'}")*(P${Y.first}:P${Y.lastCat}))`];
    if (x && !x.category) return [`=SUM(P${r + 1}:P${r + x.cats})`];
    const average = `IFERROR((SUMIF(${heads},"<"&$J$3,${months})-$K$3*INDEX(${months},1,$C$3)+$U$${r})/$F$3,0)`;
    if (!x || !isFixedCategory(x.category)) return ['=' + average];
    const three = [1, 2, 3].map(k => prior(r, k)), list = three.join(','), mean = `(${three.join('+')})/3`;
    return [`=IF(AND(${perYear ? '$C$3>3,' : ''}MIN(${list})>0,MIN(${list})>=${1 - USUAL_FIXED_MARGIN}*${mean},MAX(${list})<=${1 + USUAL_FIXED_MARGIN}*${mean}),${mean},${average})`];
  }));
  // v1.1.175: W, each fixed category's usual cost not paid yet this month, over the three months before — exactly the daily
  // email's (computeDailySummary, pendingFixed). As one sum, a fixed cost above its usual hid another one still to pay
  const back = (r, k) => `IF(MONTH(TODAY())>${k},INDEX($C$${r}:$N$${r},1,MAX(1,MONTH(TODAY())-${k})),INDEX($R$${r}:$T$${r},1,MIN(3,MAX(1,3+MONTH(TODAY())-${k}))))`;
  sheet.getRange(3, 9).setFormula('=' + [1, 2, 3].map(k => `IF(${back(Y.total, k)}=0,0,1)`).join('+'));
  // v1.1.202: and for each variable one, what was bought this month (no transfers): the pace multiplies only that, as the email (isDayToDay)
  const bought = row => '=' + fxSum(`Transactions!$F:$F,$B${row},${spend},Transactions!$L:$L,"<>Transfer",Transactions!$L:$L,"<>Incoming",` +
    'Transactions!$A:$A,">="&$J$3,Transactions!$A:$A,"<"&EDATE($J$3,1)');
  sheet.getRange(Y.first, 23, n, 1).setFormulas(lines.map((x, i) => [x.category && !isFixedCategory(x.category) ? bought(Y.first + i) : x.category
    ? `=MAX(0,IFERROR((${[1, 2, 3].map(k => back(Y.first + i, k)).join('+')})/$I$3,0)-INDEX($C$${Y.first + i}:$N$${Y.first + i},1,MONTH(TODAY())))` : '=0']));
  sheet.getRange(Y.fixed, 23, 2, 1).setFormulas(['Fixed', 'Variable'].map(kind => [`=SUMPRODUCT((${flags}="${kind}")*(W${Y.first}:W${Y.lastCat}))`]));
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

function buildOrRefreshDashboard(opts) {   // v1.1.179: { currentYear } from the menu's Dashboard
  const timeLap = lapTimer('Dashboard');   // v1.1.172
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const config = getConfig();
  const userEmail = config ? config.email : '';
  refreshAutoDeductions();   // v1.1.24: DOP automatic mode follows the current payroll parameters
  ensureConfigNamedRanges();

  let sheet = ss.getSheetByName(DASH_SHEET);
  let inputs = readDashboardInputs(ss, sheet);
  if (opts && opts.currentYear) inputs = dashboardOnCurrentYear(inputs, new Date().getFullYear());
  keepDashboardEdits(inputs);   // v1.1.187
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
  // v1.1.186: "By bank" too — it took off every transfer received, so its banks didn't add up to the TOTAL
  const spentWhere = crit => `(${fxSum(`${spend},Transactions!$L:$L,"<>Incoming",${notCats},${crit}`)})+` +
    `(${fxSum(`Transactions!$L:$L,"Incoming",Transactions!$F:$F,"<>",${notCats},${crit}`)})`;
  const soFar = (from, to) => spentWhere(`Transactions!$A:$A,">="&${from},Transactions!$A:$A,"<"&${to}`);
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
  const Y = buildYearSheet(ss, lines, `Dashboard!${NET_DOP}`, !!(config && config.usualPerYear));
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
    `${curOf(Y.variable)}+Year!$W$${Y.variable}*(DAY(EOMONTH(TODAY(),0))/DAY(TODAY())-1),"")`);   // v1.1.202: only what was bought is extrapolated
  const PACE = '$L$3';
  // v1.1.147 (reported: "Restaurants ▲80%" where the email said about +40%): a usual month is the average of the year's
  // OTHER months with spending — the month on show (half of it, while it runs) lowered it
  // v1.1.163: over every other month with any spending, as the emails do — over the category's own months, a yearly trip was
  // "usual" every month, and the categories' usual months added up to more than the average month
  const usualOf = r => `Year!$P$${r}`;   // v1.1.176: computed and shown in the Year tab
  const variableUsual = `="Variable in a usual month: "&IF(Year!$F$3=0,"${NO_USUAL_YET}","RD$"&TEXT(${usualOf(Y.variable)},"#,##0"))`;   // v1.1.201: not RD$0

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
      note2: variableUsual });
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
      sheet.getRange(r, 18).setFormula('=' + spentWhere(`Transactions!$B:$B,"${bank}",${periodCrit}`));   // v1.1.70; v1.1.80; v1.1.186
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
  sheet.getRange(R.fvUsual, 8, 1, 4).merge().setFormula(variableUsual)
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
  keepDashboardEdits(null);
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
  // v1.1.187: written on every row each time — Sheets reads a link back as its text, so a row not seen in a run lost it
  const linkOf = id => !/^(typed|notice|ibkr):/.test(String(id)) ? '=HYPERLINK("https://mail.google.com/mail/u/0/#all/' + id + '","Open")' : '';   // v1.1.54: not an email → no link (v1.1.80: nor an IBKR row)
  (entries || []).forEach(e => {
    const snippet = String(e.snippet || '').replace(/<https?:[^>]*>/g, ' ').replace(/https?:\/\/\S+/g, ' ')   // v1.1.37: no link noise
      .replace(/\s+/g, ' ').trim().substring(0, 300);
    const known = byId[e.id];
    if (known) {                                                               // seen before: refresh, keep the Status
      known[3] = e.reason; known[4] = snippet; known[8] = now;
    } else {
      const row = [e.date, e.bank, e.subject, e.reason, snippet, '', 'New', now, now, e.id];
      rows.push(row); byId[e.id] = row;
    }
  });
  rows.sort((a, b) => (b[0] instanceof Date ? b[0].getTime() : 0) - (a[0] instanceof Date ? a[0].getTime() : 0));
  rows.forEach(r => { [2, 3, 4].forEach(c => { r[c] = cellText(r[c]); }); r[5] = linkOf(r[idCol]); });
  replaceRows(sheet, rows, width);   // v1.1.187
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
  if (range.getLastRow() < 2) return;
  const first = Math.max(2, range.getRow()), n = range.getLastRow() - first + 1;
  const rows = sheet.getRange(first, 1, n, ID).getValues();
  // v1.1.192: a row pasted whole brings the hidden Id of the one it was copied from: its category went to that one, and the next update
  // took it for saved and erased it. It is a new row (a row moved, with cut and paste, is not anywhere else and keeps its Id)
  if (range.getLastColumn() >= ID) {
    const all = sheet.getRange(2, ID, sheet.getLastRow() - 1, 1).getValues().map(r => String(r[0] || '').trim());
    rows.forEach((r, i) => {
      const id = String(r[ID - 1] || '').trim();
      if (!id || !all.some((x, j) => x === id && (j + 2 < first || j + 2 > range.getLastRow()))) return;
      sheet.getRange(first + i, ID).setValue('');
      r[ID - 1] = '';
    });
  }
  // v1.1.192: what is typed over a saved row is undone by the next update, and nothing said so. Not a row pasted whole: that is a copy
  if ((range.getColumn() !== CAT || range.getLastColumn() !== CAT) && range.getLastColumn() < ID && rows.some(r => String(r[ID - 1] || '').trim())) {
    SpreadsheetApp.getActiveSpreadsheet().toast('This row is already saved: only its Category can be changed here, and the next update undoes the rest. ' +
      'To add a transfer, type it in an empty row.', '⚠️ ' + name, 12);
  }
  if (range.getColumn() > CAT || range.getLastColumn() < CAT) return;
  const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  if (!tx || tx.getLastRow() < 2) return;
  const ids = tx.getRange(2, TX_COL.MESSAGE_ID + 1, tx.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const byCategory = {}, column = columnLetter(TX_COL.CATEGORY + 1), written = hasWrittenColumn(sheet) ? sheet.getRange(first, TRANSFERS_WRITTEN_COL, n, 1).getValues() : null;
  rows.forEach((r, i) => {
    const id = String(r[ID - 1] || '').trim();
    if (!id) return;                                   // typed by hand: saved at the next update
    const at = ids.indexOf(id);
    if (at === -1) return;
    const category = String(r[CAT - 1] || '').trim();
    (byCategory[category] = byCategory[category] || []).push(column + (at + 2));
    if (written) written[i][0] = category;
  });
  // v1.1.200: a write per category, not one per row: a paste of 100 rows made 200, and Google cuts onEdit at 30 seconds
  const pasted = Object.keys(byCategory);
  pasted.forEach(category => tx.getRangeList(byCategory[category]).setValue(category));
  if (written && pasted.length) sheet.getRange(first, TRANSFERS_WRITTEN_COL, n, 1).setValues(written);   // it got there: one set later in Transactions wins
}

/** Rows typed by hand in Incoming Transfers → Transactions (Type Incoming, negative, your category kept). */
/**
 * v1.1.187: the rows typed by hand in both transfer sheets → Transactions; always before rebuildDerivedSheets, which rewrites those
 * sheets (✂️ Split did it without this, and the rows typed since the last run were gone). → the sheets that could not be saved.
 */
function importTypedTransfers() {
  return [[INCOMING_SHEET, 'Incoming'], ['Bank Transfers', 'Transfer']].filter(([name, type]) => {
    try { importTypedTransferRows(name, type); return false; } catch (error) {
      Logger.log('Could not save the rows typed in ' + name + ' (they stay there): ' + error);
      return true;
    }
  }).map(x => x[0]);
}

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
  const saved = new Set(), savedById = {};
  // v1.1.58: rows typed by hand that were saved WITHOUT a date (reported, v1.1.57) — typed again, they get their date
  // back instead of being saved a second time
  const undated = {};
  const subject = 'Added by hand in ' + sheetName;
  const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  if (tx && tx.getLastRow() > 1) {
    tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues().forEach((r, i) => {
      if (r[TX_COL.TYPE] !== type) return;
      const k = keyOf(r[TX_COL.DATE], r[TX_COL.MERCHANT], Math.abs(Number(r[TX_COL.AMOUNT]) || 0)), id = String(r[TX_COL.MESSAGE_ID] || '');
      if (id) (savedById[id] = savedById[id] || new Set()).add(k);
      if (r[TX_COL.DATE]) saved.add(k);
      else if (r[TX_COL.SUBJECT] === subject) {
        const k = String(r[TX_COL.MERCHANT]).trim() + '|' + Math.abs(Number(r[TX_COL.AMOUNT]) || 0).toFixed(2);
        (undated[k] = undated[k] || []).push({ row: i + 2, id: String(r[TX_COL.MESSAGE_ID] || '') });
      }
    });
  }
  const add = [], bad = [], ids = [];
  const nameOf = r => cellText(String(r[2] || '').trim()) || 'Added by hand';
  // v1.1.192 (reported: a row added by hand was gone after 🔁 Recategorize): a row copied from another brings its hidden Id, and was
  // taken for the saved one: neither saved nor reported, and erased by the rebuild. It is a new row when it says something else
  // than the row saved with that Id and that one is still in the sheet. (Alone, it can be a row corrected in Transactions.)
  const idOf = r => String(r[W - 1] || '').trim(), isSaved = r => savedById[idOf(r)].has(keyOf(r[0], String(r[2] || ''), typedAmount(r[4]) || 0));
  const inSheet = new Set(values.filter(r => savedById[idOf(r)] && isSaved(r)).map(idOf));
  let repaired = 0;
  values.forEach((r, i) => {
    if (idOf(r) && !(inSheet.has(idOf(r)) && !isSaved(r))) return;                // has its own Id: it comes from Transactions
    if (r.slice(0, W - 1).every(x => x === '' || x === null)) return;             // empty row
    if (r[0] && saved.has(keyOf(r[0], nameOf(r), typedAmount(r[4]) || 0))) return;   // an older sheet's row; v1.1.187: or saved by a run cut right after
    // v1.1.58: the day as yyyy-mm-dd text first, then a NEW date at noon. v1.1.57 passed the cell's own Date on, and
    // rows pasted from Excel (real dates) were saved with none, while rows pasted as text kept theirs (reported)
    const dayKey = r[0] === '' || r[0] === null ? '' : String(normalizeDateForCompare(r[0]) || '').trim();
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
    const d = dm ? new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), 12, 0, 0) : null;
    const amount = typedAmount(r[4]);   // v1.1.66: NaN for a format it can't read safely
    // v1.1.192: and a day that exists — "12/22/2026" typed as text is read day first, and was saved on October 12, 2027
    if (!d || isNaN(d.getTime()) || d.getMonth() !== Number(dm[2]) - 1 || !(amount > 0)) { bad.push(r); return; }
    const uk = nameOf(r) + '|' + amount.toFixed(2);
    if (undated[uk] && undated[uk].length) {        // the same row, saved without its date: date it, don't add it again
      const found = undated[uk].shift();
      tx.getRange(found.row, TX_COL.DATE + 1).setValue(d).setNumberFormat('yyyy-MM-dd');
      sheet.getRange(i + 2, W).setValue(found.id);
      repaired++;
      return;
    }
    const cur = String(r[5] || '').trim().toUpperCase();
    const merchant = nameOf(r);
    const id = 'manual:' + now.getTime() + ':' + (incoming ? 'in' : 'out') + ':' + (i + 2);
    add.push({ date: d, bank: String(r[1] || '').trim().toUpperCase() || 'MANUAL', merchant: merchant,
      amount: incoming ? -amount : amount, currency: VALID_CURRENCIES.has(cur) ? cur : 'DOP', category: String(r[3] || '').trim(),
      autoCategory: AUTO_NONE, type: type, description: merchant, reversal: false, timeKey: '', txRef: '',
      subject: 'Added by hand in ' + sheetName, timestamp: now.toISOString(), messageId: id, isCredit: incoming, isCashback: false });
    ids.push([i + 2, id, r[3]]);
  });
  if (add.length) {
    if (saveTransactions(add).failed) throw new Error('Transactions could not be written');
    // never imported twice, even if the rebuild doesn't follow. v1.1.187: after saving — a run cut in between left rows
    // that looked saved and were not, and the next one erased them
    // v1.1.200: with the category it was saved with, in the same write: cut here, one changed in Transactions was undone by this row's
    const tracked = hasWrittenColumn(sheet);
    ids.forEach(([row, id, category]) => sheet.getRange(row, W, 1, tracked ? 2 : 1).setValues([tracked ? [id, category] : [id]]));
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
    if (Number(r[TX_COL.AMOUNT]) < 0) return;   // v1.1.184: a refund is not a ride: its receipt would turn it into a charge
    rides.push({ i: i, gmailId: id.replace(/_\d+$/, ''), day: dayNumber(r[TX_COL.DATE]), state: rideRowState(r[TX_COL.DESCRIPTION]) });
  });
  const open = rides.filter(x => !x.state && !(daily && dayNumber(now) - x.day > RIDE_DAILY_DAYS));
  if (!open.length) return out;

  const receipts = [];
  const after = Utilities.formatDate(new Date(Math.max(from.getTime() - 86400000,   // v1.1.174: from a few days before the oldest one open
    now.getTime() - (dayNumber(now) - Math.min.apply(null, open.map(x => x.day)) + 3) * 86400000)), Session.getScriptTimeZone(), 'yyyy/MM/dd');
  GmailApp.search(RIDE_RECEIPT_QUERY + ' after:' + after, 0, 200).forEach(thread => thread.getMessages().forEach(m => {
    if (!senderIs(m.getFrom(), 'uber.com') || !RIDE_RECEIPT_SUBJECT.test(String(m.getSubject() || ''))) return;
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
