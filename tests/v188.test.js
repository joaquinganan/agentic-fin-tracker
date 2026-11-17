'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.88: the 6 AM run of Nov 17 (v1.1.87, its log shared by the user) spent 6 s in "sheet order" with the tabs
// already in order: every run wrote the tab color of every sheet again, one Sheets call each.

function book(names) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  names.forEach(n => mock.ss.insertSheet(n));
  return { h, mock };
}
const NAMES = ['Dashboard', 'Transactions', 'Bank Transfers', 'Incoming Transfers', 'Raw_BHD', 'Raw_LAFISE', 'Unrecognized', 'Notes'];

test('reported: tab colors already right are not written again', () => {
  const { h, mock } = book(NAMES);
  h.ctx.ensureSheetOrder();
  const first = mock.ss.tabColorWrites;
  assert.equal(first, 7, 'the first time, every tab with a color (not "Notes", one of yours)');
  assert.equal(mock.ss.getSheetByName('Raw_BHD').getTabColor(), h.get('RAW_BANK_TAB_COLOR'));
  assert.equal(mock.ss.getSheetByName('Dashboard').getTabColor(), h.get('TAB_COLORS').Dashboard);
  assert.equal(mock.ss.getSheetByName('Notes').getTabColor(), null);
  h.ctx.ensureSheetOrder();
  h.ctx.ensureSheetOrder();
  assert.equal(mock.ss.tabColorWrites, first, 'nothing written by the next runs');
});

test('a tab whose color changed, a new sheet, and a color given back in another case', () => {
  const { h, mock } = book(NAMES);
  h.ctx.ensureSheetOrder();
  const before = mock.ss.tabColorWrites;
  mock.ss.getSheetByName('Transactions').tabColor = '#FF0000';               // changed by hand
  mock.ss.getSheetByName('Dashboard').tabColor = h.get('TAB_COLORS').Dashboard.toLowerCase();   // same color, lower case
  mock.ss.getSheetByName('Raw_LAFISE').tabColor = null;                      // a tab without a color
  mock.ss.insertSheet('Raw_BDI');                                             // a new bank sheet
  h.ctx.ensureSheetOrder();
  assert.equal(mock.ss.tabColorWrites - before, 3, 'Transactions, Raw_LAFISE and Raw_BDI; not the Dashboard');
  assert.equal(mock.ss.getSheetByName('Transactions').getTabColor(), h.get('TAB_COLORS').Transactions);
  assert.equal(mock.ss.getSheetByName('Raw_BDI').getTabColor(), h.get('RAW_BANK_TAB_COLOR'));
});

test('a tab color that cannot be read is written, as before', () => {
  const { h, mock } = book(NAMES);
  mock.ss.getSheets().forEach(s => { s.getTabColor = () => { throw new Error('unavailable'); }; });
  h.ctx.ensureSheetOrder();
  h.ctx.ensureSheetOrder();
  assert.equal(mock.ss.tabColorWrites, 14);
});

test('the log says how long each part took and how many colors were written', () => {
  const { h, mock } = book(NAMES);
  h.ctx.ensureSheetOrder();
  assert.ok(h.logs.some(l => /^⏱ sheet order › (order check|move tabs): \d+ s$/.test(l)), 'the order part');
  assert.ok(h.logs.some(l => /^⏱ sheet order › tab colors \(7 written\): \d+ s$/.test(l)), 'the colors part');
  h.logs.length = 0;
  h.ctx.ensureSheetOrder();
  assert.ok(h.logs.some(l => /^⏱ sheet order › order check: \d+ s$/.test(l)), 'already in order');
  assert.ok(h.logs.some(l => /^⏱ sheet order › tab colors \(0 written\): \d+ s$/.test(l)));
});

test('the order is still applied and hidden sheets stay hidden', () => {
  const { h, mock } = book(['Unrecognized', 'Raw_BHD', 'Transactions', 'Dashboard']);
  mock.ss.getSheetByName('Raw_BHD').hideSheet();
  h.ctx.ensureSheetOrder();
  const order = mock.ss.getSheets().map(s => s.getName());
  assert.ok(order.indexOf('Dashboard') < order.indexOf('Transactions'));
  assert.equal(mock.ss.getSheetByName('Raw_BHD').isSheetHidden(), true);
  assert.ok(h.logs.some(l => /^⏱ sheet order › move tabs: \d+ s$/.test(l)));
});
