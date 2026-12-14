'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.101: the Promotions sheet and what the daily summary does with it. Promotions here are invented.
const HEAD = ['Bank', 'Card', 'Category', 'Merchant keyword', '% back', 'Days', 'From', 'Until', 'Cap', 'Notes'];
const ROWS = [HEAD,
  ['BANESCO', '', '', 'TIENDA EJEMPLO', 20, '', '2026-12-01', '2026-12-31', '', 'x'],
  ['BANESCO', '', 'Restaurants & cafés', '', 0.15, 'Thu', '', '', 500, ''],
  ['LAFISE', '', 'Fuel & vehicle', '', 7, 'viernes a domingo', '', '2026-11-30', '', ''],
  ['BHD', '', 'Groceries', '', 10, 'lunes y jueves', '', '', '', ''],
  ['', '', '', '', '', '', '', '', '', ''],
  ['NOBANK', '', 'Groceries', '', 5, '', '', '', '', ''],
  ['BHD', '', 'Groceries', '', 150, '', '', '', '', ''],
  ['BHD', '', '', '', 5, '', '', '', '', ''],
  ['BHD', '', 'Groserías', '', 5, '', '', '', '', ''],
  ['BHD', '', 'Groceries', '', 5, 'someday', '', '', '', ''],
  ['BHD', '', 'Groceries', '', 5, '', '12/01/2026', '', '', '']];
const CARDS = [{ bank: 'BANESCO', rate: 0.01, name: 'SuperCashback' }, { bank: 'LAFISE', rate: 0.01, name: 'Mastercard Clásica' },
  { bank: 'POPULAR', rate: 0, name: 'MileagePlus' }];

test('days: Spanish or English, lists and ranges (across the weekend too); empty is every day', () => {
  const { ctx } = load(), d = t => JSON.parse(JSON.stringify(ctx.parsePromoDays(t)));
  assert.deepEqual(d(''), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(d('Martes'), [2]);
  assert.deepEqual(d('lunes y jueves'), [1, 4]);
  assert.deepEqual(d('Fri-Sun'), [0, 5, 6]);
  assert.deepEqual(d('viernes a domingo'), [0, 5, 6]);
  assert.deepEqual(d('sáb, Mon'), [1, 6]);
  assert.equal(ctx.parsePromoDays('someday'), null);
});

test('rows: the good ones are read, each bad one is named with its row', () => {
  const { ctx, plain } = load(), r = plain(ctx.parsePromotionRows(ROWS));
  assert.deepEqual(r.promotions.map(p => [p.row, p.bank, p.rate, p.days.length]), [[2, 'BANESCO', 0.2, 7], [3, 'BANESCO', 0.15, 1], [4, 'LAFISE', 0.07, 3], [5, 'BHD', 0.1, 2]]);
  assert.deepEqual(r.problems.map(p => p.split(':')[0]), ['row 7', 'row 8', 'row 9', 'row 10', 'row 11', 'row 12']);
  assert.match(r.problems.join('|'), /not one of.*between 0 and 100.*category or a merchant.*"Groserías" is not a category.*days are not read.*yyyy-mm-dd/);
});

test('running on a day: dates, weekday and only your cards (BHD is not one), best first', () => {
  const { ctx, plain } = load(), promos = ctx.parsePromotionRows(ROWS).promotions;
  const on = day => plain(ctx.activePromotions(promos, day, CARDS)).map(p => p.row);
  assert.deepEqual(on('2026-12-10'), [2, 3], 'a Thursday in December');   // 20% first
  assert.deepEqual(on('2026-12-11'), [2], 'Friday: LAFISE ended in November');
  assert.deepEqual(on('2026-11-27'), [4], 'a Friday in November: LAFISE fuel');
  assert.deepEqual(on('2027-01-07'), [3], 'a Thursday after the Banesco store promotion');
  const named = ctx.parsePromotionRows([HEAD, ['LAFISE', 'Visa Gold', 'Groceries', '', 5, '', '', '', '', '']]).promotions;
  assert.deepEqual(plain(ctx.activePromotions(named, '2026-12-10', CARDS)), [], 'a card you do not have');
});

test('the summary: today\'s promotions, and a purchase that a promotion of another card would have paid more for (with its cap)', () => {
  const { ctx, plain } = load(), promos = ctx.parsePromotionRows(ROWS).promotions;
  const items = [{ merchant: 'RESTAURANTE EJEMPLO', bank: 'POPULAR', category: 'Restaurants & cafés', amount: 4000, type: 'Transaction' },
    { merchant: 'TIENDA EJEMPLO CENTRO', bank: 'BANESCO', category: 'Shopping & home', amount: 1000, type: 'Transaction' },
    { merchant: 'OTRA', bank: 'POPULAR', category: 'Groceries', amount: 900, type: 'Transaction' }];
  const r = plain(ctx.promotionSummary(promos, '2026-12-11', '2026-12-10', items, CARDS));
  // v1.1.135 (deliberate): each group also carries its promotions, for the email grouped by rate
  assert.deepEqual(r.today.map(g => ({ card: g.card, items: g.items })), [{ card: 'BANESCO SuperCashback', items: ['20% back · TIENDA EJEMPLO · until Dec 31'] }]);
  assert.equal(r.today[0].promos.length, 1);
  assert.equal(r.tips.length, 1, 'the store was already paid with the promotion\'s card; groceries have no promotion of yours');
  assert.match(r.tips[0].text, /^RESTAURANTE EJEMPLO \(RD\$4,000 on POPULAR\): a promotion gave 15% back with your BANESCO SuperCashback that day — about RD\$500\.$/);
});

test('the email shows them; the sheet is made by the menu, with lists, and Start here names a bad row', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const sheet = h.ctx.openPromotions();
  assert.equal(sheet.getName(), 'Promotions');
  assert.deepEqual(h.plain(sheet.getRange(1, 1, 1, 10).getValues()[0]), h.plain(h.get('PROMOTIONS_HEADERS')));
  assert.equal(h.ctx.openPromotions().getName(), 'Promotions', 'opened again, not made twice');
  ROWS.slice(1, 3).concat([ROWS[8]]).forEach(r => sheet.appendRow(r));
  assert.equal(h.plain(h.ctx.readPromotions(mock.ss)).promotions.length, 2);

  const base = h.ctx.computeDailySummary([new Array(15).fill('h')], { today: h.date(2026, 12, 11), rates: { USD: 60, EUR: 65, COP: 0.015 },
    netIncomeDop: 0, cards: CARDS, promotions: h.ctx.readPromotions(mock.ss).promotions });
  assert.deepEqual(h.plain(base.promotionsToday).map(g => ({ card: g.card, items: g.items })), [{ card: 'BANESCO SuperCashback', items: ['20% back · TIENDA EJEMPLO · until Dec 31'] }]);
  const mail = h.ctx.buildDailySummaryEmail(base, { sections: { cashback: true } });
  // v1.1.135 (deliberate): grouped — the card (and the date they all end), the rate, a line per merchant
  assert.match(mail.text, /Promotions today:\n {2}BANESCO SuperCashback \(all until Dec 31\):\n {4}20% back\n {6}• TIENDA EJEMPLO/);
  assert.match(mail.html, /&#128179; BANESCO SuperCashback/);
  assert.ok(!/Promotions today/.test(h.ctx.buildDailySummaryEmail(base, { sections: { cashback: false } }).text), 'off with the cashback section');
});
