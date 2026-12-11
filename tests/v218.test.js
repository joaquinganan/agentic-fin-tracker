'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.118 (reported): "Exception: Sorry, you can't freeze columns which contain only part of a merged cell" — the Year
// tab froze A:B under a title merged B:P, and the Dashboard build stopped there. The mock now refuses such a freeze, as
// Sheets does, on every sheet.
test('the Dashboard builds, and builds again over a Year tab left by a run that stopped', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const year = mock.ss.insertSheet('Year');
  year.getRange(1, 2, 1, 15).merge();   // what the failed build left
  h.ctx.buildOrRefreshDashboard();
  const built = mock.ss.getSheetByName('Year');
  assert.equal(built.frozenRows, 4);
  assert.ok(!built.frozenColumns, 'no frozen columns under the merged title');
  assert.throws(() => built.setFrozenColumns(2), /can't freeze columns/, 'the mock refuses it, as Sheets does');
  h.ctx.buildOrRefreshDashboard();
  assert.ok(mock.ss.getSheetByName('Dashboard'));
});
