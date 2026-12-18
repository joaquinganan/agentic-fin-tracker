'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.171 (requested; figures invented): INVESTED + SAVINGS is the total of everything, so it doesn't look like a table's total.
test('INVESTED + SAVINGS: white on the title band\'s teal, only its own cells; the tables\' totals as they were', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const mock = makeServices({ ui: true }), h = load({ services: mock.services });
    h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
    h.ctx.ensureInvestmentAccount('Savings A', 'Savings', '');
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 2, 12).setValues([[h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', ''],
      [h.date(2026, 6, 1), 'Savings A', 'Valuation', '', '', '', 700, '', 'USD', 'manual', '', '']]);
    h.ctx.refreshHoldings();
    const sheet = mock.ss.getSheetByName('Holdings'), O = h.plain(h.ctx.holdingsLayout(size)).other;
    const rowOf = text => Number([...sheet.cells.entries()].find(([, v]) => v === text)[0].split(',')[0]);
    // the last style written over a cell is the one on show
    const last = (m, r, c) => sheet.styles.filter(s => s.m === m && s.rect.r1 <= r && s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c).pop();
    const row = rowOf('INVESTED + SAVINGS');
    for (let c = O.c1; c <= O.c2; c++) {
      assert.deepEqual([last('setBackground', row, c).v, last('setFontColor', row, c).v], ['#0F5257', '#FFFFFF'], size + ' ' + c);
    }
    const painted = last('setBackground', row, O.c1).rect;
    assert.deepEqual([painted.r1, painted.r2, painted.c1, painted.c2], [row, row, O.c1, O.c2], size);
    ['TOTAL INVESTED', 'TOTAL SAVINGS'].forEach(t => assert.notEqual(last('setBackground', rowOf(t), O.usd).v, '#0F5257', t));
  });
});
