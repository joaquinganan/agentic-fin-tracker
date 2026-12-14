'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.135 (requested, screenshot of the daily email): "Promotions this week" had a box per promotion — BDI's eight in a
// column. Now per card, one box per rate ("20% back") with a line per merchant in bold and its days and terms in grey;
// the same days and terms on one line; the end date once per card when they all share it. Today's promotions and the
// Cards sheet's list follow the same grouping.
const P = (rate, title, days, until, min, cap) => ({ bank: 'X', rate, title, merchants: [], categories: [], days, until, min: min || null,
  minPer: min ? 'purchase' : null, cap: cap || null });
const MON = 1, TUE = 2, WED = 3, THU = 4, FRI = 5, SAT = 6, SUN = 0;
const WEEK = [
  { card: 'LAFISE Clásica Mastercard', promo: P(0.2, 'Amazon', [MON, TUE], '2026-12-15'), days: 'Mon, Tue' },
  { card: 'LAFISE Clásica Mastercard', promo: P(0.2, 'Liquor stores', [FRI, SAT, SUN], '2026-12-20'), days: 'Fri–Sun' },
  { card: 'LAFISE Clásica Mastercard', promo: P(0.2, 'Toy stores', [FRI, SAT, SUN], '2026-12-20'), days: 'Fri–Sun' },
  { card: 'BDI Visa Clásica', promo: P(0.2, 'Ruta restaurants', [THU, FRI, SAT, SUN], '2026-12-31', 1000, 2000), days: 'Thu–Sun' },
  { card: 'BDI Visa Clásica', promo: P(0.2, 'Ruta fast food', [THU, FRI, SAT, SUN], '2026-12-31', 500, 1000), days: 'Thu–Sun' },
  { card: 'BDI Visa Clásica', promo: P(0.15, 'City Market', [THU, FRI, SAT, SUN], '2026-12-31', 1000, 3000), days: 'Thu–Sun' },
  { card: 'BDI Visa Clásica', promo: P(0.15, 'Couriers', [WED], '2026-12-31', 750, 1000), days: 'Wed' },
  { card: 'BDI Visa Clásica', promo: P(0.15, 'Zara', [MON], '2026-12-31', 1500, 3000), days: 'Mon' },
  { card: 'BDI Visa Clásica', promo: P(0.15, 'Beauty salons', [TUE], '2026-12-31', 750, 1000), days: 'Tue' }
];

test('grouped: by card, rate highest first, a line per merchant by its first weekday; same terms on one line', () => {
  const { ctx, plain } = load();
  const g = plain(ctx.groupPromotions(WEEK));
  assert.deepEqual(g.map(x => [x.card, x.until]), [['LAFISE Clásica Mastercard', null], ['BDI Visa Clásica', '2026-12-31']],
    'LAFISE ends on two dates: each line says its own; BDI all on Dec 31: said once');
  assert.deepEqual(g[0].tiers, [{ rate: 0.2, lines: [
    { names: 'Amazon', terms: 'Mon, Tue · until Dec 15' },
    { names: 'Liquor stores, Toy stores', terms: 'Fri–Sun · until Dec 20' }] }]);
  assert.deepEqual(g[1].tiers.map(t => t.rate), [0.2, 0.15]);
  assert.deepEqual(g[1].tiers[1].lines, [
    { names: 'Zara', terms: 'Mon · min RD$1,500 · cap RD$3,000' },
    { names: 'Beauty salons', terms: 'Tue · min RD$750 · cap RD$1,000' },
    { names: 'Couriers', terms: 'Wed · min RD$750 · cap RD$1,000' },
    { names: 'City Market', terms: 'Thu–Sun · min RD$1,000 · cap RD$3,000' }], 'Monday first; Sunday-ending runs by their first day');
  assert.equal(g[1].tiers[0].lines.length, 2, 'different minimums: two lines');
  assert.deepEqual(plain(ctx.groupPromotions([WEEK[5], WEEK[3]]))[0].tiers.map(t => t.rate), [0.2, 0.15], 'the 15% given first: still after the 20%');
});

test('the email: one box per rate, the merchant in bold, the card\'s end date once', () => {
  const { ctx } = load();
  const html = ctx.ekPromotionGroups(ctx.groupPromotions(WEEK));
  assert.equal((html.match(/border-left:4px solid/g) || []).length, 3, 'LAFISE 20% · BDI 20% · BDI 15% (it was 9 boxes)');
  assert.match(html, /<b>Liquor stores, Toy stores<\/b><span[^>]*> &middot; Fri–Sun · until Dec 20<\/span>/);
  assert.match(html, /BDI Visa Clásica<span[^>]*> &middot; all until Dec 31<\/span>/);
  assert.match(html, /15% back<\/div>/);
  assert.ok(!/until Dec 31/.test(html.replace(/all until Dec 31/g, '')), 'BDI\'s date only in its header');
  const text = ctx.promotionGroupsText(ctx.groupPromotions(WEEK)).join('\n');
  assert.match(text, /^ {2}BDI Visa Clásica \(all until Dec 31\):\n {4}20% back\n {6}• Ruta restaurants · Thu–Sun · min RD\$1,000 · cap RD\$2,000/m);
});

test('the Monday email uses it; with a week of promotions it is far shorter', () => {
  const { ctx } = load();
  const base = { day: new Date(2026, 11, 14, 12), spent: 0, purchases: 0, received: 0, receivedCategories: [], items: [], openTransfers: [],
    mtdOpenCount: 0, recommendations: [], tips: [], last7: [], mtdTop: [], typicalDay: null, historyDays: 0, sporadic: [], mtdPct: null,
    dayOfMonth: 14, daysInMonth: 31, elapsedPct: 0.45, mtd: 0, projected: 0, weekPromotions: WEEK };
  const mail = ctx.buildDailySummaryEmail(base, { sections: { cashback: true } });
  assert.match(mail.text, /Promotions this week:\n {2}LAFISE Clásica Mastercard:\n {4}20% back\n {6}• Amazon · Mon, Tue · until Dec 15/);
  const block = mail.text.split('Promotions this week:')[1].split('\n\n')[0];
  assert.equal((block.match(/• /g) || []).length, 8, 'eight lines for nine promotions (two share their terms)');
});

test('today\'s promotions are grouped the same way (each card\'s promotions travel with it)', () => {
  const { ctx } = load();
  const base = { day: new Date(2026, 11, 14, 12), spent: 0, purchases: 0, received: 0, receivedCategories: [], items: [], openTransfers: [],
    mtdOpenCount: 0, recommendations: [], tips: [], last7: [], mtdTop: [], typicalDay: null, historyDays: 0, sporadic: [], mtdPct: null,
    dayOfMonth: 14, daysInMonth: 31, elapsedPct: 0.45, mtd: 0, projected: 0,
    promotionsToday: [{ card: 'BDI Visa Clásica', items: ['x', 'y'], promos: [P(0.15, 'Zara', [MON], '2026-12-31', 1500, 3000), P(0.15, 'Anthony\'s', [MON], '2026-12-31', 1000, 3500)] }] };
  const mail = ctx.buildDailySummaryEmail(base, { sections: { cashback: true } });
  assert.match(mail.text, /Promotions today:\n {2}BDI Visa Clásica \(all until Dec 31\):\n {4}15% back\n {6}• Zara · min RD\$1,500 · cap RD\$3,000\n {6}• Anthony's · min RD\$1,000 · cap RD\$3,500/);
});

test('the Cards sheet\'s list: by card, rate and weekday; the card and the rate only on their group\'s first row', () => {
  const { ctx, plain } = load();
  const promos = [
    Object.assign(P(0.15, 'Zara', [MON], '2026-12-31', 1500, 3000), { bank: 'BDI', id: 'a', from: '2026-12-01' }),
    Object.assign(P(0.2, 'Ruta', [THU, FRI, SAT, SUN], '2026-12-31', 1000, 2000), { bank: 'BDI', id: 'b', from: '2026-12-01' }),
    Object.assign(P(0.15, 'Couriers', [WED], '2026-12-31', 750, 1000), { bank: 'BDI', id: 'c', from: '2026-12-01' })];
  const rows = plain(ctx.dashboardPromotionRows(promos, '2026-12-14', [{ bank: 'BDI', name: 'Visa Clásica', rate: 0 }], {}));
  assert.deepEqual(rows.map(r => [r[0], r[1], r[2]]), [['BDI Visa Clásica', 'Ruta', 0.2], ['', 'Zara', 0.15], ['', 'Couriers', '']]);
});
