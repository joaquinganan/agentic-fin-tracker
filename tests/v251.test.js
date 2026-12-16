'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.151 (reported): a statement read by the 6 AM run, then that morning's summary from a version without "Cashback
// credited", then the update: the new version took that summary as having said it, and the cashback was never announced.
// Data invented.
const ago = hours => new Date(Date.now() - hours * 3600000).toISOString();
function setup(record, savedHoursAgo) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  h.ctx.saveSetupConfig({ email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'manual',
    deductions: { ARS: 0, AFP: 0, ISR: 0, taxRate: 0 }, banksToTrack: { LAFISE: true },
    notify: { enabled: true, email: '', hour: 7, sections: { totals: true, cashback: true } }, timestamp: '2026-11-01T12:00:00Z' });
  if (record) mock.props.FT_SUMMARY_RUN = JSON.stringify(record);
  h.ctx.initializeTransactionsSheet();
  const d = new Date(Date.now() - 5 * 86400000);
  mock.ss.getSheetByName('Transactions').getRange(2, 1, 1, 15).setValues([[h.date(d.getFullYear(), d.getMonth() + 1, d.getDate()), 'LAFISE',
    'LAFISE cashback (statement)', 250, 'DOP', '', '', '', ago(savedHoursAgo), 'YES', 'YES', 'Cashback', 'm1', 'LAFISE:STMT:x', '']]);
  const send = () => { h.ctx.sendDailySummary(); return mock.gmail.sent[mock.gmail.sent.length - 1].body; };
  return { mock, send };
}
const SAID = /Cashback credited:\n {2}• LAFISE — RD\$250/;

test('the last summary came from a version that could not say it: the cashback of the last week is said, once', () => {
  const { mock, send } = setup({ started: ago(3), sent: ago(3) }, 5);   // read 5 h ago, the old version's summary 3 h ago
  assert.match(send(), SAID);
  assert.equal(JSON.parse(mock.props.FT_SUMMARY_RUN).cashback, true);
  assert.doesNotMatch(send(), /Cashback credited/);
});

test('a summary that could say it did: not said again; and older than a week is not news', () => {
  assert.doesNotMatch(setup({ started: ago(3), sent: ago(3), cashback: true }, 5).send(), /Cashback credited/);
  assert.doesNotMatch(setup({ started: ago(3), sent: ago(3) }, 24 * 8).send(), /Cashback credited/);
});
