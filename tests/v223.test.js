'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.123 (reported, screenshot): after v1.1.122 the month chart's labels and axis lost their RD$ ("12345.678",
// "100000"). v1.1.122 set '0.###############' on every cell of a rebuilt sheet — what Sheets reports for automatic, but
// written it is a fixed format: the chart's series no longer took the RD$ of the cells they read. Only the cells still
// hidden by ';;;' are reset now, and the chart's series carry their own RD$ format (the sheets v1.1.122 already touched
// keep the fixed format; the chart was the only visible cell that relied on automatic).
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

test('only the hidden cells are reset (a fixed format everywhere cost the month chart its RD$); the chart data in RD$', () => {
  const { h, mock } = book();
  const old = mock.ss.insertSheet('Dashboard');
  old.getRange(14, 8, 40, 1).setNumberFormat(';;;');
  h.ctx.buildOrRefreshDashboard();
  const sheet = mock.ss.getSheetByName('Dashboard');
  const resets = sheet.styles.filter(s => s.m === 'setNumberFormat' && s.v === AUTOMATIC);
  assert.ok(resets.length > 0);
  resets.forEach(s => assert.ok(s.rect.c1 === 8 && s.rect.c2 === 8 && s.rect.r1 >= 14 && s.rect.r2 <= 53, JSON.stringify(s.rect)));
  const series = sheet.styles.find(s => s.m === 'setNumberFormat' && s.rect.c1 === 15 && s.rect.c2 === 16 && s.rect.r2 - s.rect.r1 === 11);
  assert.ok(series, 'the chart series have a format');
  assert.match(series.v, /RD\$/);
});
