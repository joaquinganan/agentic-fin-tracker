'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.116 (requested: build the approved mock, "as Sheets allows"): the year grid on its own tab, the Dashboard with its
// own widths, two rows a card, the income line with every figure, SPENT against the same days of the month before.
function book(cards) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true, BDI: true })], ['cards', JSON.stringify(cards || [])]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  return { h, mock };
}
const find = (sheet, pred) => [...sheet.cells.entries()].filter(([, v]) => pred(String(v))).map(([k, v]) => ({ r: +k.split(',')[0], c: +k.split(',')[1], v }));

test('the Year tab: every category by month, its type, the subtotals; after Cards; the Dashboard keeps no grid', () => {
  const { h, mock } = book();
  h.ctx.buildOrRefreshDashboard();
  const year = mock.ss.getSheetByName('Year'), dash = mock.ss.getSheetByName('Dashboard');
  assert.ok(year);
  assert.deepEqual([year.getRange(4, 2).getValue(), year.getRange(4, 3).getValue(), year.getRange(4, 15).getValue(), year.getRange(4, 16).getValue(), year.getRange(4, 17).getValue()],
    ['Category', '=DATE($D$3,1,1)', 'Total', 'Usual month', 'Type']);   // v1.1.176: + Usual month
  assert.ok(find(year, v => v === 'Subtotal variable').length === 1 && find(year, v => v === '% of net income').length === 1);
  assert.deepEqual(find(dash, v => v === '=DATE($E$3,1,1)'), [], 'no year grid on the Dashboard');
  assert.equal(year.frozenRows, 4);
  const order = h.plain(h.get('CANONICAL_SHEET_ORDER'));
  assert.equal(order.indexOf('Year'), order.indexOf('Cards') + 1);
  h.ctx.buildOrRefreshDashboard();
  assert.equal(mock.ss.getSheets().filter(s => s.getName() === 'Year').length, 1, 'rebuilt, not doubled');
  assert.equal(year.cfRules.length, 2, 'rules not stacked');
});

test('"Your cards": the cycle\'s progress as a bar under the card', () => {
  // no payment day: nothing is ever due, so the card always shows its progress (whatever today is)
  const { h, mock } = book([{ bank: 'LAFISE', product: 'LAFISE_CLASICA', closeDay: 20 }]);
  const now = new Date(), day = n => h.date(now.getFullYear(), now.getMonth() + 1, n);
  // a purchase today at a gas station: the LAFISE program counts it toward its minimum (RD$5,000)
  mock.ss.getSheetByName('Transactions').appendRow(h.ctx.transactionToRow({ date: day(now.getDate()), bank: 'LAFISE', merchant: 'GAS EJEMPLO',
    amount: 2000, currency: 'DOP', category: 'Fuel & vehicle', description: 'GAS EJEMPLO', subject: 's', timestamp: '', type: 'Transaction', messageId: 'x1' }));
  h.ctx.buildOrRefreshDashboard();
  const range = mock.ss.getRangeByName('DASH_CARDSUM'), dash = range.getSheet(), r = range.getRow(), c = range.getColumn();
  const now2 = String(dash.getRange(r + 1, c).getValue()), bar = String(dash.getRange(r + 1, c + 2).getValue());
  assert.match(now2, /RD\$2,000 of RD\$5,000/);
  assert.match(bar, /^=SPARKLINE\(\{0\.400,0\.600\},\{"charttype","bar";"max",1;/);
});

test('the income line says every figure without opening it', () => {
  const { h, mock } = book();
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const t = find(dash, v => v.indexOf('="Income & deductions') === 0)[0].v;
  for (const part of ['gross', ' · ARS ', ' · AFP ', '"ISR"', ' · other +', ' / −', '→  net RD$']) assert.ok(t.includes(part), part);
});

test('SPENT so far (F3) counts what the TOTAL counts: a whole month gone equals the month\'s TOTAL', () => {
  const { h, mock } = book();
  const tx = mock.ss.getSheetByName('Transactions');
  const add = (d, amount, cat, type) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(2026, 10, d), bank: 'LAFISE', merchant: 'M',
    amount, currency: 'DOP', category: cat, description: 'M', subject: 's', timestamp: '', type, messageId: 'm' + Math.random() }));
  add(1, 1000, 'Groceries', 'Transaction');
  add(2, 2000, '', 'Transfer');                 // uncategorized transfer: counts
  add(3, -300, 'Groceries', 'Incoming');        // money back with a category: lowers it
  add(4, -5000, '', 'Incoming');                // money received, no category: never
  add(5, 700, 'Exclude', 'Transfer');           // never
  add(6, 400, 'Exclude', 'Card Payment');       // never
  add(31, 150, 'Restaurants & cafés', 'Transaction');
  h.ctx.buildOrRefreshDashboard();
  mock.ss.getRangeByName('DASH_MONTH').setValue('October');
  mock.ss.getRangeByName('DASH_YEAR').setValue(2026);
  const ev = evaluator(mock.ss, () => new Date(2026, 9, 31, 12));
  const dash = mock.ss.getSheetByName('Dashboard');
  const totalRow = Number(String(dash.getRange(8, 3).getValue()).match(/^=\$D\$(\d+)$/)[1]);
  assert.equal(ev.cellValue(3, 6), 1000 + 2000 - 300 + 150);
  assert.equal(ev.cellValue(3, 6), ev.cellValue(totalRow, 4), 'the same as the month\'s TOTAL');
  assert.equal(ev.cellValue(3, 7), 0, 'September: nothing — its 30 days, never October 1');
});
