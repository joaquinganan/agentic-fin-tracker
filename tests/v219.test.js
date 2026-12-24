'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.119, reported with a screenshot of Holdings: cards cut ("US$12,345.6…"), "Where it is" showing 2 of 4 accounts
// (rows the last build's folded notes hid stayed hidden), Other accounts' units cut, crypto's source too long.
function book() {
  const mock = makeServices();
  const h = load({ services: mock.services });
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 4, 12).setValues([
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 10, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 27), 'Liquidity fund', 'Valuation', '', 50, 2277.6, '', '', 'DOP', 'manual', '', ''],
    [h.date(2026, 9, 8), 'Pension fund', 'Valuation', '', '', '', 800000, '', 'DOP', 'manual', '', '']]);
  return { h, mock };
}

test('a rebuild shows the rows the last build\'s folded groups hid', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  sheet.hideRows(30, 5);   // as the folded notes of a build before left them
  h.ctx.refreshHoldings(null, { redraw: true });   // v1.1.190: drawn whole, which is when it matters
  assert.deepEqual([...sheet.hiddenRows], []);
});

test('the cards in whole dollars, 18 pt; Other accounts\' units across E:I, the currency hidden', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  const fmt = c => sheet.styles.filter(s => s.m === 'setNumberFormat' && s.rect.r1 === 5 && s.rect.c1 === c).map(s => s.v).pop();
  assert.equal(fmt(2), '"US$"#,##0');
  assert.equal(fmt(9), '"US$"#,##0');
  assert.ok(sheet.styles.some(s => s.m === 'setFontSize' && s.v === 18 && s.rect.r1 === 5));
  const units = [...sheet.cells.entries()].find(([, v]) => /^50 × 2,277\.60/.test(String(v)));
  const r = +units[0].split(',')[0];
  assert.ok(sheet.merges.some(m => m.r1 === r && m.c1 === 5 && m.c2 === 9), 'E:I');
  assert.equal(sheet.getRange(r, 19).getValue(), 'DOP');
  assert.ok(sheet.hidden.includes(19));
});
