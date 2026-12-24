'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.147 (reported, screenshot of the Dashboard): a usual month was the average of every month of the year with
// spending — the month on show too, half of it while it runs — so it was low and "Restaurants ▲80%" where the email
// said about +40%. Now the average of the OTHER months with spending. And the chart's axis said "RD$0K" at zero.
// Amounts invented.

function build() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
   ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const sheet = mock.ss.getSheetByName('Transactions');
  const add = (m, d, amount) => sheet.appendRow(h.ctx.transactionToRow({ date: h.date(2026, m, d), bank: 'LAFISE', merchant: 'M',
    amount, currency: 'DOP', category: 'Restaurants & cafés', description: 'M', subject: 's', timestamp: '', type: 'Transaction', messageId: 'id' + Math.random() }));
  add(9, 10, 6000); add(10, 10, 6000); add(11, 10, 6000); add(12, 5, 4000);   // December so far: RD$4,000
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const row = [...dash.cells.entries()].find(([, v]) => typeof v === 'string' && /Restaurants & cafés$/.test(v))[0].split(',').map(Number)[0];
  return { h, mock, dash, row };
}

test('a usual month leaves the month on show out', () => {
  const { mock, row } = build();
  const ev = evaluator(mock.ss, () => new Date(2026, 11, 14, 12));   // December 14
  assert.equal(ev.cellValue(row, 13), 6000, 'September–November (it said (3 × 6,000 + 4,000) / 4 = 5,500)');
  assert.equal(ev.cellValue(row, 6), '', 'vs. usual: 4,000 of 6,000, nothing while the month runs (v1.1.169, on purpose)');
});

// v1.1.191, on purpose: the month running was one of them (5,333 here): on its first days it lowered every usual month
test('a past month on show: its usual month is the others that have ended, not the one running', () => {
  const { mock, row } = build();
  mock.ss.getRangeByName('DASH_MONTH').setValue('November');
  const ev = evaluator(mock.ss, () => new Date(2026, 11, 14, 12));
  assert.equal(ev.cellValue(3, 3), 11, 'November on show');
  assert.equal(ev.cellValue(row, 13), 6000, 'September and October');
});

test('the chart\'s zero reads "RD$0"', () => {
  const { dash } = build();
  const series = dash.styles.find(x => x.m === 'setNumberFormat' && x.rect.c1 === 15 && x.rect.c2 === 16 && x.rect.r2 - x.rect.r1 === 11);
  assert.equal(series.v.split(';')[2], '"RD$0"');
});
