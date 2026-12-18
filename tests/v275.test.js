'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.175 (found comparing the Dashboard with the emails on the same invented data): a month with transfers without a
// category had two totals, and the pace was another number in the Dashboard when a fixed cost went over its usual.
const RATES = { USD: 60, EUR: 64, COP: 0.015 };
function book(rows) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const tx = mock.ss.getSheetByName('Transactions');
  rows.forEach(([y, m, d, category, amount, type], i) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(y, m, d), bank: 'LAFISE', merchant: 'M' + i, amount,
    currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: type || (category ? 'Transaction' : 'Transfer'), messageId: 'id' + i })));
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard'), values = tx.getDataRange().getValues();
  const total = Number([...dash.cells.entries()].find(([, v]) => v === 'TOTAL spent')[0].split(',')[0]);
  const opts = (y, m, d) => ({ today: h.date(y, m, d, 7), rates: RATES, netIncomeDop: 100000, cards: [] });
  return { h, mock, dash, values,
    // the email about a day, and the Dashboard that same day
    daily: (y, m, d) => h.ctx.computeDailySummary(values, opts(y, m, d + 1)),
    monthly: (y, m) => h.ctx.computeMonthlySummary(values, Object.assign(opts(y, m, 28), { month: h.date(y, m, 1) })),
    board: (y, m, d) => { const ev = evaluator(mock.ss, () => new Date(y, m - 1, d, 12)); return { spent: ev.cellValue(total, 4), pace: ev.cellValue(3, 12) }; } };
}
// each fixed cost different every month, groceries, and a transfer without a category
const DATA = [[2026, 8, 3, 'Gym', 1000], [2026, 8, 4, 'Rent & housing', 9000], [2026, 8, 9, 'Groceries', 7000],
  ...[9, 10, 11].flatMap((m, i) => [[2026, m, 3, 'Gym', 2000 + i], [2026, m, 4, 'Rent & housing', 20000], [2026, m, 9, 'Groceries', 5000 + i], [2026, m, 12, '', 700]]),
  [2026, 12, 3, 'Gym', 5000], [2026, 12, 9, 'Groceries', 3000], [2026, 12, 10, '', 4000], [2026, 12, 10, 'Exclude', 9999, 'Transfer'],
  [2027, 1, 2, 'Gym', 100], [2027, 1, 6, 'Groceries', 1000], [2027, 1, 7, '', 250], [2027, 2, 6, 'Groceries', 800]];

test('a month\'s spending is one number: the Dashboard, the daily email and the monthly one', () => {
  const b = book(DATA);
  assert.equal(b.board(2026, 12, 14).spent, 12000, 'with the transfer without a category');
  assert.equal(b.daily(2026, 12, 14).mtd, 12000);
  assert.equal(b.monthly(2026, 12).spent, 12000);
});

test('the pace too, in the middle of a month and across the year', () => {
  const b = book(DATA);
  for (const [y, m, d] of [[2026, 12, 14], [2027, 1, 10], [2027, 2, 12]]) {
    const pace = b.board(y, m, d).pace;
    assert.ok(Math.abs(pace - b.daily(y, m, d).projected) < 0.01, [y, m, pace, b.daily(y, m, d).projected].join(' '));
  }
  // December 14: the gym (over its usual) and the transfer once, the rent still to pay whole, groceries × 31/14
  assert.ok(Math.abs(b.board(2026, 12, 14).pace - (5000 + 4000 + 20000 + 3000 / 14 * 31)) < 0.01);
});

test('a transfer without a category is listed and counted, once: not in the typical day, nor as variable', () => {
  const b = book(DATA), s = b.h.plain(b.daily(2026, 12, 10)), m = b.h.plain(b.monthly(2026, 12));
  assert.equal(s.spent, 4000);
  assert.equal(s.spentDayToDay, 0);
  assert.deepEqual(s.items.map(x => x.category), ['Transfers without a category']);
  assert.equal(s.openTransfersTotal, 4000);
  assert.equal(s.mtdBills, 5000, '"bills and fixed costs" are the fixed categories');
  assert.ok(s.recommendations.some(r => /1 transfer this month has no category \(RD\$4,000, counted in the total\)/.test(r.text)));
  assert.equal(m.byCategory['Transfers without a category'], 4000);
  assert.deepEqual([m.fixed, m.variable, m.byDayToDay[10]], [5000, 3000, 0]);
  const mail = b.h.ctx.buildMonthlySummaryEmail(b.monthly(2026, 12), { sheetName: 'x', links: {} });
  assert.match(JSON.stringify(mail), /Transfers without a category/);
  assert.match(JSON.stringify(mail), /RD\$5,000 \(63%\)/, 'fixed against fixed + variable, as the Dashboard');
});

test('a transfer without a category is no purchase for the card tips or the cashback', () => {
  const b = book([[2026, 12, 10, '', 5000]]);
  const card = [{ bank: 'QIK', product: 'QIK_MASTERCARD', name: 'Q', rate: 0.01 }];
  const s = b.h.ctx.computeDailySummary(b.values, { today: b.h.date(2026, 12, 11, 7), rates: RATES, netIncomeDop: 1000, cards: card });
  assert.equal(s.tips.length, 0);
  assert.equal(b.h.ctx.computeMonthlySummary(b.values, { today: b.h.date(2027, 1, 1, 7), rates: RATES, netIncomeDop: 1000, cards: card }).missed.total, 0);
});

test('with one month of history, the fixed costs still to pay are that month\'s, not a third of them', () => {
  const b = book([[2026, 11, 3, 'Rent & housing', 9000], [2026, 12, 9, 'Groceries', 1400]]);
  assert.ok(Math.abs(b.board(2026, 12, 14).pace - (9000 + 1400 / 14 * 31)) < 0.01);
  assert.ok(Math.abs(b.board(2026, 12, 14).pace - b.daily(2026, 12, 14).projected) < 0.01);
});
