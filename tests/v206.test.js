'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.106: promotions by month — banks publish a month's at a time; the shared list says which month each bank last
// published; the daily summary says once when a new month arrives; the monthly one lists the month that starts.
const P = (id, bank, extra) => Object.assign({ id: id, bank: bank, title: id, cards: [], categories: [], merchants: ['X ' + id.toUpperCase()],
  rate: 0.2, days: [], from: '2026-12-01', until: '2026-12-31' }, extra || {});
const LIST = (promotions, banks) => JSON.stringify({ version: 1, banks: banks || {}, promotions: promotions });
const CARDS = [{ bank: 'LAFISE', rate: 0.1, name: 'Clásica Mastercard' }, { bank: 'BDI', rate: 0, name: 'Visa Clásica' }];

test('when a promotion runs: its days all month, or its dates in the window', () => {
  const { ctx } = load();
  const w = (p, from, to) => ctx.promoWhen(ctx.parsePromotionJson(LIST([P('a', 'BDI', p)])).promotions[0], from || '2026-12-01', to || '2026-12-31');
  assert.equal(w({ days: [1] }), 'Mondays');
  assert.equal(w({ days: [4, 5, 6, 0] }), 'Thu–Sun');
  assert.equal(w({ days: [] }), 'every day');
  assert.equal(w({ days: [2, 4] }), 'Tue, Thu');
  assert.equal(w({ from: '2026-12-11', until: '2026-12-13' }), 'Dec 11–13');
  assert.equal(w({ from: '2026-12-01', until: '2026-12-01' }), 'Dec 1');
  assert.equal(w({ from: '2026-12-23', until: '2026-12-30', days: [3] }), 'Dec 23–30, Wed');
  assert.equal(w({ from: '2026-12-28', until: '2027-01-05' }, '2026-12-11', '2027-01-31'), 'Dec 28–Jan 5');
});

test('the shared list says which month each bank last published; a bad entry is left out', () => {
  const { ctx, plain } = load();
  const banks = plain(ctx.parsePromotionJson(LIST([], { BANESCO: { published: '2027-01', checked: '2026-12-28' }, NOBANK: { published: '2027-01' },
    BDI: { published: 'January' } })).banks);
  assert.deepEqual(banks, { BANESCO: { published: '2027-01', checked: '2026-12-28' } });
  assert.deepEqual(plain(ctx.parsePromotionJson(LIST([])).banks), {});
});

test('a new month is said once; the first time, nothing (it isn\'t news); an older month never', () => {
  const { ctx, plain } = load();
  const banks = { BANESCO: { published: '2027-01' }, LAFISE: { published: '2026-12' }, BDI: { published: '2026-11' } };
  assert.deepEqual(plain(ctx.newlyPublished(banks, {}, '2026-12-28')), [], 'nothing seen yet');
  assert.deepEqual(plain(ctx.newlyPublished(banks, { BANESCO: '2026-12', LAFISE: '2026-12', BDI: '2026-10' }, '2026-12-28')),
    [{ bank: 'BANESCO', month: '2027-01' }], 'BDI\'s November is past');
  const promos = ctx.parsePromotionJson(LIST([P('a', 'BANESCO', { from: '2027-01-02', until: '2027-01-04' })])).promotions;
  assert.deepEqual(plain(ctx.publicationNotes([{ bank: 'BANESCO', month: '2027-01' }], promos, [{ bank: 'BANESCO', name: 'Clásica' }])).map(x => x.text),
    ['BANESCO published its January promotions: 1 for your cards — they are on the Dashboard.']);
  assert.match(plain(ctx.publicationNotes([{ bank: 'BANESCO', month: '2027-01' }], promos, CARDS))[0].text, /none for your cards/);
});

test('remembered after the summary is sent; a later run doesn\'t say it again', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  h.ctx.rememberPublished({ BANESCO: { published: '2026-12' } });
  h.ctx.rememberPublished({ BANESCO: { published: '2027-01' }, LAFISE: { published: '2026-12' } });
  h.ctx.rememberPublished({ BANESCO: { published: '2026-11' } });
  assert.deepEqual(h.plain(h.ctx.readPublishedSeen()), { BANESCO: '2027-01', LAFISE: '2026-12' });
});

test('the Dashboard\'s rows: from today to the end of this month — or of the next, once a bank published it', () => {
  const { ctx, plain } = load();
  const promos = ctx.parsePromotionJson(LIST([P('dic', 'LAFISE', { from: '2026-12-26', until: '2026-12-27' }), P('ene', 'LAFISE', { from: '2027-01-08', until: '2027-01-10' }),
    P('old', 'LAFISE', { from: '2026-12-01', until: '2026-12-05' }), P('bdi', 'BDI', { days: [4, 5, 6, 0], from: '2026-01-01', until: '2027-12-31' })])).promotions;
  const rows = banks => plain(ctx.dashboardPromotionRows(promos, '2026-12-20', CARDS, banks)).map(r => [r[1], r[3]]);
  assert.deepEqual(rows({}), [['bdi', 'Thu–Sun'], ['dic', 'Dec 26–27']], 'past ones gone; January not published');
  assert.deepEqual(rows({ LAFISE: { published: '2027-01' } }), [['bdi', 'Thu–Sun'], ['dic', 'Dec 26–27'], ['ene', 'Jan 8–10']]);
  assert.deepEqual(plain(ctx.dashboardPromotionRows([], '2026-12-20', CARDS, {})), [['No promotion of your cards this month', '', '', '', '']]);
});

test('the monthly email of December 1 lists December\'s promotions of your cards, by card, with when', () => {
  const { ctx, plain } = load();
  const promos = ctx.parsePromotionJson(LIST([P('ruta', 'BDI', { days: [4, 5, 6, 0], from: '2026-01-01', until: '2026-12-31' }),
    P('sirena', 'LAFISE', { from: '2026-12-11', until: '2026-12-13', rate: 0.25 }), P('enero', 'LAFISE', { from: '2027-01-02', until: '2027-01-04' })])).promotions;
  const m = ctx.computeMonthlySummary([new Array(15).fill('h')], { today: new Date(2026, 11, 1, 9), rates: { USD: 60, EUR: 64, COP: 0.015 },
    netIncomeDop: 0, cards: CARDS, promotions: promos });
  assert.deepEqual(plain(m.monthPromotions).map(x => [x.promo.title, x.when]), [['ruta', 'Thu–Sun'], ['sirena', 'Dec 11–13']]);
  // v1.1.140: grouped by card and rate, like the daily summary (was one line per promotion with its rate)
  assert.match(ctx.buildMonthlySummaryEmail(m, {}).text,
    /Promotions in December:\n {2}BDI Visa Clásica \(all until Dec 31\):\n {4}20% back\n {6}• ruta · Thu–Sun\n {2}LAFISE Clásica Mastercard \(all until Dec 13\):\n {4}25% back\n {6}• sirena · Dec 11–13/);
});

test('the daily summary: "New promotions published" once; the shared list is fetched once per run', () => {
  const mock = makeServices();
  let calls = 0;
  mock.services.UrlFetchApp = { fetch: () => { calls++; return { getResponseCode: () => 200,
    getContentText: () => LIST([P('a', 'LAFISE', { from: '2027-01-02', until: '2027-01-04' })], { LAFISE: { published: '2027-01' } }) }; } };
  const h = load({ services: mock.services });
  assert.equal(h.ctx.fetchSharedList().promotions.length, 1);
  assert.equal(h.ctx.fetchSharedList().banks.LAFISE.published, '2027-01');
  assert.equal(calls, 1);
  const s = h.ctx.computeDailySummary([new Array(15).fill('h')], { today: h.date(2026, 12, 28), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0,
    cards: CARDS, promotions: h.ctx.fetchSharedList().promotions, sharedBanks: h.ctx.fetchSharedList().banks, publishedSeen: { LAFISE: '2026-12' } });
  assert.match(h.ctx.buildDailySummaryEmail(s, {}).text, /New promotions published:\n {2}• LAFISE published its January promotions: 1 for your cards/);
  const again = h.ctx.computeDailySummary([new Array(15).fill('h')], { today: h.date(2026, 12, 29), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0,
    cards: CARDS, promotions: [], sharedBanks: { LAFISE: { published: '2027-01' } }, publishedSeen: { LAFISE: '2027-01' } });
  assert.deepEqual(h.plain(again.publications), []);
});
