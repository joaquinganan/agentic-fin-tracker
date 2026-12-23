'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.137 (reported, screenshot of the Cards tab): "Promotions of your cards this month" showed five empty striped rows
// under 15 promotions (the block holds 20). The rows without a promotion are hidden on every refresh and shown again
// when there are more; more than the block holds says how many more (they were dropped silently); within a rate, the
// first date a promotion runs comes first.
const P = (id, rate, title, days, from, until) => ({ id, bank: 'BDI', rate, title, merchants: [], categories: [], days, from, until, min: null, cap: null });
const ALL = [0, 1, 2, 3, 4, 5, 6];
function book() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ BDI: true })], ['cards', JSON.stringify([{ bank: 'BDI', product: 'BDI_VISA_CLASICA' }])]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.fetchSharedList = () => ({ promotions: [], banks: {} });
  h.ctx.buildOrRefreshDashboard();
  const block = mock.ss.getRangeByName('DASH_PROMOS');
  return { h, mock, sheet: block.getSheet(), first: block.getRow(), rows: h.get('DASH_PROMOS_ROWS') };
}
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const monthEnd = () => { const d = new Date(); const e = new Date(d.getFullYear(), d.getMonth() + 1, 0); return e.getFullYear() + '-' + String(e.getMonth() + 1).padStart(2, '0') + '-' + String(e.getDate()).padStart(2, '0'); };

test('the rows without a promotion are hidden; shown again when there are more', () => {
  const { h, sheet, first, rows } = book();
  const promos = n => Array.from({ length: n }, (_, i) => P('p' + i, 0.15, 'Store ' + i, ALL, today(), monthEnd()));
  h.ctx.refreshDashboardPromotions(promos(3), {});
  const hidden = () => Array.from({ length: rows }, (_, i) => sheet.hiddenRows.has(first + i));
  assert.deepEqual(hidden(), Array.from({ length: rows }, (_, i) => i >= 3));
  h.ctx.refreshDashboardPromotions(promos(15), {});
  assert.deepEqual(hidden(), Array.from({ length: rows }, (_, i) => i >= 15), 'rows 4-15 shown again');
  h.ctx.refreshDashboardPromotions([], {});
  assert.deepEqual(hidden(), Array.from({ length: rows }, (_, i) => i >= 1), 'the "no promotion" line stays');
});

test('more promotions than the block holds: the last row says how many more and where', () => {
  const { ctx, plain, get } = load();
  const rows = get('DASH_PROMOS_ROWS');
  const promos = Array.from({ length: rows + 4 }, (_, i) => P('p' + i, 0.15, 'Store ' + i, ALL, '2026-12-01', '2026-12-31'));
  const out = plain(ctx.dashboardPromotionRows(promos, '2026-12-14', [{ bank: 'BDI', name: 'Visa Clásica', rate: 0 }], {}));
  assert.equal(out.length, rows);
  assert.equal(out[rows - 1][1], '… 5 more — every one in 🏷️ Promotions');   // v1.1.187, on purpose: a cell starting with "+" is a formula to Sheets
});

test('within a rate, the first date it runs comes first (then the weekday)', () => {
  const { ctx, plain } = load();
  // Late runs on a Wednesday, Soon on a Monday-Tuesday, Middle Friday-Sunday: by weekday alone Late would beat Middle
  const promos = [P('a', 0.2, 'Late', [3], '2026-12-23', '2026-12-23'), P('b', 0.2, 'Soon', [1, 2], '2026-12-14', '2026-12-15'),
    P('c', 0.2, 'Middle', [5, 6, 0], '2026-12-18', '2026-12-20')];
  const out = plain(ctx.dashboardPromotionRows(promos, '2026-12-14', [{ bank: 'BDI', name: 'Visa Clásica', rate: 0 }], {}));
  assert.deepEqual(out.map(r => r[1]), ['Soon', 'Middle', 'Late']);
});
