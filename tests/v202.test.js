'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./harness');

// v1.1.102: the shared list of promotions (data/promotions.json) — BANESCO, BDI and LAFISE, from their sites.
// v1.1.189: LIVE changes every week, so it is only checked for being valid. What the tracker does with a list is tried on SHARED, a
// copy that never changes (the list of Dec 23, 2026): with the live one, removing an expired promotion broke these tests.
const LIVE = fs.readFileSync(path.join(__dirname, '..', 'data', 'promotions.json'), 'utf8');
const SHARED = fs.readFileSync(path.join(__dirname, 'fixtures', 'promotions_2026-12.json'), 'utf8');
const one = over => JSON.stringify({ version: 1, promotions: [Object.assign({ id: 'x', bank: 'BDI', title: 'T', cards: [], categories: [],
  merchants: ['TIENDA EJEMPLO'], rate: 0.2, days: [4], from: '2026-01-01', until: '2026-12-31', min: 500, minPer: 'purchase', cap: 1000 }, over)] });

test('the shared file in the repository: every promotion is read, ids are unique, each says where it came from', () => {
  const { ctx, plain } = load(), r = plain(ctx.parsePromotionJson(LIVE)), raw = JSON.parse(LIVE);
  assert.deepEqual(r.problems, []);
  assert.equal(r.promotions.length, raw.promotions.length);
  assert.equal(new Set(raw.promotions.map(p => p.id)).size, raw.promotions.length);
  raw.promotions.forEach(p => {
    assert.match(p.source, /^https:\/\/(www\.banesco\.com\.do|www\.bdi\.com\.do|www\.lafise\.com)\//, p.id);
    assert.match(p.checked, /^\d{4}-\d{2}-\d{2}$/, p.id);
    assert.ok(['BANESCO', 'BDI', 'LAFISE'].includes(p.bank), p.id);
    // v1.1.190: a courier's name may not say so; its category does (tools/promotions-update.md)
    if (p.merchants.includes('COURIER')) assert.ok((p.alsoCategories || []).concat(p.categories).includes('Couriers & shipping'), p.id + ': add the category Couriers & shipping');
    assert.doesNotMatch(p.title, /(days|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?$/, p.id + ': the title says what, not when');
  });
});

test('the shared file: a bad promotion is named and left out, the rest is read', () => {
  const { ctx, plain } = load(), r = s => plain(ctx.parsePromotionJson(s));
  assert.deepEqual(r('nope').problems, ['the shared list is not valid JSON']);
  assert.deepEqual(r('{"version":2,"promotions":[]}').problems, ['the shared list is not version 1']);
  [[{ bank: 'NOBANK' }, /unknown bank/], [{ rate: 20 }, /rate/], [{ merchants: [] }, /no category or merchant/], [{ merchants: [], categories: ['Food'] }, /unknown category/],   // v1.1.190: with a merchant, it is read without it
    [{ days: [7] }, /days/], [{ until: null }, /until is required/], [{ cards: 'Visa' }, /must be lists/]].forEach(([over, why]) => {
    const x = r(one(over));
    assert.equal(x.promotions.length, 0);
    assert.match(x.problems[0], why);
  });
  assert.deepEqual(r(one({ days: [] })).promotions[0].days, [0, 1, 2, 3, 4, 5, 6], 'no days: every day');
});

test('cards: BANESCO\'s Clásica/Gold/Platinum/Black promotions skip a Super Cashback; BDI\'s, for any Visa BDI, reach a Clásica', () => {
  const { ctx, plain } = load(), promos = ctx.parsePromotionJson(SHARED).promotions;
  const mine = [{ bank: 'BANESCO', rate: 0.07, name: 'Super Cashback' }, { bank: 'BDI', rate: 0, name: 'Visa Clásica' }];
  const banks = day => [...new Set(plain(ctx.activePromotions(promos, day, mine)).map(p => p.bank))];
  assert.deepEqual(banks('2026-12-11'), ['BDI'], 'a Friday: BANESCO has MBS, Ikea and gas — none for a Super Cashback');
  assert.ok(plain(ctx.activePromotions(promos, '2026-12-14', [{ bank: 'BANESCO', name: 'Clásica' }])).some(p => p.title === 'Ferreterías Ochoa'));
  assert.deepEqual(plain(ctx.activePromotions(promos, '2026-12-18', [{ bank: 'LAFISE', name: 'Clásica Mastercard' }])).map(p => p.title), ['Liquor stores', 'Toy stores'], '20% each, Dec 18-20');
});

test('the tip: a purchase that a promotion of another card covers, if it reaches a minimum per purchase', () => {
  const { ctx, plain } = load(), promos = ctx.parsePromotionJson(one()).promotions, cards = [{ bank: 'BDI', rate: 0, name: 'Visa Clásica' }];
  const tip = amount => plain(ctx.promotionSummary(promos, '2026-12-11', '2026-12-10', [{ merchant: 'TIENDA EJEMPLO CENTRO', bank: 'LAFISE',
    category: 'Shopping & home', amount, type: 'Transaction' }], cards)).tips;
  assert.equal(tip(499).length, 0, 'below RD$500 a purchase');
  assert.match(tip(600)[0].text, /20% back with your BDI Visa Clásica that day — about RD\$120\./);
  assert.match(plain(ctx.promotionSummary(promos, '2026-12-10', '2026-12-09', [], cards)).today[0].items[0], /^20% back · T · until Dec 31 · min RD\$500 a purchase · cap RD\$1,000$/);
});

test('fetching: one request; another status, bad JSON or a network error leave the shared list out, never the summary', () => {
  const calls = [];
  const fetchWith = answer => load({ services: { UrlFetchApp: { fetch: (url, o) => { calls.push([url, o.muteHttpExceptions]);
    if (answer instanceof Error) throw answer; return { getResponseCode: () => answer.code, getContentText: () => answer.body }; } } } });
  let h = fetchWith({ code: 200, body: SHARED });
  assert.equal(h.ctx.fetchSharedPromotions().length, JSON.parse(SHARED).promotions.length);
  assert.deepEqual(calls[0], [h.get('PROMOTIONS_URL'), true]);
  assert.match(h.get('PROMOTIONS_URL'), /^https:\/\/raw\.githubusercontent\.com\/.+\/main\/data\/promotions\.json$/);
  for (const answer of [{ code: 404, body: SHARED }, { code: 200, body: 'nope' }, new Error('DNS error: https://example.com/secret')]) {
    h = fetchWith(answer);
    assert.deepEqual(h.plain(h.ctx.fetchSharedPromotions()), []);
    assert.ok(h.logs.some(l => /^Promotions: /.test(l)) && h.logs.every(l => !/https?:/.test(l)), 'logged, without a URL');
  }
});

test('both sources: the rows typed in the Promotions sheet and the shared list', () => {
  const { makeServices } = require('./sheets_mock');
  const mock = makeServices({ ui: true });
  mock.services.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => one() }) };
  const h = load({ services: mock.services });
  h.ctx.openPromotions().appendRow(['LAFISE', '', 'Groceries', '', 10, '', '', '', '', '']);
  assert.deepEqual(h.plain(h.ctx.allPromotions(mock.ss)).map(p => [p.bank, p.title]), [['LAFISE', 'Groceries'], ['BDI', 'T']]);
});

test('v1.1.103: today\'s promotions grouped by card, best first, no days of the week; titles say what, not when', () => {
  const { ctx, plain } = load(), promos = ctx.parsePromotionJson(SHARED).promotions;
  const cards = [{ bank: 'BDI', rate: 0, name: 'Visa Clásica' }, { bank: 'LAFISE', rate: 0.01, name: 'Clásica Mastercard' }];
  const today = plain(ctx.promotionSummary(promos, '2026-12-18', '2026-12-17', [], cards)).today;
  assert.deepEqual(today.map(g => g.card), ['BDI Visa Clásica', 'LAFISE Clásica Mastercard']);
  assert.deepEqual(today[1].items, ['20% back · Liquor stores · until Dec 20', '20% back · Toy stores · until Dec 20']);
  assert.ok(today.every(g => g.items.every(t => !/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|Thursday|Sunday/.test(t))), JSON.stringify(today));
  JSON.parse(SHARED).promotions.forEach(p => assert.doesNotMatch(p.title, /(days|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?$/, p.id));
});
