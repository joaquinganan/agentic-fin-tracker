'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.179 (requested): the menu's 📊 Dashboard goes back to "Current year".
function book() {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  h.ctx.buildOrRefreshDashboard();
  const cell = n => mock.ss.getRangeByName(n);
  return { h, pick: (month, year) => { cell('DASH_MONTH').setValue(month); cell('DASH_YEAR').setValue(year); },
    shown: () => [cell('DASH_MONTH').getValue(), cell('DASH_YEAR').getValue()] };
}
const thisYear = new Date().getFullYear();

test('from another year: back to the current year and month', () => {
  const b = book();
  for (const year of [thisYear - 1, String(thisYear - 1)]) {
    b.pick('December', year);
    b.h.ctx.openDashboard();
    assert.deepEqual(b.shown(), ['Current month', 'Current year']);
  }
});

test('this year by its number: the year turns to "Current year", the month chosen stays', () => {
  const b = book();
  b.pick('March', thisYear);
  b.h.ctx.openDashboard();
  assert.deepEqual(b.shown(), ['March', 'Current year']);
  b.h.ctx.openDashboard();
  assert.deepEqual(b.shown(), ['March', 'Current year'], 'already on it');
});

test('the rates edited by hand stay', () => {
  const b = book();
  const rate = b.h.ctx.SpreadsheetApp.getActiveSpreadsheet().getRangeByName('RATE_USD');
  rate.setValue(61.5);
  b.pick('May', thisYear - 1);
  b.h.ctx.openDashboard();
  assert.equal(b.h.ctx.SpreadsheetApp.getActiveSpreadsheet().getRangeByName('RATE_USD').getValue(), 61.5);
});

test('a rebuild that is not the menu\'s keeps the month and the year', () => {
  const b = book();
  b.pick('December', thisYear - 1);
  b.h.ctx.setDisplaySize('WIDE');
  assert.deepEqual(b.shown(), ['December', thisYear - 1]);
});
