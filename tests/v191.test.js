'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.91: the daily summary of Nov 22 took 270 s (investments 64 s, brief 151 s, build 51 s; Coinbase 0 s). Every row
// of Transactions, Portfolio History and the Investment Ledger was turned into its day with two Apps Script calls
// (Session.getScriptTimeZone + Utilities.formatDate), on every pass: ~23,000 calls for a history of 80 days. Now the time
// zone is read once and each instant formatted once per execution. Data invented.

function setup() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const counts = { fmt: 0, tz: 0 };
  const fmt = h.ctx.Utilities.formatDate;
  h.ctx.Utilities.formatDate = function () { counts.fmt++; return fmt.apply(this, arguments); };
  const tz = h.ctx.Session.getScriptTimeZone;
  h.ctx.Session.getScriptTimeZone = function () { counts.tz++; return tz(); };
  return { h, mock, counts };
}

function fill(h, days, positions, transactions) {
  h.ctx.saveSetupConfig({ email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'manual',
    deductions: { ARS: 0, AFP: 0, ISR: 0, taxRate: 0 }, banksToTrack: { BHD: true },
    notify: { enabled: true, email: '', hour: 7, sections: { totals: true } }, timestamp: '2026-11-01T12:00:00Z' });
  const ss = h.ctx.SpreadsheetApp.getActiveSpreadsheet();
  const ledger = [];
  for (let i = 0; i < 200; i++) ledger.push([h.date(2026, 6, 1 + (i % 28)), 'HAPI', 'Buy', 'T' + (i % positions), 1, 100, 100, '', 'USD', 'manual', '', '']);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, ledger.length, 12).setValues(ledger);
  const H = h.get('HISTORY_HEADERS'), pad = Array(H.length - 7).fill('');
  const history = [H];
  for (let d = 0; d < days; d++) {
    const day = h.date(2026, 9, 1 + d);
    for (let p = 0; p < positions; p++) history.push([day, 'HAPI', p < 2 ? 'BTCUSD' : 'T' + p, 1, 100, 100, 0.01].concat(pad));
    history.push([day, h.get('HISTORY_TOTAL'), '', '', '', positions * 100, ''].concat(pad));
  }
  const hs = ss.insertSheet('Portfolio History');
  hs.insertRowsAfter(hs.getMaxRows(), history.length);
  hs.getRange(1, 1, history.length, H.length).setValues(history);
  const C = h.get('TX_COL'), width = 12;
  const tx = [Array(width).fill('h')];
  for (let i = 0; i < transactions; i++) {
    const r = Array(width).fill('');
    r[C.DATE] = h.date(2026, 1 + (i % 11), 1 + (i % 28));   // saved at noon of its day, as formatDate() writes it
    r[C.AMOUNT] = 100; r[C.CURRENCY] = 'DOP'; r[C.CATEGORY] = 'Groceries'; r[C.TYPE] = 'Transaction';
    tx.push(r);
  }
  const ts = ss.getSheetByName(h.get('TRANSACTIONS_SHEET')) || ss.insertSheet(h.get('TRANSACTIONS_SHEET'));
  ts.insertRowsAfter(ts.getMaxRows(), tx.length);
  ts.getRange(1, 1, tx.length, width).setValues(tx);
}

test('the daily summary reads the time zone once and formats each instant once, however many rows', () => {
  const { h, mock, counts } = setup();
  fill(h, 80, 25, 2500);   // 2,080 history rows, 2,500 transactions on 308 days
  counts.fmt = counts.tz = 0;
  h.ctx.sendDailySummary();
  assert.equal(mock.gmail.sent.length, 1, 'still sent');
  assert.equal(counts.tz, 1, 'one call for the time zone (it was one per row: ~11,600)');
  assert.ok(counts.fmt < 400, 'about one call per distinct instant, not per row (it was ~11,600): ' + counts.fmt);
});

test('the same days as before: Dates, other instants of a day, text dates, an invalid Date', () => {
  const { h, counts } = setup();
  const n = v => h.ctx.normalizeDateForCompare(v);
  assert.equal(n(h.date(2026, 8, 28)), '2026-08-28');
  assert.equal(n(h.date(2026, 8, 28)), '2026-08-28', 'from the cache');
  assert.equal(n(h.date(2026, 8, 28, 23, 59)), '2026-08-28', 'another instant of the day');
  assert.equal(n(h.date(2026, 8, 29, 0, 1)), '2026-08-29');
  assert.equal(n('2026-08-28'), '2026-08-28');
  assert.equal(n('28/8/2026'), '2026-08-28');
  assert.equal(counts.tz, 1);
  assert.equal(counts.fmt, 3, 'three distinct instants');
  const bad = vm => h.ctx.normalizeDateForCompare(vm);
  const invalid = require('node:vm').runInContext('new Date(NaN)', h.ctx);
  assert.doesNotThrow(() => bad(invalid), 'an invalid Date is formatted as before (not cached)');
});
