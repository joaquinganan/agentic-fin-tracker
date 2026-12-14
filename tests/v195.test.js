'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.95: the Dashboard's Year cell (F4) held the number written at its first build. On January 1, "Current month"
// became January of the PREVIOUS year (D3 = DATE(F4, MONTH(TODAY()), 1)) until someone typed the new year. The cell now
// offers "Current year", which follows the calendar; every formula reads the year from the hidden helper E3.

function build() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
   ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const sheet = mock.ss.getSheetByName('Transactions');
  const add = (y, m, d, amount) => sheet.appendRow(h.ctx.transactionToRow({ date: h.date(y, m, d), bank: 'LAFISE', merchant: 'M',
    amount, currency: 'DOP', category: 'Restaurants & cafés', description: 'M', subject: 's', timestamp: '', type: 'Transaction',
    messageId: 'id' + Math.random() }));
  add(2026, 1, 10, 1000);   // January 2026
  add(2027, 1, 2, 700);     // January 2027
  h.ctx.buildOrRefreshDashboard();
  return { h, mock, dash: mock.ss.getSheetByName('Dashboard'), named: n => mock.ss.getRangeByName(n) };
}

const serialYear = s => new Date(Date.UTC(1899, 11, 30) + s * 86400000).getUTCFullYear();
const serialMonth = s => new Date(Date.UTC(1899, 11, 30) + s * 86400000).getUTCMonth() + 1;

test('the Year cell value: a year from 2000 to 2100 (number or text), anything else is "Current year"', () => {
  const h = load();
  const f = v => h.ctx.dashboardYearInput(v);
  assert.equal(f(2027), 2027);
  assert.equal(f('2025'), 2025, 'a year chosen from the dropdown may arrive as text');
  for (const v of ['Current year', '', null, undefined, 1999, 2101, 2026.5, 'abc']) assert.equal(f(v), 'Current year', String(v));
});

test('the dropdown: "Current year", the last five years and the next, and an older chosen year', () => {
  const h = load();
  assert.deepEqual(h.plain(h.ctx.dashboardYearOptions('Current year', 2027)),
    ['Current year', '2022', '2023', '2024', '2025', '2026', '2027', '2028']);
  assert.deepEqual(h.plain(h.ctx.dashboardYearOptions(2015, 2027)).slice(0, 3), ['Current year', '2015', '2022'],
    'a year outside the range stays selectable');
});

test('a new Dashboard starts on "Current year"; every formula reads the year from E3', () => {
  const { dash, named } = build();
  assert.equal(named('DASH_YEAR').getValue(), 'Current year');   // v1.1.116: the Year cell is I2 (was F4)
  assert.deepEqual([named('DASH_YEAR_NUM').getRow(), named('DASH_YEAR_NUM').getColumn()], [3, 5], 'E3');
  assert.equal(dash.getRange('D3').getValue(), '=DATE($E$3,$C$3,1)');
  const others = [...dash.cells.entries()].filter(([k, v]) => typeof v === 'string' && v.startsWith('=') && v.includes('$E$4') && k !== '3,5');   // v1.1.130: the Year cell is E4 (FHD)
  assert.deepEqual(others, [], 'only E3 reads the Year cell');
});

test('on "Current year", January 2027 shows January 2027 — not January 2026', () => {
  const { mock } = build();
  const ev = evaluator(mock.ss, () => new Date(2027, 0, 2, 12));
  assert.equal(ev.cellValue(3, 5), 2027, 'E3');
  const start = ev.cellValue(3, 4);   // D3, the period start
  assert.deepEqual([serialYear(start), serialMonth(start)], [2027, 1]);
});

test('a chosen year is used as it is, as a number or as text', () => {
  for (const chosen of [2026, '2026']) {
    const { mock, dash } = build();
    mock.ss.getRangeByName('DASH_YEAR').setValue(chosen);
    const ev = evaluator(mock.ss, () => new Date(2027, 0, 2, 12));
    assert.equal(ev.cellValue(3, 5), 2026, typeof chosen);
    assert.equal(serialYear(ev.cellValue(3, 4)), 2026);
  }
});

test('the grid follows the year: January of the year shown, from Transactions', () => {
  const { h, mock, dash } = build();
  // v1.1.116: the grid is on the Year tab
  const year = mock.ss.getSheetByName('Year');
  const findGrid = name => { let last = null; for (let r = 1; r <= 400; r++) if (year.getRange(r, 2).getValue() === name) last = r; return last; };
  const row = findGrid('Restaurants & cafés');
  assert.equal(evaluator(mock.ss, () => new Date(2027, 0, 2, 12), 'Year').cellValue(row, 3), 700, 'January 2027');
  mock.ss.getRangeByName('DASH_YEAR').setValue(2026);
  assert.equal(evaluator(mock.ss, () => new Date(2027, 0, 2, 12), 'Year').cellValue(row, 3), 1000, 'January 2026, chosen');
  h.ctx.buildOrRefreshDashboard();
  assert.equal(mock.ss.getRangeByName('DASH_YEAR').getValue(), 2026, 'a chosen year is kept by the next build');
});

test('a Dashboard built before v1.1.95 (a number, no DASH_YEAR_NUM) moves to "Current year" once; a year chosen later is kept', () => {
  const { h, mock, dash } = build();
  mock.ss.removeNamedRange('DASH_YEAR_NUM');   // as v1.1.94 left it
  mock.ss.getRangeByName('DASH_YEAR').setValue(2026);
  h.ctx.buildOrRefreshDashboard();
  assert.equal(mock.ss.getRangeByName('DASH_YEAR').getValue(), 'Current year');
  mock.ss.getRangeByName('DASH_YEAR').setValue(2025);
  h.ctx.buildOrRefreshDashboard();
  assert.equal(mock.ss.getRangeByName('DASH_YEAR').getValue(), 2025);
  mock.ss.getRangeByName('DASH_YEAR').setValue('Current year');
  h.ctx.buildOrRefreshDashboard();
  assert.equal(mock.ss.getRangeByName('DASH_YEAR').getValue(), 'Current year');
  // something that isn't a year (pasted over the dropdown) goes back to "Current year", never to a broken DATE()
  mock.ss.getRangeByName('DASH_YEAR').setValue('26');
  h.ctx.buildOrRefreshDashboard();
  assert.equal(mock.ss.getRangeByName('DASH_YEAR').getValue(), 'Current year');
});
