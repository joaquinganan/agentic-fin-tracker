'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.141 (requested, screenshot of the monthly email; all amounts invented):
//  - the calendar: one big day left every other day in the lightest shade → the darkest shade starts at the 90th
//    percentile; under it, the day-to-day pace against the usual and the highest days with what weighed most;
//  - a category at 2× (or ½) the month before says "was RD$… in <month>" (it said "+900%");
//  - "94 purchase(s)", "3 month(s)" → real plurals;
//  - the share of net income was said three times and "vs. <month>" twice: the chip goes, the tile shows the cashback.
const RATES = { USD: 60, EUR: 64, COP: 0.015 };
function rowsFor(list) {
  return [new Array(14).fill('h')].concat(list.map(o => {
    const r = new Array(14).fill('');
    r[0] = o.date; r[1] = o.bank || 'LAFISE'; r[2] = o.merchant || 'COLMADO'; r[3] = o.amount; r[4] = 'DOP';
    r[5] = o.category || 'Groceries'; r[11] = o.type || 'Transaction';
    return r;
  }));
}
const CARD = { bank: 'LAFISE', product: 'SOME_OTHER_CARD', rate: 0.02, name: 'Test' };   // not a known program: 2% on everything

function data(h) {
  const list = [];
  for (const [mo, last, each] of [[8, 31, 400], [9, 30, 400], [10, 31, 400]]) {   // Aug–Oct: RD$400 a day
    for (let d = 1; d <= last; d++) list.push({ date: h.date(2026, mo, d), amount: each });
    list.push({ date: h.date(2026, mo, 3), merchant: 'HOME STORE', amount: 1000, category: 'Shopping & home' });
  }
  for (let d = 1; d <= 30; d++) list.push({ date: h.date(2026, 11, d), amount: d % 2 ? 300 : 600 });   // November
  list.push({ date: h.date(2026, 11, 30), merchant: 'BIG TV STORE', amount: 30000, category: 'Shopping & home' });
  list.push({ date: h.date(2026, 11, 12), merchant: 'FERRETERIA', amount: 4000, category: 'Shopping & home' });
  list.push({ date: h.date(2026, 11, 20), merchant: 'SUPERMERCADO', amount: 3000 });
  list.push({ date: h.date(2026, 11, 2), merchant: 'LANDLORD', amount: 25000, category: 'Rent & housing', type: 'Transfer' });
  return rowsFor(list);
}
function summary(extra) {
  const h = load();
  const m = h.ctx.computeMonthlySummary(data(h), Object.assign({ today: h.date(2026, 12, 14, 9), month: h.date(2026, 11, 15),
    rates: RATES, netIncomeDop: 150000, cards: [CARD], promotions: [] }, extra || {}));
  return { h, m, mail: h.ctx.buildMonthlySummaryEmail(m, {}) };
}

test('the calendar\'s darkest shade starts at the 90th percentile: one big day no longer flattens the rest', () => {
  const { h } = summary();
  const byDay = [0].concat(Array.from({ length: 30 }, (_, i) => (i % 2 ? 600 : 300)));
  byDay[30] = 30600;
  assert.equal(h.ctx.calendarHeatTop(byDay), 600, 'not 30,600');
  const html = h.ctx.ekCalendar(h.date(2026, 11, 1), byDay);
  const shades = (html.match(/background:(#[0-9A-Fa-f]{6})[^>]*>\d+<\/td>/g) || []).map(x => x.slice(11, 18));
  assert.equal(shades.length, 30);
  assert.ok(new Set(shades).size >= 2 && shades[1] !== shades[0], 'a RD$600 day is darker than a RD$300 day');
  assert.equal(shades[1], shades[29], 'RD$600 and the big day both get the darkest shade');
  assert.equal(h.ctx.calendarHeatTop([0, 0, 0]), 1, 'an empty month');
});

test('under the calendar: the day-to-day pace against the usual, and the 3 highest days with what weighed most', () => {
  const { h, m, mail } = summary();
  const p = h.plain(m);
  const dayToDay = 15 * 300 + 15 * 600 + 30000 + 4000 + 3000;
  assert.equal(Math.round(p.perDay), Math.round(dayToDay / 30), 'rent left out, over the month\'s 30 days');
  assert.equal(Math.round(p.usualPerDay), Math.round((92 * 400 + 3000) / 92), 'the usual months over their own days');
  assert.deepEqual(p.topDays.map(x => [x.day, x.amount, x.merchant, x.merchantAmount]),
    [[30, 30600, 'BIG TV STORE', 30000], [12, 4600, 'FERRETERIA', 4000], [20, 3600, 'SUPERMERCADO', 3000]]);
  assert.match(mail.text, /Day-to-day: RD\$1,683 a day · usual RD\$433 \(\+289%\)/);
  assert.match(mail.text, /Highest days:\n {2}• Nov 30: RD\$30,600 — BIG TV STORE RD\$30,000\n {2}• Nov 12: RD\$4,600 — FERRETERIA RD\$4,000/);
  assert.match(mail.text, /\n\nCategories:\n {2}• Shopping & home: RD\$34,000/, 'the categories under their own heading in the text');
  assert.match(mail.html, /Highest days:<br>Nov 30: RD\$30,600 &#8212; BIG TV STORE RD\$30,000<br>/);
});

test('a category at 2× the month before says what it was; a smaller change keeps the percentage', () => {
  const { mail } = summary();
  assert.match(mail.html, /Shopping &amp; home[\s\S]*?was RD\$1,000 in October/);
  assert.doesNotMatch(mail.html, /\+3[0-9]{3}% vs\. October/);
  assert.match(mail.html, /Groceries[\s\S]*?[+−-]\d+% vs\. October/, 'Groceries changed less than 2×: a percentage');
});

test('the cashback tile replaces "vs. <month>"; the net-income chip is gone (the tiles and the bar say it)', () => {
  const { m, mail } = summary();
  const earned = Math.round((15 * 300 + 15 * 600 + 30000 + 4000 + 3000) * 0.02);
  assert.equal(Math.round(m.cashbackEarned), earned, '2% of every card purchase; the rent transfer earns nothing');
  assert.match(mail.html, />Cashback<\/div>/);
  assert.doesNotMatch(mail.html, />vs\. October<\/div>/, 'no "vs. October" tile');
  assert.equal((mail.html.match(/of net income<\/span>/g) || []).length, 0, 'no net-income chip');
  assert.match(mail.html, /vs\. October<\/span>/, 'the vs. chip stays (the tile is gone)');
  // v1.1.142 (requested): the amount earned in green even with some missed (orange read as bad news)
  const both = summary({ cards: [CARD, { bank: 'BHD', product: 'ANOTHER', rate: 0.05 }] });   // 5% on BHD: some cashback missed
  assert.ok(both.m.missed.total >= 50);
  assert.match(both.mail.html, /&#8776; RD\$[\d.,]+K? missed/);
  assert.match(both.mail.html, new RegExp('>Cashback</div><div style="[^"]*color:' + both.h.ctx.ekTone('good').fg + ';'));
  const none = summary({ cards: [] }).mail.html;
  assert.match(none, /set your cards in the wizard/);
});

test('cashback earned: a promotion\'s cap applies; the cards used, not the best', () => {
  const { h } = summary();
  const rows = [{ day: '2026-11-03', bank: 'LAFISE', merchant: 'UBER RIDES', category: 'Ride apps & taxis', amount: 2000, type: 'Transaction' },
    { day: '2026-11-04', bank: 'LAFISE', merchant: 'UBER RIDES', category: 'Ride apps & taxis', amount: 2000, type: 'Transaction' },
    { day: '2026-11-05', bank: 'BHD', merchant: 'COLMADO', category: 'Groceries', amount: 1000, type: 'Transaction' }];
  const promo = { id: 'p', bank: 'LAFISE', rate: 0.2, merchants: ['UBER'], categories: [], days: [], from: '2026-11-01', until: '2026-11-30',
    cards: [], cap: 500, min: null, minPer: 'purchase' };
  const r = h.ctx.missedCashback(rows, [CARD, { bank: 'BHD', product: 'ANOTHER', rate: 0.01 }], h.ctx.parsePromotionJson(JSON.stringify(
    { version: 1, banks: {}, promotions: [promo] })).promotions);
  assert.equal(Math.round(r.earned), 500 + 10, 'Uber: 20% of 4,000 = 800, capped at 500; the BHD purchase 1%');
});

test('plurals: "1 purchase", "2 months"', () => {
  const { h } = summary();
  assert.equal(h.ctx.summaryCount(1, 'purchase'), '1 purchase');
  assert.equal(h.ctx.summaryCount(94, 'purchase'), '94 purchases');
  const { mail } = summary();
  assert.doesNotMatch(mail.text + mail.html, /\(s\)/);
  assert.match(mail.html, /avg\. of 3 months/);
});
