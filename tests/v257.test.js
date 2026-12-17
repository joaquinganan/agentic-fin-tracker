'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.157 (requested): the title, the figure and the note of every Holdings card centered, the three together.
test('every card of Holdings: its three lines centered, and nothing aligns one of them apart, at both sizes', () => {
  [['WIDE', [2, 4, 6, 8, 10, 12, 15, 24, 26, 28]], ['FHD', [2, 4, 9, 11, 13, 15]]].forEach(([size, cards]) => {
    const mock = makeServices({ ui: true }), h = load({ services: mock.services });
    h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', '']]);
    h.ctx.refreshHoldings();
    const aligned = mock.ss.getSheetByName('Holdings').styles.filter(s => s.m === 'setHorizontalAlignment');
    cards.forEach(c => [4, 5, 6].forEach(r => {
      const last = aligned.filter(s => s.rect.r1 <= r && s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c).pop();
      assert.equal(last && last.args[0], 'center', size + ' R' + r + 'C' + c);
    }));
  });
});
