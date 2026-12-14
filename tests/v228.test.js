'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.128 (reported, screenshot): "Card rewards this cycle" said "RD$… more by Dec 14" for a LAFISE card that closes on
// the 14th. The banks compute the base cashback — its minimums and caps — on the whole previous calendar month, not on
// the billing cycle: the progress counts from the 1st of the month and runs to its last day, whatever the statement day.
const LAFISE = { bank: 'LAFISE', name: 'Clásica Mastercard', rate: 0.1, product: 'LAFISE_CLASICA', closeDay: 14, dueDay: 7 };
const row = (day, merchant, category, amount) => ({ day, bank: 'LAFISE', merchant, category, amount, type: 'Transaction' });

test('a card that closes on the 14th: the month counts from the 1st, and the deadline is the month\'s last day', () => {
  const { ctx, plain } = load();
  // Nov 20 is in the cycle that closes Dec 14, but in November: it doesn't count toward December's minimum
  const rows = [row('2026-11-20', 'GYM EJEMPLO', 'Gym', 1000), row('2026-12-02', 'GYM EJEMPLO', 'Gym', 1180)];
  const p = plain(ctx.cycleProgress(rows, [LAFISE], '2026-12-13'));
  assert.equal(p.length, 1);
  assert.equal(p[0].text, 'LAFISE Clásica Mastercard · Gyms: RD$1,180 of RD$1,500 this month. RD$320 more by Dec 31 and it all ' +
    'earns 10% (at least RD$150 back); below it, nothing.');
  assert.equal(p[0].short, 'Gyms: RD$1,180 of RD$1,500 · RD$320 more by Dec 31');
});

test('past the statement day the month goes on: Dec 16 still adds to the Dec 2 purchase', () => {
  const { ctx, plain } = load();
  const rows = [row('2026-12-02', 'GYM EJEMPLO', 'Gym', 1000), row('2026-12-16', 'GYM EJEMPLO', 'Gym', 400)];
  const [p] = plain(ctx.cycleProgress(rows, [LAFISE], '2026-12-17'));
  assert.match(p.text, /RD\$1,400 of RD\$1,500 this month\. RD\$100 more by Dec 31/);
});

test('a new month starts at zero on the 1st, even before the statement day', () => {
  const { ctx, plain } = load();
  const rows = [row('2026-12-30', 'GYM EJEMPLO', 'Gym', 1400), row('2027-01-02', 'GYM EJEMPLO', 'Gym', 300)];
  const [p] = plain(ctx.cycleProgress(rows, [LAFISE], '2027-01-05'));
  assert.match(p.text, /RD\$300 of RD\$1,500 this month\. RD\$1,200 more by Jan 31/);
});

test('the summary says "this month"; the notes say calendar month and an old default note is upgraded', () => {
  const { ctx, get } = load();
  const programs = get('CARD_PROGRAMS');
  ['LAFISE_CLASICA', 'LAFISE_VISA_GOLD', 'BANESCO_SUPERCASHBACK'].forEach(k => {
    assert.match(programs[k].notes[0], /calendar month/, k);
    assert.ok(!/billing cycle|closes the day before/.test(programs[k].notes[0]), k);
  });
  const notes = get('CARD_NOTES');
  assert.ok(!/billing cycle/.test(notes.LAFISE + notes.LAFISE_GOLD));
  const old = get('OLD_DEFAULT_CARD_NOTES');
  assert.ok(old.some(n => /^10\/10: 10% in 10 categories, each only from a minimum spend per billing cycle, /.test(n)), 'v1.1.127 LAFISE note upgraded');
  assert.ok(old.some(n => /^10\/10: 10% in 10 categories \(supermarkets/.test(n)), 'v1.1.127 Visa Gold note upgraded');
  const s = { day: new Date(2026, 11, 13, 12), spent: 0, purchases: 0, received: 0, receivedCategories: [], items: [], openTransfers: [],
    mtdOpenCount: 0, recommendations: [], tips: [], last7: [], mtdTop: [], typicalDay: null, historyDays: 0, sporadic: [], mtdPct: null,
    dayOfMonth: 13, daysInMonth: 31, elapsedPct: 0.4, mtd: 0, projected: 0, progress: [{ tone: 'info', text: 'LAFISE · Gyms' }] };
  const mail = ctx.buildDailySummaryEmail(s, {});
  assert.match(mail.text, /Card rewards this month:/);
  assert.ok(!/this cycle/i.test(mail.text + mail.html));
});
