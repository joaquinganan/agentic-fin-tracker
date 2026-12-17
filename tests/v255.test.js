'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.155 (requested; figures invented): the sales before the Snapshot count in the year's realized P/L. A sale doesn't
// change the average cost, so the Snapshot's cost taken back through the ledger's buys gives the average each one had.
const rowsOf = (h, list) => [new Array(12).fill('h')].concat(list.map(([m, d, type, t, qty, price, amount]) =>
  [h.date(2026, m, d), 'HAPI', type, t, qty, price, amount === undefined ? qty * price : amount, '', 'USD', 'email', '', '']));
const totals = list => { const h = load(), x = h.ctx.computeHoldings(rowsOf(h, list), { year: 2026 }); return { x, t: [+x.totals.realizedYtd.toFixed(2), x.totals.salesYtd, x.totals.salesBeforeSnapshotYtd] }; };

test('a sale before the Snapshot: against the Snapshot\'s average cost; the position itself does not change', () => {
  const { x, t } = totals([[3, 1, 'Sell', 'XYZ', 2, 80], [6, 1, 'Snapshot', 'XYZ', 10, 90, 500], [7, 1, 'Sell', 'XYZ', 1, 70]]);
  assert.deepEqual(t, [80, 2, 0]);   // 2 × (80 − 50) + (70 − 50)
  assert.deepEqual([x.positions[0].qty, x.positions[0].cost], [9, 450]);
});

test('a purchase between the sale and the Snapshot is taken out first', () => {
  // at the sale: 10 at 50; 8 left (400); then 2 bought at 100 → the Snapshot's 10 for 600
  assert.deepEqual(totals([[3, 1, 'Sell', 'XYZ', 2, 80], [4, 1, 'Buy', 'XYZ', 2, 100], [6, 1, 'Snapshot', 'XYZ', 10, 90, 600]]).t, [60, 1, 0]);
});

test('two sales with a purchase between them: each against its own average', () => {
  // 10 at 50; sells 5 at 60 (+50); buys 5 at 100 → 10 for 750 (75); sells 4 at 70 (−20) → 6 for 450
  assert.deepEqual(totals([[2, 1, 'Sell', 'XYZ', 5, 60], [3, 1, 'Buy', 'XYZ', 5, 100], [4, 1, 'Sell', 'XYZ', 4, 70], [6, 1, 'Snapshot', 'XYZ', 6, 70, 450]]).t, [30, 2, 0]);
});

test('a split between the sale and the Snapshot: the sale was in old shares', () => {
  // 4 at 90; sells 1 at 120 (+30); 3-for-1 → 9 for 270
  assert.deepEqual(totals([[3, 1, 'Sell', 'XYZ', 1, 120], [4, 1, 'Split', 'XYZ', 3, '', 0], [6, 1, 'Snapshot', 'XYZ', 9, 40, 270]]).t, [30, 1, 0]);
});

test('no cost to go by → still left out and counted: sold out, bought again after selling out, or rows that do not fit', () => {
  const snap = [6, 1, 'Snapshot', 'XYZ', 2, 90, 200];
  assert.deepEqual(totals([[3, 1, 'Sell', 'GONE', 2, 80], snap]).t, [0, 0, 1], 'not in the Snapshot');
  assert.deepEqual(totals([[3, 1, 'Sell', 'XYZ', 2, 80], [4, 1, 'Buy', 'XYZ', 2, 100], snap]).t, [0, 0, 1], 'all the Snapshot\'s shares were bought later');
  assert.deepEqual(totals([[3, 1, 'Sell', 'XYZ', 2, 80], [4, 1, 'Buy', 'XYZ', 3, 100], snap]).t, [0, 0, 1], 'more bought than held');
  assert.deepEqual(totals([[3, 1, 'Sell', 'XYZ', 2, 80], [4, 1, 'Buy', 'XYZ', 1, 250], snap]).t, [0, 0, 1], 'more paid than the cost');
});

test('only the year\'s sales; only the account\'s latest Snapshot', () => {
  const h = load(), v = rowsOf(h, [[3, 1, 'Sell', 'XYZ', 2, 80], [6, 1, 'Snapshot', 'XYZ', 10, 90, 500]]);
  assert.equal(h.ctx.computeHoldings(v, { year: 2027 }).totals.salesYtd, 0);
  assert.deepEqual(totals([[2, 1, 'Snapshot', 'XYZ', 12, 60, 999], [3, 1, 'Sell', 'XYZ', 2, 80], [6, 1, 'Snapshot', 'XYZ', 10, 90, 500]]).t, [60, 1, 0]);
});

// Reported (screenshot): a grey line inside "Return since start" (L|M, rows 5-6). It is the color and width of the cards'
// own border, where the first column of a card merged over three ends. A card now draws only its left side: the next card,
// or the grey margin, closes it.
test('the cards: old borders removed from their rows just before, and no right border, at both sizes', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const mock = makeServices({ ui: true }), h = load({ services: mock.services });
    h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([rowsOf(h, [[6, 1, 'Snapshot', 'XYZ', 10, 90, 500]])[1]]);
    h.ctx.refreshHoldings();
    const cards = mock.ss.getSheetByName('Holdings').styles.filter(s => s.m === 'setBorder' && s.rect.r1 === 4);
    assert.deepEqual(Array.from(cards[0].args).slice(0, 6), [false, false, false, false, false, false], size);
    assert.ok(cards[0].rect.r2 === 6 && cards[0].rect.c1 === 1 && cards[0].rect.c2 >= (size === 'WIDE' ? 29 : 16));
    const sides = cards.slice(1).filter(s => s.rect.r2 === 6);
    assert.equal(sides.length, size === 'WIDE' ? 10 : 6);
    sides.forEach(s => assert.deepEqual([s.args[1], s.args[3]], [true, null], size + ' C' + s.rect.c1));
  });
});
