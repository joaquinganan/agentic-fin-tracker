'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.181 (requested): a fixed category with about the same amount in the three months before the one on show has that
// amount as its usual month, not the average of the whole year. Invented data.
function book(rows) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const tx = mock.ss.getSheetByName('Transactions');
  rows.forEach(([y, m, category, amount], i) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(y, m, 9), bank: 'LAFISE', merchant: 'M' + i, amount,
    currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: category ? 'Transaction' : 'Transfer', messageId: 'id' + i })));
  h.ctx.buildOrRefreshDashboard();
  const year = mock.ss.getSheetByName('Year');
  const rowOf = name => Number([...year.cells.entries()].find(([k, v]) => k.endsWith(',2') && v === name)[0].split(',')[0]);
  return {
    year, rowOf,
    usual: (name, y, m) => evaluator(mock.ss, () => new Date(y, m - 1, 14, 12), 'Year').cellValue(rowOf(name), 16),
    daily: (y, m) => h.plain(h.ctx.computeDailySummary(tx.getDataRange().getValues(),
      { today: h.date(y, m, 14, 7), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 100000, cards: [] })),
  };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, (msg || '') + ' ' + a + ' / ' + b);
const months = (y, from, category, amounts) => amounts.map((a, i) => [y, from + i, category, a]).filter(r => r[3] !== null);
const AT = [2026, 12];

test('the same amount three months in a row is the usual month, as in the daily email', () => {
  const b = book(months(2026, 6, 'Gym', [1000, 1000, 1000, 1600, 1600, 1600]));
  near(b.usual('Gym', ...AT), 1600);
  near(b.daily(...AT).usualByCategory.Gym, 1600, 'daily');
});

test('within 2% of their average (a subscription in dollars) it is the average of the three; past it, of every other month', () => {
  near(book(months(2026, 8, 'Subscriptions', [400, 1000, 1015, 1000])).usual('Subscriptions', ...AT), 3015 / 3);
  near(book(months(2026, 8, 'Subscriptions', [400, 1000, 1000, 1040])).usual('Subscriptions', ...AT), 3440 / 4, 'only the highest is past it');
  near(book(months(2026, 8, 'Subscriptions', [400, 1000, 1000, 960])).usual('Subscriptions', ...AT), 3360 / 4, 'only the lowest is past it');
});

test('three months without it are not "the same amount": a yearly insurance keeps its average', () => {
  const b = book(months(2026, 8, 'Groceries', [5000, 5000, 5000, 5000]).concat([[2026, 8, 'Insurance', 12000]]));
  near(b.usual('Insurance', ...AT), 3000);
});

test('a variable category keeps the average of every other month', () => {
  near(book(months(2026, 8, 'Groceries', [1000, 5000, 5000, 5000])).usual('Groceries', ...AT), 4000);
});

test('January to March take the three months before across the year, in their order', () => {
  // two equal months of 2026 and one of 2027: February's three
  const b = book(months(2026, 10, 'Gym', [700, 1600, 1600]).concat([[2027, 1, 'Gym', 1600]]));
  near(b.usual('Gym', 2027, 2), 1600);
  near(b.usual('Gym', 2027, 1), 3900 / 3, 'January: October was another amount');
  // February's are January, December and November: October, the same as the others, doesn't make up for December
  near(book(months(2026, 10, 'Gym', [1600, 1600, 1000]).concat([[2027, 1, 'Gym', 1600]])).usual('Gym', 2027, 2), 4200 / 3);
  // in April the three are of the year itself, and what the year before had no longer counts
  const c = book(months(2026, 10, 'Gym', [9000, 9000, 9000]).concat(months(2027, 1, 'Gym', [1600, 1600, 1600])));
  near(c.usual('Gym', 2027, 4), 1600);
  near(c.usual('Gym', 2027, 1), 9000);
});

test('groups, subtotals and TOTAL add up the usual months of their categories', () => {
  const b = book([].concat(months(2026, 6, 'Gym', [1000, 1000, 1000, 1600, 1600, 1600]), months(2026, 6, 'Personal care', [300, 0, 300, 600, 0, 600]),
    months(2026, 6, 'Groceries', [4000, 5000, 6000, 4000, 5000, 6000]), months(2026, 6, 'Rent & housing', [8000, 8000, 8000, 9000, 9000, 9000]), [[2026, 11, '', 1200]]));
  const u = name => b.usual(name, ...AT);
  near(u('Gym'), 1600);
  near(u('Transfers (uncategorized)'), 200);
  near(u('HEALTH & CARE'), u('Gym') + u('Personal care'));
  near(u('HOUSING'), 9000);
  near(u('Subtotal fixed'), 10600);
  near(u('Subtotal variable'), 5000 + u('Personal care'));
  near(u('TOTAL'), u('Subtotal fixed') + u('Subtotal variable') + 200);
  near(u('% of net income'), u('TOTAL') / 100000);
});
