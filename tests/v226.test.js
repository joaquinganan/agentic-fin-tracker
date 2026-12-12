'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.126 (reported, screenshots at 2560 and 100 %): both wide sheets ran past the window — the Dashboard's column X
// (December's bar of the chart cut) and Holdings' AC (US$ and "Return · annual." cut). Sheets leaves less than a
// 2560 screen at 100 %: in the screenshots the columns had ~2,390 px (row numbers, scrollbar, the hidden columns' marks);
// the visible columns now add up to at most 2,360. And SHIBUSD's
// avg cost (eight decimals) was cut in F.
const BUDGET = 2360;
const visibleWidth = (sheet, last) => {
  let w = 0;
  for (let c = 1; c <= last; c++) if (!sheet.hidden.includes(c)) w += sheet.getColumnWidth(c);
  return w;
};
function book() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', 'WIDE');
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', '[]']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  return { h, mock };
}

test('the wide Dashboard fits 2560, even with column B at its widest', () => {
  const { h, mock } = book();
  h.ctx.buildOrRefreshDashboard();
  const sheet = mock.ss.getSheetByName('Dashboard');
  sheet.setColumnWidth(2, 320);   // the most B takes for long category names
  assert.ok(visibleWidth(sheet, 25) <= BUDGET, String(visibleWidth(sheet, 25)));
});

test('the wide Holdings fits 2560; avg cost has room for a crypto\'s eight decimals', () => {
  const { h, mock } = book();
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', '']]);
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  assert.ok(visibleWidth(sheet, 30) <= BUDGET, String(visibleWidth(sheet, 30)));
  assert.ok(sheet.getColumnWidth(6) >= 110, 'F, avg cost');
});
