'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.125 (requested, mock approved): the Dashboard for 2K / 4K (🖥️ Display size, v1.1.124). The categories (B:F) and
// the cards, banks and not-spending (H:K) keep their columns, the hidden helpers stay in M:R; the third panel goes in
// S:X, past them: the month chart and its table, open (it shares rows with the categories, so it can't be folded).
// Fixed vs. variable and income & deductions become cards; the income lines stay folded, under the three panels.
function book(size) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (size) h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true, BDI: true })], ['cards', '[]']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const tx = mock.ss.getSheetByName('Transactions');
  [[3, 1200, 'Groceries'], [10, 800, 'Restaurants & cafés']].forEach(([m, amount, cat]) => tx.appendRow(h.ctx.transactionToRow({
    date: h.date(2026, m, 5), bank: 'LAFISE', merchant: 'M', amount, currency: 'DOP', category: cat, description: 'M', subject: 's',
    timestamp: '', type: 'Transaction', messageId: 'm' + m })));
  h.ctx.buildOrRefreshDashboard();
  return { h, mock, sheet: mock.ss.getSheetByName('Dashboard') };
}
const find = (sheet, re) => [...sheet.cells.entries()].filter(([, v]) => re.test(String(v))).map(([k]) => k.split(',').map(Number));

test('FHD (the default) as before: the chart across B:K, its table folded under it', () => {
  const { sheet } = book();
  assert.equal(sheet.charts[0].cfg.position.col, 2);
  const [[r]] = find(sheet, /^Month table — spent/);
  assert.equal(sheet.getRowGroupDepth(r + 2), 1);
  assert.ok(find(sheet, /^FIXED VS\. VARIABLE$/).some(([row, c]) => row > 11 && c === 8), 'fixed vs. variable under Not spending');
});

test('wide: the month chart and its table in S:X from row 12, the table open; the chart reads it', () => {
  const { sheet } = book('WIDE');
  const chart = sheet.charts[0].cfg;
  assert.deepEqual([chart.position.row, chart.position.col], [13, 19]);
  const [[head]] = find(sheet, /Month by month/);
  assert.equal(head, 12);
  assert.deepEqual(find(sheet, /^Month table/).map(([, c]) => c), [19]);
  const jan = find(sheet, /^=TEXT\(DATE\(\$E\$3,1,1\),"mmm"\)$/)[0];
  assert.equal(jan[1], 19);
  assert.equal(sheet.getRowGroupDepth(jan[0]), 0, 'not folded');
  // v1.1.146 (on purpose): the month running says "In progress"
  assert.equal(sheet.getRange(jan[0], 20).getValue(), `=IF(AND($E$3=YEAR(TODAY()),1=MONTH(TODAY())),"In progress",IF(U${jan[0]}>0,"Logged",IF(DATE($E$3,1,1)>TODAY(),"Upcoming","No data")))`);
  assert.equal(chart.ranges[0].getRow(), jan[0] - 1);
  assert.equal(chart.ranges[0].getColumn(), 19);
  assert.ok(sheet.cfRules.some(rule => rule.ranges && rule.ranges.some(g => g.getColumn() === 19 && g.getRow() === jan[0])), 'the month on show highlighted');
});

test('wide: fixed vs. variable and income & deductions are cards; the income lines folded under all three panels', () => {
  const { sheet } = book('WIDE');
  assert.equal(sheet.getRange(7, 19).getValue(), 'FIXED VS. VARIABLE');
  assert.equal(sheet.getRange(7, 22).getValue(), 'INCOME & DEDUCTIONS');
  assert.deepEqual(find(sheet, /^FIXED VS\. VARIABLE$/), [[7, 19]], 'no fixed vs. variable rows in the middle');
  const [[inc]] = find(sheet, /^="Income & deductions/);
  const lowest = Math.max(...find(sheet, /Year at a glance|Purchases left out|Bar: grey up to/).map(([r]) => r));
  assert.ok(inc > lowest, 'under the three panels');
  assert.equal(sheet.getRowGroupDepth(inc + 1), 1);
});

test('wide: no merge crosses the hidden helpers M:R; the panel past Z is not needed (S:X), widths set', () => {
  const { sheet } = book('WIDE');
  sheet.merges.forEach(m => assert.ok(m.c2 < 13 || m.c1 > 18, 'merge ' + JSON.stringify(m)));
  assert.equal(sheet.widths[19], 145);   // v1.1.126: narrower, to fit 2560 (on purpose)
  assert.deepEqual(sheet.hidden.filter(c => c >= 13 && c <= 18).sort((a, b) => a - b), [13, 14, 15, 16, 17, 18]);
});

test('wide: the month table computes as in FHD (the month on show, its spent, logged)', () => {
  const { mock, sheet } = book('WIDE');
  mock.ss.getRangeByName('DASH_MONTH').setValue('March');
  mock.ss.getRangeByName('DASH_YEAR').setValue(2026);
  const ev = evaluator(mock.ss, () => new Date(2026, 11, 12, 12));
  const mar = find(sheet, /^=TEXT\(DATE\(\$E\$3,3,1\),"mmm"\)$/)[0][0];
  assert.equal(ev.cellValue(mar, 21), 1200);
  assert.equal(ev.cellValue(mar, 20), 'Logged');
});

test('choosing a size rebuilds the Dashboard too', () => {
  const { h, mock } = book();
  h.ctx.getConfig = () => ({ email: 'user@example.com', banksToTrack: { LAFISE: true } });
  h.ctx.setDisplaySizeWide();
  assert.equal(mock.ss.getSheetByName('Dashboard').charts[0].cfg.position.col, 19);
  h.ctx.setDisplaySizeFHD();
  assert.equal(mock.ss.getSheetByName('Dashboard').charts[0].cfg.position.col, 2);
});
