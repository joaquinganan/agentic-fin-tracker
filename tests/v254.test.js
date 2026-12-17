'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.154 (requested; figures invented): the gain of the year's sales, which leaves Unrealized P/L, on Holdings.
const YEAR = new Date().getFullYear();
const snap = (h, y, m, d) => [h.date(y, m, d), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', ''];   // average cost 50
const sell = (h, y, m, d, qty, price) => [h.date(y, m, d), 'HAPI', 'Sell', 'XYZ', qty, price, qty * price, 0.15, 'USD', 'email', '', ''];
function holdings(size, rowsOf) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const rows = rowsOf(h);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  return (r, c) => sheet.getRange(r, c).getValue();
}

test('the figures: this year\'s sales against the average cost; one before the Snapshot too (since v1.1.155)', () => {
  const h = load();
  const values = [new Array(12).fill('h'), sell(h, 2026, 1, 10, 1, 70), snap(h, 2026, 2, 1), sell(h, 2026, 3, 1, 2, 80), sell(h, 2026, 4, 1, 1, 45)];
  const t = y => { const x = h.ctx.computeHoldings(values, { year: y }).totals; return [+x.realizedYtd.toFixed(2), x.salesYtd, x.salesBeforeSnapshotYtd]; };
  assert.deepEqual(t(2026), [75, 3, 0]);   // (70 − 50) + 2 × (80 − 50) + (45 − 50)
  assert.deepEqual(t(2027), [0, 0, 0]);
});

test('2K / 4K: a card of its own beside Unrealized P/L, saying what it leaves out', () => {
  const at = holdings('WIDE', h => [sell(h, YEAR, 1, 1, 1, 70).map(v => v === 'XYZ' ? 'GONE' : v), snap(h, YEAR, 1, 2), sell(h, YEAR, 1, 3, 2, 80)]);
  assert.deepEqual([at(4, 8), at(4, 10), at(5, 10)], ['UNREALIZED P/L', YEAR + ' · REALIZED P/L', 60]);
  assert.equal(at(6, 10), '1 sale · 1 with no known cost');
  assert.doesNotMatch(String(at(6, 8)), /realized US|realized \+/);
  assert.deepEqual([at(4, 12), at(4, 15), at(4, 24)], ['RETURN SINCE START', 'CASH', YEAR + ' · DIVIDENDS']);
});

test('2K / 4K without sales: a dash, never a gain of zero', () => {
  const at = holdings('WIDE', h => [snap(h, YEAR, 1, 2)]);
  assert.deepEqual([at(5, 10), at(6, 10)], ['—', 'no sales']);
});

test('FHD: in the note of Unrealized P/L, a loss with its sign; nothing without sales', () => {
  assert.match(String(holdings('FHD', h => [snap(h, YEAR, 1, 2), sell(h, YEAR, 1, 3, 2, 80)])(6, 11)), new RegExp('on cost · ' + YEAR + ' realized \\+US\\$60"'));
  assert.match(String(holdings('FHD', h => [snap(h, YEAR, 1, 2), sell(h, YEAR, 1, 3, 2, 40)])(6, 11)), /realized −US\$20"/);
  assert.match(String(holdings('FHD', h => [snap(h, YEAR, 1, 2)])(6, 11)), /on cost"/);
});
