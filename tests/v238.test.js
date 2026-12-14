'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.138 (requested): the Cards tab by display size. 2K / 4K: the promotions go to the right (Q:U), beside "Which card
// for what" — whose rows are all 32 px, so the list stays even — with where they come from beside their title; their
// rows are the matrix's too, so an empty one is left white instead of hidden. FHD as before (everything in B:O).
const P = (id, rate, title, days) => ({ id, bank: 'BDI', rate, title, merchants: [], categories: [], days, from: '2026-01-01', until: '2027-12-31', min: null, cap: null });
const ALL = [0, 1, 2, 3, 4, 5, 6];
function book(size) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (size) h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ BDI: true, LAFISE: true })],
    ['cards', JSON.stringify([{ bank: 'LAFISE', product: 'LAFISE_CLASICA' }, { bank: 'BDI', product: 'BDI_VISA_CLASICA' }])]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.fetchSharedList = () => ({ promotions: [], banks: {} });
  h.ctx.buildOrRefreshDashboard();
  const sheet = mock.ss.getSheetByName('Cards');
  const rowOf = re => [...sheet.cells.entries()].find(([, v]) => re.test(String(v)))[0].split(',').map(Number);
  return { h, mock, sheet, rowOf, block: () => mock.ss.getRangeByName('DASH_PROMOS') };
}
const promos = n => Array.from({ length: n }, (_, i) => P('p' + i, 0.15, 'Store ' + i, ALL));

test('2K / 4K: the promotions in Q:U, on the rows of "Which card for what", their header on its header row', () => {
  const { sheet, rowOf, block } = book('WIDE');
  const b = block();
  assert.deepEqual([b.getColumn(), b.getNumColumns()], [17, 5]);
  const [mxHead] = rowOf(/^🧭 {2}Which card for what/), [promosHead, promosCol] = rowOf(/^🏷️ {2}Promotions of your cards this month$/);
  assert.deepEqual([promosHead, promosCol], [mxHead, 17]);
  assert.equal(b.getRow(), mxHead + 2, 'the list starts where the matrix\'s rows do');
  assert.deepEqual(sheet.getRange(mxHead + 1, 17, 1, 5).getValues()[0], ['Card', 'Promotion', '% back', 'When', 'Terms']);
  assert.match(String(sheet.getRange(promosHead, 20).getValue()), /BANESCO, BDI, LAFISE by themselves · others in 🏷️ Promotions/);
  // nothing of the promotions is left in B:O
  assert.ok(![...sheet.cells.entries()].some(([k, v]) => Number(k.split(',')[1]) < 16 && /^🏷️ {2}Promotions/.test(String(v))));
});

test('2K / 4K: the visible columns fit 2560 at 100 % (at most 2,360 px, as tests/v226)', () => {
  const { sheet } = book('WIDE');
  let w = 0;
  for (let c = 1; c <= 22; c++) if (!sheet.hidden.includes(c)) w += Number(sheet.getColumnWidth(c)) || 100;
  assert.ok(w <= 2360, w + ' px');
});

test('2K / 4K, the daily refresh: five columns side by side; empty rows white, never hidden (the matrix shares them)', () => {
  const { h, sheet, block } = book('WIDE');
  const b = block(), first = b.getRow();
  h.ctx.refreshDashboardPromotions(promos(3), {});
  assert.deepEqual(sheet.getRange(first, 17, 1, 5).getValues()[0].slice(0, 3), ['BDI Visa Clásica', 'Store 0', 0.15]);
  assert.ok(!Array.from({ length: 20 }, (_, i) => sheet.hiddenRows.has(first + i)).some(Boolean), 'no row hidden');
  const bg = (r, c) => sheet.styles.filter(s => s.m === 'setBackgrounds' && s.rect.r1 <= r && s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c)
    .map(s => s.v[r - s.rect.r1][c - s.rect.c1]).pop();
  assert.equal(bg(first + 1, 17), h.get('DASH_THEME').stripe, 'a filled row keeps its stripe');
  assert.equal(bg(first + 5, 17), '#FFFFFF', 'an empty one is white');
  assert.ok(sheet.styles.some(s => s.m === 'setNumberFormat' && s.rect.c1 === 19 && s.v === '0%'), 'the rate column is S');
});

test('FHD as before: the promotions in B:O above "Which card for what"; empty rows hidden', () => {
  const { h, sheet, rowOf, block } = book();
  const b = block();
  assert.deepEqual([b.getColumn(), b.getNumColumns()], [2, 14]);
  const [promosHead] = rowOf(/^🏷️ {2}Promotions of your cards this month, and the next/), [mxHead] = rowOf(/^🧭 {2}Which card for what/);
  assert.ok(promosHead < mxHead);
  h.ctx.refreshDashboardPromotions(promos(3), {});
  assert.ok(sheet.hiddenRows.has(b.getRow() + 3));
});

test('switching the size moves the block; the refresh follows it', () => {
  const { h, mock, block } = book();
  h.ctx.setDisplaySizeWide();
  assert.equal(block().getColumn(), 17);
  h.ctx.setDisplaySizeFHD();
  assert.equal(block().getColumn(), 2);
  const sheet = mock.ss.getSheetByName('Cards');
  assert.ok(Object.values(sheet.rowDepth).every(d => !d), 'no group on Cards');
});
