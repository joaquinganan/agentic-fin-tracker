'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.163 (seen checking a screenshot): a category's usual month averaged only the months it had spending in, so a trip once a
// year was "usual" every month and the categories' usual months added up to far more than the average month. Now over every
// other month with spending, as both emails do. Amounts invented.
const TRAVEL = 'Travel', FOOD = 'Restaurants & cafés';
function build() {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const tx = mock.ss.getSheetByName('Transactions');
  const add = (m, category, amount) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(2026, m, 5), bank: 'LAFISE', merchant: 'M', amount,
    currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: 'Transaction', messageId: 'id' + Math.random() }));
  [8, 9, 10, 11].forEach(m => add(m, FOOD, 6000));
  add(9, TRAVEL, 20000);
  add(12, FOOD, 3000); add(12, TRAVEL, 4000);
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const rowOf = re => [...dash.cells.entries()].filter(([k, v]) => /,2$/.test(k) && typeof v === 'string' && re.test(v)).map(([k]) => Number(k.split(',')[0]))[0];
  return { ev: evaluator(mock.ss, () => new Date(2026, 11, 14, 12)), food: rowOf(/Restaurants & cafés$/), travel: rowOf(/ Travel$/), total: rowOf(/^TOTAL spent$/) };
}

test('an occasional category: its spending over every other month with spending, not only its own', () => {
  const { ev, travel } = build();
  assert.equal(ev.cellValue(travel, 13), 5000, '20,000 over August–November (it said 20,000)');
});

test('a category of every month does not change, and the usual months add up to the TOTAL\'s', () => {
  const { ev, food, travel, total } = build();
  assert.equal(ev.cellValue(food, 13), 6000);
  assert.equal(ev.cellValue(total, 13), 11000);
  assert.equal(ev.cellValue(food, 13) + ev.cellValue(travel, 13), ev.cellValue(total, 13));
});
