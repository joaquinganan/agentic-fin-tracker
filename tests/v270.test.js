'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.170 (reported; figures invented): INVESTED + SAVINGS, right under the savings accounts, read as that table's total.
function holdings(size) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const rows = [[h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', '']];
  ['Savings A', 'Savings B'].forEach((a, i) => { h.ctx.ensureInvestmentAccount(a, 'Savings', '');
    rows.push([h.date(2026, 6, 1), a, 'Valuation', '', '', '', 700 + i, '', 'USD', 'manual', '', '']); });
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings'), O = h.plain(h.ctx.holdingsLayout(size)).other;
  const rowOf = text => Number([...sheet.cells.entries()].find(([, v]) => v === text)[0].split(',')[0]);
  return { sheet, O, usd: h.ctx.columnLetter(O.usd), rowOf };
}

test('the table ends in the savings\' own total; the sum with the investments apart, past an empty row', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const { sheet, O, usd, rowOf } = holdings(size);
    const first = Math.min(rowOf('Savings A'), rowOf('Savings B')), own = rowOf('TOTAL SAVINGS'), both = rowOf('INVESTED + SAVINGS');
    assert.equal(own, first + 2, size);
    assert.equal(both, own + 2, size);
    assert.equal(sheet.getRange(own, O.usd).getValue(), '=SUM(' + usd + first + ':' + usd + (first + 1) + ')');
    assert.equal(sheet.getRange(both, O.usd).getValue(), '=' + usd + rowOf('TOTAL INVESTED') + '+' + usd + own);
    for (let c = O.c1; c <= O.c2; c++) assert.ok(!sheet.cells.get((own + 1) + ',' + c), 'the row between is empty');
  });
});

test('what follows stays an empty row below it', () => {
  const wide = holdings('WIDE'), fhd = holdings('FHD');
  assert.equal(wide.rowOf('📐  Performance'), wide.rowOf('INVESTED + SAVINGS') + 2);
  assert.equal(fhd.rowOf('Where it is'), fhd.rowOf('INVESTED + SAVINGS') + 2);
});
