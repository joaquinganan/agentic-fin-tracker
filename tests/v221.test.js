'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.121, from the second screenshot of Holdings: three texts ran past their cells — the Positions title's note
// ("avg cost · cost basis · dividends: + above the columns", cut on the left), the dividends card's note (cut at the
// card's edge) and Performance's "▼ 9.9%  ·  after 180 d" (it ran over "Now · gain" beside it).
function book() {
  const mock = makeServices();
  const h = load({ services: mock.services, now: '2026-12-18' });   // v1.1.186: the year of the deposit, not yet 180 days in
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 3, 12).setValues([
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 10, '', 'USD', 'manual', '', ''],
    [h.date(2026, 10, 1), 'HAPI', 'Deposit', '', '', '', 2345.67, '', 'USD', 'manual', '', '']]);
  h.ctx.refreshHoldings();
  return { h, sheet: mock.ss.getSheetByName('Holdings') };
}
const find = (sheet, re) => [...sheet.cells.entries()].filter(([, v]) => re.test(String(v)));

test('the Positions note spans the last four columns, not two', () => {
  const { sheet } = book();
  const [key] = find(sheet, /^avg cost · cost basis · dividends/)[0];
  const [r, c] = key.split(',').map(Number);
  const m = sheet.merges.find(x => x.r1 === r && x.c1 === c);
  assert.ok(m, 'merged');
  assert.equal(m.c2 - m.c1 + 1, 4);
});

test('the dividends card\'s note: whole numbers, "deposits"', () => {
  const { sheet } = book();
  assert.match(String(sheet.getRange(6, 15).getValue()), /^fees US\$0\.00 · deposits RD\$0 \+ US\$2,346$/);
});

test('a return not yet annualized shows the return alone; the 180 days go in the cell\'s note', () => {
  const { sheet } = book();
  assert.equal(find(sheet, /after 180 d/).length, 0);
  const [key, v] = find(sheet, /^[▲▼] \d+\.\d%$/)[0];
  assert.ok(v);
  const [r, c] = key.split(',').map(Number);
  const op = sheet.styles.filter(o => o.m === 'setNotes' && o.rect.r1 <= r && o.rect.r2 >= r && o.rect.c1 <= c && o.rect.c2 >= c).pop();
  assert.match(String(op.v[r - op.rect.r1][c - op.rect.c1]), /annualized after 180 days/);
});
