'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.109: a more compact Dashboard — income & deductions under the categories and the year at a glance as folded
// groups, "Your cards" on the right, and a Cards sheet with the card table, "Which card for what" and the promotions.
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
const CARDS = [{ bank: 'LAFISE', product: 'LAFISE_CLASICA', closeDay: 20, dueDay: 12 }, { bank: 'BDI', product: 'BDI_VISA_CLASICA', closeDay: 9, dueDay: 25 }];

test('income & deductions and the year at a glance are folded groups; rebuilding doesn\'t stack them', () => {
  const { h, mock } = book(CARDS);
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const rowOf = text => Number([...dash.cells.entries()].find(([k, v]) => v === text)[0].split(',')[0]);
  const gross = rowOf('="Monthly salary, gross (" & CFG_INCOME_CURRENCY & ")"'), grid = rowOf('=DATE($E$3,1,1)');   // the year grid's header
  assert.equal(dash.getRowGroupDepth(gross), 1);
  assert.equal(dash.getRowGroupDepth(gross - 1), 0, 'its title stays outside, with the net in it');
  assert.equal(dash.getRowGroupDepth(grid), 1);
  assert.ok(dash.collapsed.has(gross) && dash.collapsed.has(grid), 'folded');
  assert.equal(dash.rowGroupControl, 'BEFORE', 'the + sits on the title row');
  h.ctx.buildOrRefreshDashboard();
  assert.ok(Object.keys(dash.rowDepth).every(r => dash.rowDepth[r] <= 1), 'never deeper after a rebuild');
  // v1.1.113: + the month table (its header and 12 months), folded under the chart
  assert.equal(Object.keys(dash.rowDepth).filter(r => dash.rowDepth[r] === 1).length, 8 + 13 + (rowOf('Subtotal variable') - grid + 1));
});

test('the Cards sheet: the card table (DASH_CARDS), the promotions (DASH_PROMOS) and "Which card for what"; none left on the Dashboard', () => {
  const { h, mock } = book(CARDS);
  h.ctx.buildOrRefreshDashboard();
  const cards = mock.ss.getSheetByName('Cards'), dash = [...mock.ss.getSheetByName('Dashboard').cells.values()].map(String);
  assert.equal(mock.ss.getRangeByName('DASH_CARDS').getSheet().getName(), 'Cards');
  assert.equal(mock.ss.getRangeByName('DASH_PROMOS').getSheet().getName(), 'Cards');
  assert.ok([...cards.cells.values()].some(v => /Which card for what/.test(String(v))));
  assert.ok(!dash.some(v => /Which card for what|Promotions of your cards|💳  Credit cards/.test(v)));
  assert.ok(h.plain(h.get('CANONICAL_SHEET_ORDER')).indexOf('Cards') === 1, 'right after the Dashboard');
});

test('"Your cards": a row per card, its days, and what it needs now — a payment due, the cycle, or today\'s promotion', () => {
  const { ctx, plain } = load();
  const cards = [{ bank: 'BDI', name: 'Visa Clásica', rate: 0, product: 'BDI_VISA_CLASICA', closeDay: 9, dueDay: 25 },
    { bank: 'LAFISE', name: 'Clásica Mastercard', rate: 0.1, product: 'LAFISE_CLASICA', closeDay: 20, dueDay: 12 },
    { bank: 'BHD', name: 'Mi País', rate: 0.05, product: 'BHD_MIPAIS' }];
  const rows = [{ day: '2026-12-22', bank: 'LAFISE', merchant: 'GAS EJEMPLO', category: 'Fuel & vehicle', amount: 3200, type: 'Transaction' }];
  const dues = { BDI: { cut: '2026-12-09', due: '2026-12-25', closing: 1980.4, minimum: 99.02 } };
  const out = plain(ctx.dashboardCardSummary(cards, rows, dues, [], [], '2026-12-23'));
  // v1.1.111: one line each — the days lead what it needs now (a two-line card made the category rows beside it tall)
  assert.deepEqual(out.map(r => r[0]), ['BDI Visa Clásica', 'LAFISE Clásica Mastercard', 'BHD Mi País']);
  assert.match(out[0][1], /^closes 9 · due 25 {2}· {2}⚠ Payment due in 2 days \(Dec 25\): RD\$1,980/);
  assert.match(out[1][1], /^closes 20 · due 12 {2}· {2}Gas stations: RD\$3,200 of RD\$5,000 this cycle/);
  assert.equal(out[2][1], '—');
  assert.deepEqual(plain(ctx.dashboardCardSummary([], [], {}, [], [], '2026-12-23')), [['No card set up', 'Add your cards in 📊 Tracker › Setup Wizard.']]);
});

test('"Your cards" is written by the build and by the daily run, under its named range', () => {
  const { h, mock } = book(CARDS);
  h.ctx.buildOrRefreshDashboard();
  const range = mock.ss.getRangeByName('DASH_CARDSUM'), sheet = range.getSheet(), r = range.getRow(), c = range.getColumn();
  assert.equal(sheet.getName(), 'Dashboard');
  assert.equal(sheet.getRange(r, c).getValue(), 'LAFISE Clásica Mastercard');   // v1.1.111: one line
  assert.equal(sheet.getRange(r + 1, c).getValue(), 'BDI Visa Clásica');
  assert.match(String(sheet.getRange(r, c + 2).getValue()), /^closes 20 · due 12/);
  assert.equal(sheet.getRange(r + 2, c).getValue(), '');
  assert.equal(h.ctx.refreshDashboardCards(), 2);
});
