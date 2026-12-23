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
/** v1.1.189: the merchant of a part, without its "↳": the purchase it comes from. */
function splitMerchant(merchant) { const t = String(merchant || ''); return t.indexOf(SPLIT_PART_MARK) === 0 ? t.slice(SPLIT_PART_MARK.length) : t; }
/**
 * v1.1.189: what the emails need to count a split purchase once: { of(row) → { purchase, whole } } — the id of the row the part
 * comes from ('' for any other row) and the amount of all its parts, in the row's currency. Pure.
 */
function splitIndex(values) {
  const whole = {};
  values.forEach(r => {
    if (isSplitPart(r[TX_COL.MESSAGE_ID])) { const p = splitParentId(r[TX_COL.MESSAGE_ID]); whole[p] = (whole[p] || 0) + (Number(r[TX_COL.AMOUNT]) || 0); }
  });
  return { of: r => {
    const purchase = isSplitPart(r[TX_COL.MESSAGE_ID]) ? splitParentId(r[TX_COL.MESSAGE_ID]) : '';
    return { purchase: purchase, whole: purchase ? whole[purchase] : 0 };
  } };
}
/** The items with the parts of one purchase joined ({merchant, amount}: their sum), in their order. Pure. */
function joinSplitParts(items) {
  const out = [], seen = {};
  items.forEach(it => {
    if (it.purchase && seen[it.purchase]) { seen[it.purchase].amount += it.amount; return; }
    const one = Object.assign({}, it, { merchant: splitMerchant(it.merchant) });
    if (it.purchase) seen[it.purchase] = one;
    out.push(one);
  });
  return out;
}
/** What a purchase was, whole: a promotion's minimum per purchase is not of each part. */
function wholePurchase(it) { return Math.abs(it.whole || it.amount); }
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
    const notImported = importTypedTransfers();   // v1.1.187: before their sheets are rebuilt
    sortSheetByDateDesc(tx, TX_COL.DATE + 1);   // each part where its date goes, not at the end (reported)
    try { rebuildDerivedSheets(notImported); } catch (error) { Logger.log('Split saved; the transfer sheets update at the next run: ' + error); }
    Logger.log('✂️ Split ' + ctx.id + ' into ' + rows.length + ' parts');
    safeToast(rows.length + ' parts saved — the row stays as "' + SPLIT_CATEGORY + '".', '✂️ Split', 6);
    return { ok: true, message: '✂️ Split into ' + rows.length + ' parts: ' + checked.parts.map(p => p.category + ' ' +
      (p.cents / 100).toFixed(2)).join(', ') + '. The Dashboard counts the parts; the row stays (as "' + SPLIT_CATEGORY + '").' };
  }, { busy: '' });   // v1.1.188: the window says it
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
    const notImported = importTypedTransfers();   // v1.1.187
    sortSheetByDateDesc(tx, TX_COL.DATE + 1);
    try { rebuildDerivedSheets(notImported); } catch (error) { Logger.log('Split undone; the transfer sheets update at the next run: ' + error); }
    safeToast(n + ' part(s) deleted.', '✂️ Split undone', 6);
    return { ok: true, message: '✂️ Split undone: ' + n + ' part(s) deleted' + (category ? '; the row is "' + category + '" again.' : '.') };
  }, { busy: '' });   // v1.1.188: the window says it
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
