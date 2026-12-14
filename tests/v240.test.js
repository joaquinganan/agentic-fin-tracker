'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.140 (requested, screenshot of a monthly email): "Promotions in <month>" still had a box per promotion while the
// daily summary groups them by card and rate (v1.1.135). Now the monthly one uses the same grouping: one box per rate,
// a line per merchant in bold with its days or dates and terms. A line that already says its dates ("Dec 11–13") does
// not repeat "until Dec 13".
const CARDS = [{ bank: 'BDI', rate: 0, name: 'Visa Clásica' }, { bank: 'LAFISE', rate: 0.1, name: 'Clásica Mastercard' }];
const P = (id, bank, o) => Object.assign({ id, bank, title: id, cards: [], categories: [], merchants: [id.toUpperCase()], rate: 0.2,
  days: [], from: '2026-12-01', until: '2026-12-31', min: null, minPer: 'purchase', cap: null, notes: '', source: '', checked: '2026-12-01' }, o);
const LIST = (promotions) => JSON.stringify({ version: 1, banks: { BDI: { published: '2026-12' }, LAFISE: { published: '2026-12' } }, promotions });

function monthly() {
  const { ctx } = load();
  const promos = ctx.parsePromotionJson(LIST([
    P('salones', 'BDI', { days: [2], rate: 0.15, min: 750, cap: 1000 }),
    P('couriers', 'BDI', { days: [3], rate: 0.15, min: 750, cap: 1000 }),
    P('ruta', 'BDI', { days: [4, 5, 6, 0], min: 1000, cap: 2000 }),
    P('cargo', 'LAFISE', { from: '2026-12-03', until: '2026-12-12', rate: 0.25 }),
    P('sirena', 'LAFISE', { from: '2026-12-11', until: '2026-12-13', rate: 0.25 }),
    P('jumbo', 'LAFISE', { from: '2026-12-11', until: '2026-12-13', rate: 0.15 }),
    P('amazon', 'LAFISE', { from: '2026-12-14', until: '2026-12-15' })])).promotions;
  const m = ctx.computeMonthlySummary([new Array(15).fill('h')], { today: new Date(2026, 11, 1, 9), rates: { USD: 60, EUR: 64, COP: 0.015 },
    netIncomeDop: 0, cards: CARDS, promotions: promos });
  return ctx.buildMonthlySummaryEmail(m, {});
}

test('the monthly email groups the month\'s promotions by card and rate, like the daily one', () => {
  const text = monthly().text;
  const block = text.slice(text.indexOf('Promotions in December:'));
  assert.match(block, /^Promotions in December:\n {2}BDI Visa Clásica \(all until Dec 31\):\n {4}20% back\n {6}• ruta · Thu–Sun · min RD\$1,000 · cap RD\$2,000\n {4}15% back\n {6}• salones · Tuesdays · min RD\$750 · cap RD\$1,000\n {6}• couriers · Wednesdays · min RD\$750 · cap RD\$1,000\n/,
    'one heading per rate, highest first; the merchants under it by weekday');
  assert.match(block, /LAFISE Clásica Mastercard:\n {4}25% back\n {6}• cargo · Dec 3–12\n {6}• sirena · Dec 11–13\n {4}20% back\n {6}• amazon · Dec 14–15\n {4}15% back\n {6}• jumbo · Dec 11–13/,
    'dated promotions in date order under their rate');
  assert.doesNotMatch(block, /until Dec 1[235]/, 'the dates already say when each ends');
  assert.doesNotMatch(block, /20% back · /, 'the rate is the heading, not repeated per line');
});

test('the monthly HTML: one box per rate, the merchant in bold', () => {
  const html = monthly().html;
  const section = html.slice(html.indexOf('Promotions in December'));
  assert.match(section, /15% back<\/div><div[^>]*><b>salones<\/b><span[^>]*> &middot; Tuesdays &#183; min RD\$750 &#183; cap RD\$1,000<\/span><\/div><div[^>]*><b>couriers<\/b>/);
  assert.equal((section.match(/% back<\/div>/g) || []).length, 5, 'BDI 20 and 15; LAFISE 25, 20 and 15');
});

test('the daily summary still says "until" on a line whose days do not say the dates', () => {
  const { ctx, plain } = load();
  const p = { bank: 'X', rate: 0.2, title: 'Amazon', merchants: [], categories: [], days: [1], until: '2026-12-15' };
  const q = { bank: 'X', rate: 0.2, title: 'Zara', merchants: [], categories: [], days: [2], until: '2026-12-31' };
  const g = plain(ctx.groupPromotions([{ card: 'C', promo: p, days: 'Mon' }, { card: 'C', promo: q, days: 'Tue' }]));
  assert.deepEqual(g[0].tiers[0].lines.map(l => l.terms), ['Mon · until Dec 15', 'Tue · until Dec 31']);
});
