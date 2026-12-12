'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.122 (reported, then diagnosed in the real sheet): the Dashboard's column H showed no text — bank names, card names,
// "By bank", "Not spending", "Fixed RD$…". Up to v1.1.115, H was a hidden helper formatted ';;;' ("read by formulas, not
// shown"); from v1.1.116 it is the right panel's first column. The real sheet's cells still had ';;;' after the rebuild's
// clear() and clearFormats() — only the two titles outside the old range showed. Every rebuild now sets the whole area's
// number format back to automatic before writing. The mock keeps number formats through clear(), as that sheet did.
const AUTOMATIC = '0.###############';
function book() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true, BANESCO: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  return { h, mock };
}
const numberFormat = (sheet, r, c) => sheet.styles.filter(s => s.m === 'setNumberFormat' &&
  s.rect.r1 <= r && s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c).map(s => s.v).pop();

test('a Dashboard rebuilt over the old hidden helper column shows its text: no ";;;" left in H', () => {
  const { h, mock } = book();
  const old = mock.ss.insertSheet('Dashboard');
  old.getRange(14, 8, 40, 1).setNumberFormat(';;;');   // what v1.1.113–115 left
  h.ctx.buildOrRefreshDashboard();
  const sheet = mock.ss.getSheetByName('Dashboard');
  const texts = [];
  for (let r = 12; r <= 53; r++) if (String(sheet.getRange(r, 8).getValue() || '')) texts.push(r);
  assert.ok(texts.length > 10, 'the right panel writes in H');
  texts.forEach(r => assert.notEqual(numberFormat(sheet, r, 8), ';;;', 'row ' + r));
  assert.equal(numberFormat(sheet, 34, 8), AUTOMATIC);
});

test('the Cards tab and Holdings are rebuilt with the automatic number format too', () => {
  const { h, mock } = book();
  const cards = mock.ss.insertSheet('Cards');
  cards.getRange(1, 1, 30, 15).setNumberFormat(';;;');
  h.ctx.buildOrRefreshDashboard();
  assert.equal(numberFormat(mock.ss.getSheetByName('Cards'), 20, 3), AUTOMATIC);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', '']]);
  const hold = mock.ss.insertSheet('Holdings');
  hold.getRange(1, 1, 60, 20).setNumberFormat(';;;');
  h.ctx.refreshHoldings();
  assert.equal(numberFormat(mock.ss.getSheetByName('Holdings'), 40, 2), AUTOMATIC);
});
