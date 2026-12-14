'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.143 (requested, screenshot of the monthly email's end; amounts invented):
//  - a fast-food meal and a tank of fuel, once a month at a similar amount, came out as recurring charges ("new", a
//    price change): day-to-day categories are left out;
//  - "Health & pharmacy: …, 9000% above your usual month (RD$30)" → "…, usually RD$30 a month.";
//  - "1 new transaction(s) · 1 email(s)" → real plurals;
//  - "Since tracking began (2025-06-30)" → "Jun 30, 2025".
const row = (day, merchant, category, amount) => ({ day, bank: 'BDI', merchant, category, amount, type: 'Transaction' });

test('recurring charges leave out day-to-day categories; a bill or an insurance still counts', () => {
  const { ctx, plain } = load();
  const rows = [];
  ['2026-10', '2026-11'].forEach(mk => {
    rows.push(row(mk + '-08', 'BURGER EJEMPLO', 'Restaurants & cafés', 900));
    rows.push(row(mk + '-12', 'SEGURO EJEMPLO', 'Health & pharmacy', 3000));
  });
  ['2026-08', '2026-09', '2026-10'].forEach(mk => rows.push(row(mk + '-20', 'GASOLINERA EJEMPLO', 'Fuel & vehicle', 2000)));
  rows.push(row('2026-11-20', 'GASOLINERA EJEMPLO', 'Fuel & vehicle', 2300));
  ['2026-08', '2026-09', '2026-10', '2026-11'].forEach(mk => rows.push(row(mk + '-05', 'LUZ EJEMPLO', 'Utilities', 1500)));
  const r = plain(ctx.recurringCharges(rows, '2026-11')).map(x => [x.merchant, x.isNew]);
  assert.deepEqual(r, [['SEGURO EJEMPLO', true], ['LUZ EJEMPLO', false]]);
});

test('a category far above its usual month says the usual amount, not a huge percentage', () => {
  const { ctx } = load();
  const base = { month: new Date(2026, 10, 1, 12), prevMonth: new Date(2026, 9, 1, 12), savingsRate: null, vsPrev: null, subscriptions: [],
    missed: { total: 0 }, missedList: [], recurring: [], openCount: 0, placeholders: 0, unmatchedReversals: 0 };
  const texts = m => JSON.parse(JSON.stringify(ctx.monthlyRecommendations(Object.assign({}, base, m)).map(x => x.text)));
  assert.deepEqual(texts({ categories: [{ cat: 'Health & pharmacy', amount: 9000, usual: 30, fixed: false }] }),
    ['Health & pharmacy: RD$9,000, usually RD$30 a month.']);
  assert.deepEqual(texts({ categories: [{ cat: 'Groceries', amount: 15000, usual: 10000, fixed: false }] }),
    ['Groceries: RD$15,000, 50% above your usual month (RD$10,000).'], 'under 2×: the percentage, as before');
});

test('the data line in plurals; dates of a yyyy-mm-dd key read as "Jun 30, 2025"', () => {
  const { ctx } = load();
  assert.equal(ctx.summaryKeyDate('2025-06-30'), 'Jun 30, 2025');
  assert.equal(ctx.summaryKeyDate('not a date'), 'not a date');
  const now = new Date(2026, 11, 14, 18);
  const line = run => ctx.summaryDataHealth(Object.assign({ at: new Date(2026, 11, 14, 14, 14).toISOString(), finished: true }, run), now).text;
  assert.match(line({ saved: 1, unparsed: 1 }), /· 1 new transaction · 1 email couldn't be read/);
  assert.match(line({ saved: 2, unparsed: 3, errors: 1, unrecognized: 2 }), /· 2 new transactions · 3 emails couldn't be read .* · 1 error in the log · 2 emails in Unrecognized/);
});
