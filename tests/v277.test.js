'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.177 (seen in the Year tab): a month below zero was left out of the usual month, not subtracted. Invented data.
function book(rows) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const tx = mock.ss.getSheetByName('Transactions');
  rows.forEach(([y, m, category, amount], i) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(y, m, 9), bank: 'LAFISE', merchant: 'M' + i, amount,
    currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: 'Transaction', messageId: 'id' + i })));
  h.ctx.buildOrRefreshDashboard();
  const year = mock.ss.getSheetByName('Year'), dash = mock.ss.getSheetByName('Dashboard');
  const rowOf = name => Number([...year.cells.entries()].find(([k, v]) => k.endsWith(',2') && v === name)[0].split(',')[0]);
  const opts = (y, m, d) => ({ today: h.date(y, m, d, 7), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 100000, cards: [] });
  return {
    usual: (name, y, m, d) => evaluator(mock.ss, () => new Date(y, m - 1, d, 12), 'Year').cellValue(rowOf(name), 16),
    // the Dashboard's hidden M, which the bars compare with; and M3, the average of the months other than the running one
    bar: (name, y, m, d) => {
      const r = [...dash.cells.entries()].find(([k, v]) => k.endsWith(',13') && v === `=MAX(0,Year!$P$${rowOf(name)})`)[0].split(',')[0];
      return evaluator(mock.ss, () => new Date(y, m - 1, d, 12)).cellValue(Number(r), 13);
    },
    others: (y, m, d) => evaluator(mock.ss, () => new Date(y, m - 1, d, 12)).cellValue(3, 13),
    daily: (y, m, d) => h.plain(h.ctx.computeDailySummary(tx.getDataRange().getValues(), opts(y, m, d))),
    monthly: (y, m) => h.plain(h.ctx.computeMonthlySummary(tx.getDataRange().getValues(), Object.assign(opts(y, m, 28), { month: h.date(y, m, 1) }))),
  };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, (msg || '') + ' ' + a + ' / ' + b);
// October: a refund larger than the month's restaurants
const DATA = [[2026, 9, 'Restaurants & cafés', 3000], [2026, 10, 'Restaurants & cafés', -1500], [2026, 11, 'Restaurants & cafés', 4500],
  [2026, 9, 'Groceries', 5000], [2026, 10, 'Groceries', 7000], [2026, 11, 'Groceries', 6000],
  [2026, 12, 'Groceries', 1000], [2026, 12, 'Restaurants & cafés', 500]];

test('a refund lowers the usual month; the categories add up to their group; both emails say the same', () => {
  const b = book(DATA), at = [2026, 12, 14];
  near(b.usual('Restaurants & cafés', ...at), 2000);
  near(b.usual('Restaurants & cafés', ...at) + b.usual('Groceries', ...at), b.usual('FOOD', ...at), 'group');
  near(b.usual('TOTAL', ...at), 8000);
  near(b.others(...at), 8000);
  near(b.daily(...at).usualByCategory['Restaurants & cafés'], 2000, 'daily');
  near(b.monthly(2026, 12).categories.find(c => c.cat === 'Restaurants & cafés').usual, 2000, 'monthly');
});

test('in January, with the months of the year before, and with the month on show below zero', () => {
  const b = book(DATA.slice(0, 6).concat([[2026, 12, 'Groceries', 4000], [2026, 12, 'Restaurants & cafés', -900], [2027, 1, 'Groceries', 900], [2027, 1, 'Restaurants & cafés', -200]]));
  near(b.usual('Restaurants & cafés', 2027, 1, 14), (-1500 + 4500 - 900) / 3);
  near(b.usual('Restaurants & cafés', 2026, 12, 14), 2000, 'the month on show is left out, refund and all');
  near(b.daily(2027, 1, 14).usualByCategory['Restaurants & cafés'], 700, 'daily');
  near(b.others(2027, 1, 14), (5500 + 10500 + 3100) / 3);
});

test('more refunds than purchases: negative in the Year tab, no usual month for the bar', () => {
  const b = book([[2026, 10, 'Gym', -900], [2026, 10, 'Groceries', 5000], [2026, 12, 'Gym', 300]]);
  near(b.usual('Gym', 2026, 12, 14), -900);
  assert.equal(b.bar('Gym', 2026, 12, 14), 0);
});
