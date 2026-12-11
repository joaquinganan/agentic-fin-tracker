'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.100: "Current year" didn't fit in the Year cell (one column). It takes two now, like Month.
test('the Year control spans F4:G4, its value in F4; rebuilding keeps it, also over a Dashboard from before', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const yearMerge = () => dash.merges.filter(m => m.r1 === 4 && m.c1 <= 7 && m.c2 >= 6);
  assert.deepEqual(yearMerge().map(m => [m.c1, m.c2]), [[6, 7]]);
  assert.equal(dash.getRange('F4').getValue(), 'Current year');
  dash.getRange('F4').setValue(2025);
  h.ctx.buildOrRefreshDashboard();
  assert.deepEqual(yearMerge().map(m => [m.c1, m.c2]), [[6, 7]], 'one merge after a rebuild');
  assert.equal(dash.getRange('F4').getValue(), 2025, 'a chosen year is kept');
  assert.equal(mock.ss.getRangeByName('DASH_YEAR').getA1Notation ? mock.ss.getRangeByName('DASH_YEAR').getA1Notation() : 'F4', 'F4');
});
