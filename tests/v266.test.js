'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.166 (requested; figures invented): with savings accounts, the note of PORTFOLIO VALUE gives the total with them; the figure
// itself stays the investments', as TOTAL INVESTED, Performance and the value over time.
function card(size, withSavings) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const rows = [[h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', '']];
  if (withSavings) { h.ctx.ensureInvestmentAccount('My savings', 'Savings', ''); rows.push([h.date(2026, 6, 1), 'My savings', 'Valuation', '', '', '', 700, '', 'USD', 'manual', '', '']); }
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings'), usd = h.ctx.columnLetter(h.plain(h.ctx.holdingsLayout(size)).other.usd);
  const rowOf = text => Number([...sheet.cells.entries()].find(([, v]) => v === text)[0].split(',')[0]);
  return { value: String(sheet.getRange(5, 2).getValue()), note: String(sheet.getRange(6, 2).getValue()), usd, rowOf };
}

test('with savings: the note adds INVESTED + SAVINGS, the figure is still TOTAL INVESTED, at both sizes', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const { value, note, usd, rowOf } = card(size, true);
    assert.equal(value, '=' + usd + rowOf('TOTAL INVESTED'), size);
    assert.ok(note.includes('" · US$"&TEXT(' + usd + rowOf('INVESTED + SAVINGS') + ',"#,##0")&" w/ savings"'), note);
    assert.doesNotMatch(note, /DOP-equivalent/);
  });
});

test('without savings the note is the one it was', () => {
  const { note } = card('WIDE', false);
  assert.match(note, /&" · DOP-equivalent",""\)$/);
  assert.doesNotMatch(note, /savings/);
});
