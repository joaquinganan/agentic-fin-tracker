'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.129 (requested, screenshot): (1) the Dashboard's band had the month and year in H:K and the three rates spread
// over C:K, COP under the month; now the rates sit under the month and year in the same four columns (H label, I:K
// USD · EUR · COP), Google's under each, and "rates edited" under the label. (2) The rates still had the September
// default (59.50 against Google's ~61.9): while no rate is edited, the daily run copies Google's. (3) The daily summary's
// card tips follow each card's program (the monthly's rules), not three fixed kinds of purchase.
function book(size) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (size) h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', '[]']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  const named = n => mock.ss.getRangeByName(n);
  return { h, mock, named, sheet: mock.ss.getSheetByName('Dashboard') };
}
const at = r => [r.getRow(), r.getColumn(), r.getNumRows(), r.getNumColumns()];

// v1.1.130 (deliberate): the band's layout moved again — month and year in the middle, rates at the far right; its
// test is tests/v230.test.js. What v1.1.129 added (RATE_GOOGLE, the currency in the cell, the rates following Google) is still checked here.
test('a Dashboard of v1.1.128 keeps its rates and date on the rebuild, in the new cells', () => {
  const { h, mock, named, sheet } = book();
  // the old layout: USD D4, EUR F4, COP I4, the date K4
  sheet.getRange('E4:F4').breakApart();   // v1.1.130: the year is merged over E4:F4 now; in v1.1.128 F4 was EUR
  [['RATE_USD', 'D4', 61.5], ['RATE_EUR', 'F4', 70.25], ['RATE_COP', 'I4', 0.0161]].forEach(([n, a1, v]) => {
    sheet.getRange(a1).setValue(v); mock.ss.removeNamedRange(n); mock.ss.setNamedRange(n, sheet.getRange(a1));
  });
  const edited = h.date(2026, 11, 3);
  sheet.getRange('K4').setValue(edited); mock.ss.removeNamedRange('RATE_UPDATED'); mock.ss.setNamedRange('RATE_UPDATED', sheet.getRange('K4'));
  h.ctx.buildOrRefreshDashboard();
  assert.deepEqual(['RATE_USD', 'RATE_EUR', 'RATE_COP'].map(n => named(n).getValue()), [61.5, 70.25, 0.0161]);
  assert.deepEqual(at(named('RATE_USD')), [2, 9, 1, 1]);   // v1.1.130: row 2
  assert.equal(named('RATE_UPDATED').getValue().getTime(), edited.getTime());
});

test('the rates follow Google while none is edited; an edited one stays; deleting the date gives them back', () => {
  const { h, named } = book();
  named('RATE_GOOGLE').setValues([[61.92664, 66.59, 0.017712]]);
  assert.match(h.ctx.refreshDashboardRates(), /from Google: USD 61\.9266, EUR 66\.59, COP 0\.0177/);
  assert.deepEqual(['RATE_USD', 'RATE_EUR', 'RATE_COP'].map(n => named(n).getValue()), [61.9266, 66.59, 0.0177]);
  assert.match(h.ctx.refreshDashboardRates(), /already Google/);
  // you type a rate: onEdit stamps the date, and the run keeps the three
  named('RATE_USD').setValue(62.5);
  h.ctx.onEdit({ range: named('RATE_USD') });
  assert.equal(named('RATE_UPDATED').getNumberFormats()[0][0], '"rates edited "mmm d;;;"rates follow Google"');
  named('RATE_GOOGLE').setValues([[63, 67, 0.018]]);
  assert.match(h.ctx.refreshDashboardRates(), /edited by you/);
  assert.equal(named('RATE_USD').getValue(), 62.5);
  named('RATE_UPDATED').setValue('');
  h.ctx.refreshDashboardRates();
  assert.equal(named('RATE_USD').getValue(), 63);
});

test('a Google rate still loading, or far from the one in the cell, is skipped', () => {
  const { h, named } = book();
  named('RATE_GOOGLE').setValues([['', '#N/A', 0.5]]);   // loading; an error; COP 30× the cell
  const before = ['RATE_USD', 'RATE_EUR', 'RATE_COP'].map(n => named(n).getValue());
  assert.match(h.ctx.refreshDashboardRates(), /already Google/);
  assert.deepEqual(['RATE_USD', 'RATE_EUR', 'RATE_COP'].map(n => named(n).getValue()), before);
});

test('the daily run refreshes the rates before the cards', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', '01_main.gs'), 'utf8');
  assert.ok(src.indexOf('["rates", () =>') > 0 && src.indexOf('["rates", () =>') < src.indexOf('["investments", () =>'));   // v1.1.132: before investments too
});

/* ---------- daily card tips from the programs ---------- */
const LAFISE = { bank: 'LAFISE', name: 'Clásica Mastercard', rate: 0.1, product: 'LAFISE_CLASICA' };
const BHD = { bank: 'BHD', name: 'Mi País', rate: 0.05, product: 'BHD_MIPAIS' };
const BANESCO = { bank: 'BANESCO', name: 'Super Cashback', rate: 0.07, product: 'BANESCO_SUPERCASHBACK' };
const POPULAR = { bank: 'POPULAR', name: 'MileagePlus', rate: 0, product: 'POPULAR_MILEAGEPLUS' };
const item = (merchant, bank, category, amount, day) => ({ day: day || '2026-12-13', merchant, bank, category, amount, type: 'Transaction' });
const tips = (items, monthRows, cards, promotions) => {
  const { ctx, plain } = load();
  return plain(ctx.summaryCardTips(items, cards || [LAFISE, BHD, BANESCO, POPULAR], monthRows || items, promotions || [], '2026-12-13')).map(t => t.text);
};

test('a restaurant paid with POPULAR: BHD Mi País pays 5% (no fixed list: any kind of a program)', () => {
  const t = tips([item('REST EJEMPLO', 'POPULAR', 'Restaurants & cafés', 2000)]);
  assert.deepEqual(t, ['REST EJEMPLO (RD$2,000 on POPULAR): restaurants earn 5% with your BHD Mi País card — about RD$100 back.']);
});

test('a LAFISE minimum not reached yet: the tip says how far the month is; reached, the amount back', () => {
  const gas = item('GAS EJEMPLO', 'POPULAR', 'Fuel & vehicle', 1500);
  // v1.1.136 (deliberate): the minimum counts that card's purchases — this one, on POPULAR, isn't LAFISE's
  assert.deepEqual(tips([gas]), ['GAS EJEMPLO (RD$1,500 on POPULAR): gas stations earn 10% with your LAFISE Clásica Mastercard card ' +
    'once the month reaches RD$5,000 there (RD$0 so far).']);
  const month = [gas, item('GAS EJEMPLO', 'LAFISE', 'Fuel & vehicle', 5000, '2026-12-05')];
  assert.match(tips([gas], month)[0], /gas stations earn 10% with your LAFISE Clásica Mastercard card — about RD\$150 back\.$/);
  // last month's spending does not count toward this month's minimum
  assert.match(tips([gas], [gas])[0], /once the month reaches/);
});

test('paid with the best card, or one a promotion of the day paid more: no tip', () => {
  assert.deepEqual(tips([item('REST EJEMPLO', 'BHD', 'Restaurants & cafés', 2000)]), []);
  const promo = { bank: 'POPULAR', rate: 0.2, title: 'Promo', merchants: ['REST EJEMPLO'], categories: [], from: '2026-12-01', until: '2026-12-31', days: [0, 1, 2, 3, 4, 5, 6] };
  const { ctx } = load();
  const active = ctx.activePromotions([promo], '2026-12-13', [LAFISE, BHD, BANESCO, POPULAR]);
  assert.equal(active.length, 1, 'the promotion is running (fixture check)');
  assert.deepEqual(tips([item('REST EJEMPLO', 'POPULAR', 'Restaurants & cafés', 2000)], null, null, [promo]), []);
});

test('less than RD$10 back is not worth a tip; one tip per merchant; Utilities with BANESCO', () => {
  assert.deepEqual(tips([item('REST EJEMPLO', 'POPULAR', 'Restaurants & cafés', 150)]), []);
  const t = tips([item('EDE EJEMPLO', 'POPULAR', 'Utilities', 3000), item('EDE EJEMPLO', 'POPULAR', 'Utilities', 1000)]);
  assert.deepEqual(t, ['EDE EJEMPLO (RD$3,000 on POPULAR): electricity, water, public services earn 7% with your BANESCO Super Cashback card — about RD$210 back.']);
});

test('the daily summary builds its tips from the programs and the month so far', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', '05_dailySummary.gs'), 'utf8');
  assert.match(src, /s\.tips = summaryCardTips\(s\.items, opts\.cards \|\| \[\], rewardRows\.filter\(r => r\.day\.slice\(0, 7\) === dayKey\.slice\(0, 7\)\)/);
});
