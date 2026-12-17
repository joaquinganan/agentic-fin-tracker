'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.156 (reported, two screenshots): a grey line inside "Return since start" (L|M) and "Where it is" (AB|AC), only in rows
// 5-6. Those four were the only card cells written again after the prices, inside cells already merged and drawn. The cards
// now read hidden cells (W3:W6), and those are what is written at the end. The mock draws nothing: what is tested is that.
function refresh(size) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 2, 12).setValues([
    [h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 6, 1), 'Pension fund', 'Valuation', '', '', '', 800000, '', 'DOP', 'manual', '', '']]);
  const sheet = () => mock.ss.getSheetByName('Holdings');
  const cards = () => JSON.stringify([4, 5, 6].map(r => Array.from({ length: Math.min(29, sheet().getMaxColumns()) }, (_, i) => i + 1).filter(c => c < 18 || c > 23)
    .map(c => String(sheet().getRange(r, c).getValue()))));
  const styled = () => sheet().styles.filter(s => s.rect.r1 >= 4 && s.rect.r2 <= 6 && (s.rect.c2 < 18 || s.rect.c1 > 23)).length;
  const write = h.ctx.writePerformanceBlock, seen = {};
  h.ctx.writePerformanceBlock = function () {
    seen.before = [cards(), styled()];
    const end = write.apply(null, arguments);
    seen.after = [cards(), styled()];
    return end;
  };
  h.ctx.refreshHoldings();
  return { sheet: sheet(), seen };
}

test('nothing is written or styled in the cards once the prices are in, at both sizes', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const { seen } = refresh(size);
    assert.ok(seen.before, 'the block ran');
    assert.deepEqual(seen.after, seen.before, size);
  });
});

test('the cards read the hidden cells, which have the return and where it is', () => {
  const { sheet } = refresh('WIDE'), at = (r, c) => String(sheet.getRange(r, c).getValue());
  assert.deepEqual([at(5, 12), at(6, 12), at(5, 28), at(6, 28)], ['=IF($W$5="","—",$W$5)',
    '=IF($W$6="","deposits left out · Modified Dietz",$W$6)', '=IF($W$3="","—",$W$3)', '=IF($W$4="","by account, after the refresh",$W$4)']);
  assert.equal(typeof sheet.getRange(5, 23).getValue(), 'number');
  assert.match(at(6, 23), /^since 2026-06-01 · deposits left out$/);
  assert.match(at(3, 23), /^(Pension fund|HAPI) \d+%/);
  assert.notEqual(at(4, 23), '');
  const fhd = refresh('FHD').sheet;
  assert.equal(String(fhd.getRange(5, 13).getValue()), '=IF($W$5="","—",$W$5)');
  assert.equal(typeof fhd.getRange(5, 23).getValue(), 'number');
});

test('row 3 without warnings is the page\'s grey, not white', () => {
  const h = load(), mock = makeServices({ ui: true }), s = mock.ss.insertSheet('X');
  h.ctx.setHoldingsBanner(s, []);
  assert.equal(s.styles.filter(x => x.m === 'setBackground').pop().args[0], '#EEF2F7');
});
