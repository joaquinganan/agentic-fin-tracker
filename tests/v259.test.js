'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.159 (reported): grey lines inside two cards, gone on reloading the tab and back after a while without a refresh: the
// browser's drawing of the cards' side borders as live values change. The cards have none now: their background tells them apart.
function styles(size) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', '']]);
  h.ctx.refreshHoldings();
  return mock.ss.getSheetByName('Holdings').styles;
}
const covers = (s, r, c) => s.rect.r1 <= r && s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c;

test('no side border on any card, in any row of them, at both sizes', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const sides = styles(size).filter(s => s.m === 'setBorder' && s.rect.r1 <= 6 && s.rect.r2 >= 4 && [1, 3, 4].some(i => s.args[i] === true));
    assert.deepEqual(sides.map(s => s.rect), [], size);
  });
});

test('two cards side by side never share their background, and the three lines of a card do', () => {
  [['WIDE', [[2, 4, 6, 8, 10, 12, 15], [24, 26, 28]]], ['FHD', [[2, 4, 9, 11, 13, 15]]]].forEach(([size, panels]) => {
    const all = styles(size).filter(s => s.m === 'setBackground');
    const color = (r, c) => all.filter(s => covers(s, r, c)).pop().args[0];
    panels.forEach(cards => {
      assert.equal(color(5, cards[0]), '#FFFFFF', size + ': each panel starts white');
      cards.forEach((c, i) => {
        assert.deepEqual([color(4, c), color(6, c)], [color(5, c), color(5, c)]);
        if (i) assert.notEqual(color(5, c), color(5, cards[i - 1]), size + ' C' + c);
      });
    });
  });
});
