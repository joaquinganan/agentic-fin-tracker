'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.145 (requested, screenshot of the daily email; amounts invented):
//  - "3 purchase(s)" → "3 purchases";
//  - the typical day was said three times (a chip, a line, a tile): one chip, "+35% vs. a typical day (RD$1,000) · not unusual";
//  - the freed tile shows the month's cashback so far (earned, and what the best card would have added);
//  - "This month" compares with the month before at the same day ("Nov 1–13: RD$…") — the share of net income is in the bar.
const RATES = { USD: 60, EUR: 64, COP: 0.015 };
const CARD = { bank: 'LAFISE', product: 'SOME_OTHER_CARD', rate: 0.02, name: 'Test' };   // not a known program: 2% on everything
function rowsFor(h, list) {
  return [new Array(14).fill('h')].concat(list.map(o => {
    const r = new Array(14).fill('');
    r[0] = o.date; r[1] = o.bank || 'LAFISE'; r[2] = o.merchant || 'COLMADO'; r[3] = o.amount; r[4] = 'DOP';
    r[5] = o.category || 'Groceries'; r[11] = o.type || 'Transaction';
    return r;
  }));
}
function data(h) {
  const list = [];
  // RD$600 and RD$1,400 on alternate days: a typical day of RD$1,000, its highest days RD$1,400
  for (let d = 1; d <= 30; d++) list.push({ date: h.date(2026, 11, d), amount: d % 2 ? 600 : 1400 });
  for (let d = 1; d <= 12; d++) list.push({ date: h.date(2026, 12, d), amount: d % 2 ? 600 : 1400 });
  list.push({ date: h.date(2026, 12, 13), merchant: 'CAFE EJEMPLO', amount: 800, category: 'Restaurants & cafés' });
  list.push({ date: h.date(2026, 12, 13), merchant: 'CINE EJEMPLO', amount: 550, category: 'Leisure & going out' });
  return rowsFor(h, list);
}
function daily(cards) {
  const h = load();
  const s = h.ctx.computeDailySummary(data(h), { today: h.date(2026, 12, 14, 7), rates: RATES, netIncomeDop: 100000, cards: cards, promotions: [] });
  return { h, s, mail: h.ctx.buildDailySummaryEmail(s, {}) };
}

test('one chip says the comparison and its verdict; no separate line', () => {
  const { s, mail } = daily([CARD]);
  assert.equal(Math.round(s.vsTypical * 100), 35);
  assert.match(mail.html, />\+35% vs\. a typical day \(RD\$1,000\) &#183; not unusual</);
  assert.doesNotMatch(mail.html, /Above a typical day/);
  assert.equal((mail.html.match(/vs\. a typical day/g) || []).length, 1, 'said once');
  assert.match(mail.text, /^Yesterday \(Sunday 13 December 2026\): RD\$1,350 · 2 purchases · \+35% vs\. a typical day \(RD\$1,000\) · not unusual$/m);
});

test('plurals: "1 purchase", "2 purchases"', () => {
  const { mail } = daily([CARD]);
  assert.match(mail.html, /Spent yesterday &#183; 2 purchases</);
  assert.doesNotMatch(mail.html + mail.text, /purchase\(s\)/);
});

test('"This month" against the month before at the same day; the cashback so far in the third tile', () => {
  const { s, mail } = daily([CARD]);
  assert.equal(s.prevMtd, 7 * 600 + 6 * 1400, 'Nov 1–13');
  assert.equal(Math.round(s.cashbackEarned), Math.round((12000 + 1350) * 0.02));
  assert.match(mail.html, />Nov 1&#8211;13: RD\$13K</);
  assert.match(mail.html, />Cashback \(est\.\)<\/div>/);
  assert.doesNotMatch(mail.html, />Typical day<\/div>/);
  assert.match(mail.text, /This month so far: RD\$13,350 \(13% of net income\) · Nov 1–13: RD\$12,600\nCashback this month \(estimated\): RD\$267/);
});

test('without cards the third tile stays the typical day; without last month, the share of net income', () => {
  const h = load();
  const list = [];
  for (let d = 1; d <= 13; d++) list.push({ date: h.date(2026, 12, d), amount: 1000 });
  const s = h.ctx.computeDailySummary(rowsFor(h, list), { today: h.date(2026, 12, 14, 7), rates: RATES, netIncomeDop: 100000, cards: [] });
  const html = h.ctx.buildDailySummaryEmail(s, {}).html;
  assert.match(html, />Typical day<\/div>/);
  assert.match(html, />13% of net income</);
});
