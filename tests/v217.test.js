'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { holdingRow, holdingRows } = require('./holdings_rows');

// v1.1.117 (requested: build the approved Holdings mock, "as Sheets allows"): a teal band naming the accounts, the
// positions in the mock's order with the weight as a bar and the price's sign (✓ / ⚠), and below them, side by side,
// Other accounts with "Where it is" (left) and Performance with the value over time (right); the notes folded last.
function book(extra) {
  const mock = makeServices();
  const h = load({ services: mock.services });
  const rows = [
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'ETHUSD', 0.5, 2600, 1100, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 10, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 27), 'Liquidity fund', 'Valuation', '', 50, 2150.4, '', '', 'DOP', 'manual', '', '']].concat(extra || []);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  return { h, mock };
}
const cellsOf = sheet => [...sheet.cells.entries()].map(([k, v]) => ({ r: +k.split(',')[0], c: +k.split(',')[1], v: String(v) }));

test('the band names the accounts and the latest statement; the page is grey, the blocks white', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  assert.equal(sheet.getRange(1, 2).getValue(), '📈  Holdings');
  assert.equal(sheet.getRange(1, 10).getValue(), 'HAPI · Liquidity fund  —  statements Sep 27');
  assert.ok(sheet.styles.some(s => s.m === 'setBackground' && s.v === '#EEF2F7' && s.rect.r1 === 1 && s.rect.c1 === 1), 'grey page');
});

test('positions: the source\'s own text hidden (the price wait reads it); shown with ✓ when live, ⚠ otherwise', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings'), HC = h.plain(h.get('HC'));
  const eth = holdingRow(h, sheet, 'ETHUSD');
  assert.equal(eth.sourceRaw, 'last known (Coinbase unavailable)');
  const r = eth.row;
  // v1.1.119: "✓ Coinbase" without its time (that stays in the hidden text); v1.1.153: ⚠ without "last known — ", which didn't fit
  // v1.1.196 (deliberate): ✓ with the time of the price (worked out in v296), in place of "✓ live" and "✓ Coinbase"
  assert.ok(eth.source.startsWith('=IF(LEFT(R' + r + ',8)="Coinbase",IFERROR("✓ "&') && eth.source.endsWith(',"✓ Coinbase"),IF(R' + r + '="","","⚠ "&SUBSTITUTE(R' + r + ',"last known — ","")))'), eth.source);
  assert.ok(sheet.hidden.includes(HC.sourceRaw));
  assert.match(String(eth.weightBar), /^=SPARKLINE\(E\d+,\{"charttype","bar";"max",MAX\(E\d+:E\d+\)/, 'the weight as a bar');
  assert.equal(h.ctx.waitForLivePrices.toString().includes('opts.col || HC.sourceRaw'), true);
});

test('below the positions, side by side: Other accounts and "Where it is" at the left, Performance at the right', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings'), cells = cellsOf(sheet);
  const other = cells.find(x => x.v === '🏦  Accounts'), perf = cells.find(x => x.v === '📐  Performance');
  const where = cells.find(x => x.v === 'Where it is'), value = cells.find(x => x.v === 'Value over time');
  assert.deepEqual([other.c, perf.c, where.c, value.c], [2, 11, 2, 11]);
  assert.equal(other.r, perf.r, 'on the same row');
  assert.ok(where.r > other.r && value.r > perf.r);
  const all = holdingRows(h, sheet).find(r => r.value === 'All accounts');
  assert.ok(all, 'the all-accounts row of Performance, in K');
});

test('the notes: last, folded, with every warning — the funding gap too', () => {
  const b = book([[load().date(2026, 9, 10), 'HAPI', 'Buy', 'VOO', 3, 500, 1500, 0, 'USD', 'email', '', 'gmail:x']]);   // more bought than deposited
  b.h.ctx.refreshHoldings();
  const sheet = b.mock.ss.getSheetByName('Holdings'), cells = cellsOf(sheet);
  const head = cells.find(x => /^Notes — how positions are computed, and the warnings \(\d+\)/.test(x.v));
  assert.ok(head, 'the notes\' title');
  const gap = cells.find(x => /^⚠️ HAPI: purchases since 2026-09-01/.test(x.v));
  assert.ok(gap && gap.r > head.r, 'the gap among the notes');
  assert.equal(sheet.getRowGroupDepth(gap.r), 1);
  assert.equal(sheet.getRowGroupDepth(head.r), 0, 'the title stays out, with its +');
  const lowest = Math.max(...cells.filter(x => x.c === 11 || x.c === 2).filter(x => x.r < head.r).map(x => x.r));
  assert.ok(head.r > lowest, 'below every block');
});
