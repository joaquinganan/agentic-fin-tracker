'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.131 (reported, screenshot): the Dashboard showed note marks on empty cells (I5, J5, J32, L12, L15). Sheets'
// clear() and clearFormats() leave notes, so each rebuild kept the notes of every earlier layout (the rates' row, the
// cards and "Not spending" where they used to be). The rebuilt sheets now clear their notes too. The mock keeps notes
// through clear() like Sheets, so a rebuild that forgets clearNotes() fails here.
function book(size) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (size) h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })],
    ['cards', JSON.stringify([{ bank: 'LAFISE', product: 'LAFISE_CLASICA', closeDay: 14, dueDay: 9 }])]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const now = new Date();
  mock.ss.getSheetByName('Transactions').appendRow(h.ctx.transactionToRow({ date: h.date(now.getFullYear(), now.getMonth() + 1, 1),
    bank: 'LAFISE', merchant: 'GAS EJEMPLO', amount: 1200, currency: 'DOP', category: 'Fuel & vehicle', description: 'GAS EJEMPLO',
    subject: 's', timestamp: '', type: 'Transaction', messageId: 'm1' }));
  h.ctx.buildOrRefreshDashboard();
  return { h, mock };
}
// notes on a cell that shows nothing (the top-left cell of a merge counts as the merge)
const orphanNotes = sheet => [...sheet.notes.keys()].filter(k => {
  const v = sheet.cells.get(k);
  return v === '' || v === null || v === undefined;
});

test('a rebuild removes the notes an earlier layout left on cells that are empty now', () => {
  const { h, mock } = book();
  const dash = mock.ss.getSheetByName('Dashboard');
  ['I5', 'J5', 'J32', 'L12', 'L15'].forEach(a1 => dash.getRange(a1).setNote('a note of an older layout'));
  h.ctx.buildOrRefreshDashboard();
  assert.deepEqual(['I5', 'J5', 'J32', 'L12', 'L15'].map(a1 => dash.getRange(a1).getNote()), ['', '', '', '', '']);
  assert.deepEqual(orphanNotes(dash), [], 'no note on an empty cell');
});

test('the notes of the current layout are written again after the clear (the rates, a card\'s line)', () => {
  const { mock } = book();
  const dash = mock.ss.getSheetByName('Dashboard');
  const edited = mock.ss.getRangeByName('RATE_UPDATED');
  assert.match(dash.getRange(edited.getRow(), edited.getColumn()).getNote(), /copies Google/);
  assert.ok(dash.notes.size >= 2, [...dash.notes.keys()].join(' '));
});

test('a 2K / 4K build has no note on an empty cell either', () => {
  const { mock } = book('WIDE');
  assert.deepEqual(orphanNotes(mock.ss.getSheetByName('Dashboard')), []);
});

test('switching the size leaves no note behind; nor do Holdings, Year and Cards', () => {
  const { h, mock } = book();
  h.ctx.setDisplaySizeWide();
  h.ctx.setDisplaySizeFHD();
  ['Dashboard', 'Year', 'Cards'].forEach(name => {
    const sheet = mock.ss.getSheetByName(name);
    if (!sheet) return;
    sheet.getRange('Z40').setNote('old');
  });
  h.ctx.buildOrRefreshDashboard();
  ['Dashboard', 'Year', 'Cards'].forEach(name => {
    const sheet = mock.ss.getSheetByName(name);
    if (sheet) assert.deepEqual(orphanNotes(sheet), [], name);
  });
});

// v1.1.132 (deliberate): the clearing moved into clearSheetLeftovers (notes and borders); the behaviour tests above still
// check every sheet, and v232 checks each rebuild calls it
test('every rebuild of a sheet with notes clears them (source check: clearSheetLeftovers clears the notes)', () => {
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', '04_sheetsWriter.gs'), 'utf8');
  assert.match(src.match(/function clearSheetLeftovers[\s\S]*?\n}/)[0], /\.clearNote\(\)/);   // v1.1.133: Apps Script's name (clearNotes doesn't exist)
});
