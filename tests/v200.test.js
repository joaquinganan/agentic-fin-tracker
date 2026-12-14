'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.100: "Current year" didn't fit in the Year cell (one column). It takes two now, like Month.
// v1.1.116 (deliberate): the controls moved into the band — the Year cell is K2, one column 110 px wide (F4:G4 was 172)
// v1.1.130 (deliberate): FHD stacks the month and the year in the middle — the Year cell is E4, merged over E:F (122 px)
test('the Year control is E4, wide enough; rebuilding keeps it, also over a Dashboard from before', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  assert.ok(dash.getColumnWidth(5) + dash.getColumnWidth(6) >= 110, '"Current year" fits');
  assert.equal(dash.getRange('E4').getValue(), 'Current year');
  dash.getRange('E4').setValue(2025);
  h.ctx.buildOrRefreshDashboard();
  assert.equal(dash.getRange('E4').getValue(), 2025, 'a chosen year is kept');
  const y = mock.ss.getRangeByName('DASH_YEAR');
  assert.deepEqual([y.getRow(), y.getColumn()], [4, 5]);
});
