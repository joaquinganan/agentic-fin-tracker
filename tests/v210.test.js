'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.110: BANESCO's card statement before October 2026 — the description on the line before its row, amounts without
// "RD$", the cut date and the closing balance a line after their labels. Read again by date range, January to September
// went to Unrecognized ("the statement's cut date was not found"). Invented data in that layout.
const OLD = () => fixture('statements/banesco_card_old');

test('the older layout: every row with its own description, the card payment and the cashback, the days to pay', () => {
  const { ctx, plain } = load();
  const r = plain(ctx.parseBanescoCardStatement(OLD()));
  assert.deepEqual(r.problems, []);
  assert.equal(r.cut, '2026-08-11');
  assert.deepEqual(r.entries.map(e => [e.day, e.type, e.amount, e.merchant]), [
    ['2026-07-20', 'Transaction', 2500, 'Supermercado Ejemplo Norte'],
    ['2026-08-04', 'Transaction', 1200, 'Electricidad Ejemplo'],
    ['2026-08-08', 'Card Payment', 3000, 'Abono A Su Cuenta'],
    ['2026-08-11', 'Cashback', 200, 'BANESCO cashback (statement)']]);
  assert.deepEqual(r.due, { cut: '2026-08-11', due: '2026-09-06', closing: -500, minimum: null });
});

test('the older layout still has to add up: to the total line, the summary and the balances', () => {
  const { ctx, plain } = load(), read = t => plain(ctx.parseBanescoCardStatement(t)).problems.join('; ');
  assert.match(read(OLD().replace('100002 1,200.00', '100002 1,100.00')), /rows add up to 3600\.00 in debits/);
  assert.match(read(OLD().replace('0000 -500.00', '0000 -400.00')), /the statement says -400\.00/);
  assert.match(read(OLD().replace('Calle Ejemplo 1 11/AGO/2026', 'Calle Ejemplo 1')), /cut date/);
});

test('the newer layout is read as before', () => {
  const { ctx, plain } = load();
  const r = plain(ctx.parseBanescoCardStatement(fixture('statements/banesco_card')));
  assert.deepEqual(r.problems, []);
  assert.ok(r.entries.length > 0 && r.entries.every(e => e.merchant));
});

// v1.1.110: a more compact Holdings — a warnings band at the top, a TODAY card, the day's change and 30 days per
// position, avg cost / cost basis / dividends and the notes folded, and "Where it is" as ranked bars instead of a pie.
function book(extra) {
  const mock = makeServices();
  const h = load({ services: mock.services });
  const led = h.ctx.getOrCreateLedgerSheet();
  const rows = [
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'ETHUSD', 0.5, 2600, 1100, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 10, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 27), 'Liquidity fund', 'Valuation', '', 50, 2277.6, '', '', 'DOP', 'manual', '', '']].concat(extra || []);
  led.getRange(2, 1, rows.length, 12).setValues(rows);
  return { h, mock };
}
const cellsOf = sheet => [...sheet.cells.entries()].map(([k, v]) => ({ r: Number(k.split(',')[0]), c: Number(k.split(',')[1]), v: v }));

test('TODAY: the positions\' change of the day from the hidden changepct column; the return card moves after it', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  // v1.1.117 (deliberate): the mock's cards — B:C · D:E · I:J · K:L · M:N · O:P; the market value in K
  assert.match(String(sheet.getRange(4, 4).getValue()), /"TODAY"/);   // v1.1.168 (on purpose): TODAY only once the market has traded today
  assert.match(String(sheet.getRange(5, 4).getValue()), /^=IFERROR\(SUMPRODUCT\(K\d+:K\d+,IFERROR\(T\d+:T\d+\/\(1\+T\d+:T\d+\),0\)\),""\)$/);
  assert.equal(sheet.getRange(4, 13).getValue(), 'RETURN SINCE START');
  assert.match(String(sheet.getRange(6, 15).getValue()), /^fees US\$0\.00 · deposits RD\$0$/);   // v1.1.121: "deposits", whole numbers (on purpose)
});

test('positions: Day (from T) and 30 days of prices — none for crypto, which GOOGLEFINANCE does not price', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings'), cells = cellsOf(sheet);
  // v1.1.117: Day in L, 30 days in O, the ticker in B
  const head = cells.find(x => x.v === 'Day'), row = t => cells.find(x => x.c === 2 && x.v === t).r;
  assert.equal(head.c, 12);
  assert.equal(sheet.getRange(row('GOOGL'), 12).getValue(), '=IF(T' + row('GOOGL') + '="","",T' + row('GOOGL') + ')');
  assert.match(String(sheet.getRange(row('GOOGL'), 15).getValue()), /SPARKLINE\(GOOGLEFINANCE\("GOOGL","close",TODAY\(\)-30,TODAY\(\)\)/);
  assert.equal(sheet.getRange(row('ETHUSD'), 15).getValue(), '');
});

test('folded: avg cost and cost basis, dividends, and the notes — and a rebuild doesn\'t stack the groups', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  h.ctx.refreshHoldings(null, { redraw: true });   // v1.1.190
  const sheet = mock.ss.getSheetByName('Holdings');
  // v1.1.117: avg cost, cost basis and dividends side by side (F:H), one group
  assert.deepEqual([6, 7, 8].map(c => sheet.getColumnGroupDepth(c)), [1, 1, 1]);
  assert.deepEqual([5, 9, 16].map(c => sheet.getColumnGroupDepth(c)), [0, 0, 0]);
  assert.ok(sheet.colCollapsed.has(6));
  const notes = cellsOf(sheet).find(x => /^Positions start from each account/.test(String(x.v))).r;
  assert.equal(sheet.getRowGroupDepth(notes), 1);
  assert.ok(Object.keys(sheet.rowDepth).every(r => sheet.rowDepth[r] <= 1) && Object.keys(sheet.colDepth).every(c => sheet.colDepth[c] <= 1));
});

test('the band at the top: the first warning and how many more; Performance adds its funding gap; empty when nothing', () => {
  let { h, mock } = book();
  h.ctx.refreshHoldings();
  assert.equal(mock.ss.getSheetByName('Holdings').getRange(3, 2).getValue(), '', 'no warning: no band');
  ({ h, mock } = book([[h.date(2026, 9, 10), 'HAPI', 'Buy', 'VOO', 3, 500, 1500, 0, 'USD', 'email', '', 'gmail:x']]));   // more bought than deposited
  h.ctx.refreshHoldings();
  const band = String(mock.ss.getSheetByName('Holdings').getRange(3, 2).getValue());
  assert.match(band, /^⚠️ {2}HAPI: purchases since 2026-09-01/);
});

test('"Where it is": ranked bars of the accounts, largest first, with US$ and share', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings'), cells = cellsOf(sheet);
  const head = cells.find(x => x.v === 'Where it is');
  // v1.1.117: at the left under Other accounts — the account in B, the bar in D, US$ in I, the share in J
  const names = cells.filter(x => x.c === 2 && x.r > head.r && x.r <= head.r + 3).sort((a, b) => a.r - b.r).map(x => x.v);
  assert.ok(names.length >= 2, JSON.stringify(names));
  const values = names.map((_, i) => sheet.getRange(head.r + 1 + i, 9).getValue());
  assert.deepEqual(values.slice().sort((a, b) => b - a), values, 'largest first');
  assert.match(String(sheet.getRange(head.r + 1, 4).getValue()), /^=SPARKLINE\(I\d+,\{"charttype","bar"/);
  const share = names.map((_, i) => sheet.getRange(head.r + 1 + i, 10).getValue()).reduce((s, x) => s + x, 0);
  assert.ok(Math.abs(share - 1) < 1e-9);
});
