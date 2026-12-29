'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.173 (reported, execution log): the 6:57 AM run took 299 s of the 360 allowed, with nothing new. The same work took a
// third of it the afternoon before: what costs is how many calls are made while Sheets is slow. Data invented.
function book(opts) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const tx = mock.ss.getSheetByName('Transactions');
  const add = (bank, type) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(2026, 11, 5), bank, merchant: 'M', amount: 100, currency: 'DOP',
    category: 'Groceries', description: 'M', subject: 's', timestamp: '', type: type || 'Transaction', messageId: 'id' + Math.random() }));
  add('LAFISE'); add('BDI'); add('LAFISE', 'Transfer');
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', '']]);
  h.ctx.refreshHoldings();
  const styled = () => h.logs.filter(l => l.startsWith('🎨 Styled: ')).pop().slice('🎨 Styled: '.length);
  return { h, mock, add, styled, run: o => h.ctx.recategorizeAllTransactions('user@example.com', o) };
}
const NONE = 'none, nothing changed';

test('a run with nothing new styles no sheet; one with a new purchase, only the sheets it reached', () => {
  const { run, styled, add, mock } = book();
  run();
  ['Transactions', 'Bank Transfers', 'Raw_LAFISE', 'Raw_BDI', 'Custom Rules', 'Configuration', 'Investment Ledger', 'Portfolio History']
    .forEach(n => assert.ok(styled().includes(n), n + ': the first time, all'));
  const rules = mock.ss.getSheetByName('Transactions').cfRules;
  run();
  assert.equal(styled(), NONE);
  assert.equal(mock.ss.getSheetByName('Transactions').cfRules, rules, 'not written again');
  add('LAFISE');
  run();
  assert.equal(styled(), 'Transactions, Raw_LAFISE');
});

test('a new category color, a new version, a sheet made again or with more rows: styled again', () => {
  const { h, run, styled, mock } = book();
  run(); run();
  mock.ss.getSheetByName('Custom Rules').appendRow(['user@example.com', 'Kids', 'TOYS', '']);
  run();
  assert.ok(styled().includes('Transactions') && styled().includes('Raw_BDI') && !styled().includes('Investment Ledger'), styled());
  run();
  assert.equal(styled(), NONE);
  const bdi = mock.ss.getSheetByName('Raw_BDI');
  bdi.insertRowsAfter(bdi.getMaxRows(), 5);
  run();
  assert.equal(styled(), 'Raw_BDI');
  bdi.id = 99999;
  run();
  assert.equal(styled(), 'Raw_BDI');
  const props = h.ctx.PropertiesService.getScriptProperties(), all = JSON.parse(props.getProperty('SHEET_STYLES'));
  props.setProperty('SHEET_STYLES', JSON.stringify(all).split(h.get('SCRIPT_VERSION') + '|').join('1.0.0|'));
  run();
  assert.ok(styled().split(', ').length >= 8, styled());
});

test('Recategorize from the menu styles every sheet, so a look changed by hand has a way back', () => {
  const { h, mock, run, styled } = book();
  run(); run();
  mock.ss.getSheetByName('Transactions').cfRules = [];
  mock.ui.responses = ['YES'];
  const alert = mock.ui.alert;
  mock.ui.alert = function (...a) { alert.apply(this, a); return this.Button ? this.Button.YES : 'YES'; };
  mock.ss.getSheetByName('Investment Ledger').cfRules = [];
  h.ctx.recategorizeAllTransactionsPrompt();
  assert.ok(mock.ss.getSheetByName('Transactions').cfRules.length > 0);
  // v1.1.193: the investment sheets, which Recategorize does not touch, get theirs back in the next update
  const investments = ['Investment Ledger', 'Investment Accounts', 'Portfolio History'].filter(n => mock.ss.getSheetByName(n)), all = styled().split(', ');
  assert.ok(investments.length && all.length >= 6 && !all.some(n => investments.includes(n)), styled());
  run();
  assert.deepEqual(investments.filter(n => !styled().split(', ').includes(n)), [], styled());
  assert.ok(mock.ss.getSheetByName('Investment Ledger').cfRules.length > 0);
  run();
  assert.ok(!investments.some(n => styled().split(', ').includes(n)), 'once');
});

test('the fitted widths come back when a run styles the ledger, also if the run before was cut off in between', () => {
  const { h, mock, run } = book();
  const ledger = mock.ss.getSheetByName('Investment Ledger');
  ledger.getRange(2, 11).setValue('a note long enough to need more than its base width, on purpose');
  run();
  const fitted = ledger.getColumnWidth(11);
  assert.ok(fitted > 280);
  ledger.appendRow([h.date(2026, 6, 2), 'HAPI', 'Deposit', '', '', '', 5, '', 'USD', 'manual', '', '']);
  h.ctx.styleInvestmentSheets();   // cut off here: the base widths are on, nothing recorded
  assert.equal(ledger.getColumnWidth(11), 280);
  h.get('STYLED_NOT_FITTED')['Investment Ledger'] = undefined;   // the next execution starts with nothing in memory
  run();
  assert.equal(ledger.getColumnWidth(11), fitted);
  ledger.setColumnWidth(11, 500);   // by hand: nothing styled, nothing touched
  run();
  assert.equal(ledger.getColumnWidth(11), 500);
});

test('Unrecognized: a longer Subject in the same number of rows is fitted', () => {
  const mock = makeServices(), h = load({ services: mock.services }), sheet = mock.ss.insertSheet('Unrecognized');
  sheet.appendRow(h.plain(h.get('UNRECOGNIZED_HEADERS')));
  sheet.appendRow([h.date(2026, 12, 1), 'BHD', 'Short', 'r', 't', '', 'New', h.date(2026, 12, 2), h.date(2026, 12, 2), 'id1']);
  assert.equal(h.ctx.styleUnrecognizedIfChanged(sheet), true);
  assert.equal(h.ctx.styleUnrecognizedIfChanged(sheet), false);
  sheet.getRange(2, 3).setValue('A subject quite a bit longer than the one before it was');
  assert.equal(h.ctx.styleUnrecognizedIfChanged(sheet), true);
  assert.ok(sheet.getColumnWidth(3) > 260);
});

test('the positions\' table: a few writes whatever the number of positions, and not written again when the last prices give the order', () => {
  const writes = n => {
    const mock = makeServices({ ui: true }), h = load({ services: mock.services });
    const rows = Array.from({ length: n }, (_, i) => [h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'T' + String.fromCharCode(65 + i), 1, 10 + i, 1000 - i, '', 'USD', 'manual', '', '']);
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, n, 12).setValues(rows);
    const original = h.ctx.writeHoldingPositions;
    let count = 0, times = 0;
    h.ctx.writeHoldingPositions = function (sheet, hh, prices, R) {
      if (sheet.paper) return original(sheet, hh, prices, R);   // v1.1.190: drawn on paper first, which writes nothing in the sheet
      times++;
      const getRange = sheet.getRange;
      sheet.getRange = function (...a) { count++; return getRange.apply(this, a); };
      try { return original(sheet, hh, prices, R); } finally { sheet.getRange = getRange; }
    };
    // Google's prices are the last ones known: the market value of each row once loaded
    h.get('Utilities').sleep = () => {
      const s = mock.ss.getSheetByName('Holdings'), HC = h.get('HC');
      s.getDataRange().getValues().forEach((r, i) => { const t = String(r[HC.ticker - 1]); if (/^T[A-Z]$/.test(t)) { s.getRange(i + 1, HC.value).setValue(10 + t.charCodeAt(1) - 65); s.getRange(i + 1, HC.sourceRaw).setValue('live'); } });
    };
    h.ctx.refreshHoldings();
    const first = mock.ss.getSheetByName('Holdings').getRange(10, 2).getValue();
    return { count, times, first };
  };
  const few = writes(2), many = writes(12);
  assert.equal(many.count, few.count);
  assert.equal(many.first, 'TL', 'the largest by its last price, though its cost is the smallest');
  assert.equal(many.times, 1, 'written once');
});

test('broker and fund emails marked by an earlier run are not marked again', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const add = (id, from) => mock.gmail.threads.push(fakeThread(id, [h.fakeMessage({ subject: 'News', from, body: 'nothing', date: h.date(2026, 12, 3, 10), id })]));
  add('a', 'no-reply@hapi.trade'); add('b', 'estadodecuenta@afppopular.com.do');
  const range = h.ctx.buildRangeBounds('2026-12-01', '2026-12-17');
  h.ctx.runInvestmentsStep(range);
  assert.deepEqual(mock.gmail.markedRead.slice().sort(), ['a', 'b']);
  add('c', 'no-reply@hapi.trade'); add('d', 'estadodecuenta@afppopular.com.do');
  h.ctx.runInvestmentsStep(range);
  assert.deepEqual(mock.gmail.markedRead.slice().sort(), ['a', 'b', 'c', 'd']);
});
