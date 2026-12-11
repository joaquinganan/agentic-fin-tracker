'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./harness');

// v1.1.102: the shared list of promotions (data/promotions.json) — BANESCO, BDI and LAFISE, from their sites.
const SHARED = fs.readFileSync(path.join(__dirname, '..', 'data', 'promotions.json'), 'utf8');
const one = over => JSON.stringify({ version: 1, promotions: [Object.assign({ id: 'x', bank: 'BDI', title: 'T', cards: [], categories: [],
  merchants: ['TIENDA EJEMPLO'], rate: 0.2, days: [4], from: '2026-01-01', until: '2026-12-31', min: 500, minPer: 'purchase', cap: 1000 }, over)] });

test('the shared file in the repository: every promotion is read, ids are unique, each says where it came from', () => {
  const { ctx, plain } = load(), r = plain(ctx.parsePromotionJson(SHARED)), raw = JSON.parse(SHARED);
  assert.deepEqual(r.problems, []);
  assert.equal(r.promotions.length, raw.promotions.length);
  assert.equal(new Set(raw.promotions.map(p => p.id)).size, raw.promotions.length);
  raw.promotions.forEach(p => {
    assert.match(p.source, /^https:\/\/(www\.banesco\.com\.do|www\.bdi\.com\.do|www\.lafise\.com)\//, p.id);
    assert.match(p.checked, /^\d{4}-\d{2}-\d{2}$/, p.id);
    assert.ok(['BANESCO', 'BDI', 'LAFISE'].includes(p.bank), p.id);
  });
});

test('the shared file: a bad promotion is named and left out, the rest is read', () => {
  const { ctx, plain } = load(), r = s => plain(ctx.parsePromotionJson(s));
  assert.deepEqual(r('nope').problems, ['the shared list is not valid JSON']);
  assert.deepEqual(r('{"version":2,"promotions":[]}').problems, ['the shared list is not version 1']);
  [[{ bank: 'NOBANK' }, /unknown bank/], [{ rate: 20 }, /rate/], [{ merchants: [] }, /no category or merchant/], [{ categories: ['Food'] }, /unknown category/],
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
  assert.ok(plain(ctx.activePromotions(promos, '2026-12-11', [{ bank: 'BANESCO', name: 'Clásica' }])).some(p => p.title === 'Ikea'));
  assert.deepEqual(plain(ctx.activePromotions(promos, '2026-12-11', [{ bank: 'LAFISE', name: 'Clásica Mastercard' }])).map(p => p.title), ['BM Cargo', 'Sirena', 'Jumbo'], '25% (BM Cargo, Dec 3-12), 25%, 15%');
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
  const today = plain(ctx.promotionSummary(promos, '2026-12-11', '2026-12-10', [], cards)).today;
  assert.deepEqual(today.map(g => g.card), ['LAFISE Clásica Mastercard', 'BDI Visa Clásica']);
  assert.deepEqual(today[0].items, ['25% back · BM Cargo · until Dec 12', '25% back · Sirena · until Dec 13', '15% back · Jumbo · until Dec 13']);
  assert.ok(today.every(g => g.items.every(t => !/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|Thursday|Sunday/.test(t))), JSON.stringify(today));
  JSON.parse(SHARED).promotions.forEach(p => assert.doesNotMatch(p.title, /(days|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?$/, p.id));
});
