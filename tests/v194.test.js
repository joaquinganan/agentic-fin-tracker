'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.94: the note of a row read from HAPI's "Your deposit arrived" (v1.1.93) was a sentence long and spilled over the
// next columns of the Investment Ledger. It is now short. The note is also the marker settleDepositNotices uses to find
// those rows, so the v1.1.93 text must still be recognized, and the rows already saved with it are rewritten.
const OLD = 'Deposit arrived (HAPI email) — a Deposit unless a bank transfer near its date already counts it';
const HEAD = ['Date', 'Account', 'Type', 'Ticker', 'Quantity', 'Price', 'Amount', 'Fee', 'Currency', 'Source', 'Notes', 'Id'];

test('the note is short', () => {
  const h = load();
  assert.equal(h.get('HAPI_ARRIVED_NOTE'), 'Deposit arrived (HAPI email)');
});

test('a row saved by v1.1.93 (long note) is still settled', () => {
  const h = load();
  const L = rows => [HEAD].concat(rows.map(r => { const x = r.slice(); x[0] = h.date(...x[0]); return x; }));
  const start = [[2025, 12, 31], 'HAPI', 'Valuation', '', '', '', 4000, '', 'USD', 'manual', '', ''];
  const row = [[2026, 11, 27], 'HAPI', 'Notice', '', '', '', 275, '', 'USD', 'email', OLD, 'gmail:a'];
  assert.deepEqual(h.plain(h.ctx.settleDepositNotices(L([start, row]))), { toDeposit: ['gmail:a'], toNotice: [] });
  // a typed note that merely starts the same way is not the marker
  const typed = row.slice(); typed[10] = 'Deposit arrived (HAPI email) via Airtm';
  assert.deepEqual(h.plain(h.ctx.settleDepositNotices(L([start, typed]))), { toDeposit: [], toNotice: [] });
});

test('the refresh rewrites the long note with the short one and keeps the Deposit', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const ledger = h.ctx.getOrCreateLedgerSheet();
  ledger.getRange(2, 1, 3, 12).setValues([
    [h.date(2025, 12, 31), 'HAPI', 'Valuation', '', '', '', 4000, '', 'USD', 'manual', '', ''],
    [h.date(2026, 11, 27), 'HAPI', 'Deposit', 'CASH', '', '', 275, '', 'USD', 'email', OLD, 'gmail:a'],
    [h.date(2026, 11, 27), 'HAPI', 'Buy', 'GOOGL', 1, 250, 250, 0, 'USD', 'email', 'Limit order', 'gmail:b']]);
  h.ctx.applyDepositNoticeTypes(ledger);
  const rows = h.plain(mock.ss.getSheetByName('Investment Ledger')._rows(12));
  const dep = rows.find(r => r[11] === 'gmail:a');
  assert.deepEqual([dep[2], dep[10]], ['Deposit', 'Deposit arrived (HAPI email)']);
  assert.equal(rows.find(r => r[11] === 'gmail:b')[10], 'Limit order', 'other notes untouched');
  // and it is still recognized afterwards
  assert.deepEqual(h.plain(h.ctx.settleDepositNotices(ledger.getDataRange().getValues())), { toDeposit: [], toNotice: [] });
});
