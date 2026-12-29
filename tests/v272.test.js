'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.172 (seen in a log): a Refresh Investments spent 39 s formatting the data sheets with no line saying so.
// v1.1.193: it formats only the investment ones now, so its lines name those.
test('Refresh Investments logs the time of the data sheets\' styles and column widths, before the sheet order', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.getConfig = () => ({ email: 'user@example.com' });
  h.ctx.refreshInvestmentsNow();
  const at = re => h.logs.findIndex(l => re.test(l));
  const styles = at(/^⏱ investment sheets › styles: \d+ s$/), widths = at(/^⏱ investment sheets › column widths: \d+ s$/);
  assert.ok(at(/^⏱ investments › deposit notices/) >= 0 && styles > at(/^⏱ investments › deposit notices/), h.logs.join('\n'));
  assert.ok(widths > styles && at(/^⏱ sheet order › /) > widths);
});

function dashboard() {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', '[]']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  return { h, mock };
}

test('building the Dashboard logs the time of each part, in order', () => {
  const { h } = dashboard();
  h.ctx.buildOrRefreshDashboard();
  assert.deepEqual(h.logs.filter(l => /^⏱ (Dashboard|data sheets) › .*: \d+ s$/.test(l) && !/groups \(|old borders/.test(l)).map(l => l.replace(/^⏱ |: \d+ s$/g, '')),
    ['Dashboard › reset and title band', 'Dashboard › Year tab', 'Dashboard › cards and panels', 'Dashboard › month table, chart and colors',
      'Dashboard › Cards tab', 'Dashboard › Categories tab', 'data sheets › styles', 'data sheets › column widths']);
});

// seen in the same log: "Cards › groups (56 calls): 9 s" on every build — Cards makes no groups, so it never recorded any
test('a sheet with no groups is searched for them once, not on every build; one left from before is removed', () => {
  const { h, mock } = dashboard();
  const calls = () => Number(h.logs.filter(l => l.startsWith('⏱ Cards › groups (')).pop().match(/\((\d+) calls\)/)[1]);
  h.ctx.buildOrRefreshDashboard();
  const cards = mock.ss.getSheetByName('Cards');
  cards.getRange(6, 1, 2, 1).shiftRowGroupDepth(1);
  h.ctx.buildOrRefreshDashboard();
  assert.ok(calls() > 20, 'no record yet: searched');
  assert.ok(Object.values(cards.rowDepth).every(d => d === 0), 'the old group is gone');
  h.ctx.buildOrRefreshDashboard();
  assert.equal(calls(), 0);
  assert.ok(Object.values(mock.ss.getSheetByName('Dashboard').rowDepth).every(d => d <= 1), 'the Dashboard\'s own are not stacked');
});
