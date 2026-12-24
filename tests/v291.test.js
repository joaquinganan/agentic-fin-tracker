'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.191 (decided with the user, after seeing both on their own figures): one usual month. The emails averaged the three months
// before; the Dashboard, the year's other months. The emails now use the Dashboard's. Everything here is invented.
const RATES = { USD: 60, EUR: 64, COP: 0.015 }, NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** rows: [y, m, day, category, amount, type]. `show`: [y, m], the month chosen in the Dashboard; none, the current one. */
function book(rows, show) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const tx = mock.ss.getSheetByName('Transactions');
  rows.forEach(([y, m, d, category, amount, type], i) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(y, m, d), bank: 'LAFISE', merchant: 'M' + i, amount,
    currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: type || (category ? 'Transaction' : 'Transfer'), messageId: 'id' + i })));
  h.ctx.buildOrRefreshDashboard();
  if (show) { mock.ss.getRangeByName('DASH_YEAR').setValue(show[0]); mock.ss.getRangeByName('DASH_MONTH').setValue(NAMES[show[1] - 1]); }
  const year = mock.ss.getSheetByName('Year'), names = {}, values = tx.getDataRange().getValues();
  [...year.cells.entries()].forEach(([k, v]) => { const [r, c] = k.split(',').map(Number); if (c === 2 && r > 4) names[v] = r; });
  const opts = (y, m, d) => ({ today: h.date(y, m, d, 7), rates: RATES, netIncomeDop: 100000, cards: [] });
  return { h, names,
    // the Year tab on a day, by category; the emails' sent that day
    year: (y, m, d) => { const ev = evaluator(mock.ss, () => new Date(y, m - 1, d, 12), 'Year'); return name => ev.cellValue(names[name], 16); },
    pace: (y, m, d) => evaluator(mock.ss, () => new Date(y, m - 1, d, 12)).cellValue(3, 12),
    daily: (y, m, d) => h.plain(h.ctx.computeDailySummary(values, opts(y, m, d))),
    monthly: (y, m, d) => h.plain(h.ctx.computeMonthlySummary(values, opts(y, m, d))),
    monthlyEmail: (y, m, d) => JSON.stringify(h.ctx.buildMonthlySummaryEmail(h.ctx.computeMonthlySummary(values, opts(y, m, d)), { sheetName: 'x', links: {} })) };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, (msg || '') + ' ' + a + ' / ' + b);
const every = (y, from, to, category, amount, day) => Array.from({ length: to - from + 1 }, (_, i) => [y, from + i, day || 5, category, typeof amount === 'function' ? amount(from + i) : amount]);

test('a past month on show: the month running, a few days old, is not one of its usual months', () => {
  const rows = every(2026, 1, 11, 'Groceries', 6000).concat([[2026, 12, 1, 'Groceries', 500]]);
  near(book(rows, [2026, 11]).year(2026, 12, 2)('Groceries'), 6000, 'November, seen on December 2');
  near(book(rows).monthly(2026, 12, 2).categories.find(c => c.cat === 'Groceries').usual, 6000, 'its email');
  // nor one ahead: a part of a split payment dated in a month to come
  const ahead = rows.concat([[2026, 12, 1, 'Groceries', 500]]).concat(every(2026, 7, 7, 'Pets', 1200));
  near(book(ahead.filter(r => r[1] !== 8 && r[1] < 9).concat([[2026, 11, 3, 'Groceries', 90]])).year(2026, 8, 14)('Groceries'), 6000);
  near(book(ahead.filter(r => r[1] !== 8 && r[1] < 9).concat([[2026, 11, 3, 'Groceries', 90]])).daily(2026, 8, 14).usualByCategory.Groceries, 6000);
});

test('the reported difference: three months with a big purchase and a month without rent, against the year', () => {
  const rows = every(2026, 1, 11, 'Shopping & home', m => (m === 10 ? 30000 : 4000)).concat(every(2026, 1, 11, 'Rent & housing', m => (m === 10 ? 0 : 15000)).filter(r => r[4]),
    [[2026, 3, 8, 'Couriers & shipping', 880]], every(2026, 1, 11, 'Groceries', m => (m > 8 ? 3300 : 5000)),
    [[2026, 12, 3, 'Couriers & shipping', 4000], [2026, 12, 4, 'Groceries', 4600], [2026, 12, 2, 'Rent & housing', 15000], [2026, 12, 6, 'Shopping & home', 5000]]);
  const b = book(rows), s = b.daily(2026, 12, 24), m = b.monthly(2027, 1, 1), dash = b.year(2026, 12, 24);
  near(s.usualByCategory['Shopping & home'], (10 * 4000 + 30000) / 11);
  near(s.usualByCategory['Rent & housing'], 150000 / 11, 'October without rent: not the same three months');
  Object.keys(s.usualByCategory).forEach(c => near(s.usualByCategory[c], dash(c), c));
  near(m.usualTotal, dash('TOTAL'));
  assert.equal(m.usualMonths, 11);
  // what the emails warn about: the courier of a quiet year, not groceries like any other month's (they were over three cheap ones)
  const daily = s.recommendations.map(r => r.text).filter(t => /usual month/.test(t)), monthly = m.recommendations.map(r => r.text);
  assert.ok(daily.some(t => /^Couriers & shipping: RD\$4,000/.test(t)), daily.join('\n'));
  assert.ok(!daily.some(t => /^Groceries/.test(t)), daily.join('\n'));
  assert.ok(monthly.some(t => /^Couriers & shipping: RD\$4,000, usually RD\$80 a month/.test(t)), monthly.join('\n'));
  assert.ok(!monthly.some(t => /^Groceries/.test(t)), monthly.join('\n'));
});

test('asked: a fixed cost with the same amount three months in a row has that amount; a variable one, its average', () => {
  // the rent goes from 18,000 to 16,000 in November; restaurants the same three months, but they are not a bill
  const rows = every(2026, 6, 10, 'Rent & housing', 18000).concat(every(2026, 11, 12, 'Rent & housing', 16000), [[2027, 1, 5, 'Rent & housing', 16000]],
    every(2026, 6, 10, 'Restaurants & cafés', 1000), every(2026, 11, 12, 'Restaurants & cafés', 3000), [[2027, 1, 5, 'Restaurants & cafés', 3000]]);
  const b = book(rows), usual = (y, m, d) => b.daily(y, m, d).usualByCategory;
  near(usual(2026, 12, 14)['Rent & housing'], (5 * 18000 + 16000) / 6, 'December: October was another amount');
  near(usual(2027, 1, 14)['Rent & housing'], (18000 + 16000 + 16000) / 3, 'January: the three months before, October among them');
  near(usual(2027, 2, 14)['Rent & housing'], 16000, 'February: November, December and January');
  near(usual(2027, 2, 14)['Restaurants & cafés'], 3000);
  near(usual(2026, 12, 14)['Restaurants & cafés'], (5 * 1000 + 3000) / 6);
  [[2026, 12, 14], [2027, 1, 14], [2027, 2, 14]].forEach(on => ['Rent & housing', 'Restaurants & cafés'].forEach(c => near(usual(...on)[c], b.year(...on)(c), on + ' ' + c)));
});

test('the email of the 1st and the Dashboard on that month say the same; so do the daily one and the month running', () => {
  // months of every kind: costs that change, a refund, a yearly one, transfers without a category, months without anything, a part dated ahead
  let seed = 7;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const CATS = ['Rent & housing', 'Utilities', 'Subscriptions', 'Insurance', 'Groceries', 'Restaurants & cafés', 'Shopping & home', 'Travel', ''];
  let compared = 0, different = 0;
  for (let k = 0; k < 6; k++) {
    const rows = [], from = Math.floor(rnd() * 14), fixed = CATS.map(() => Math.round(rnd() * 9000 + 500));
    for (let i = from; i < 17; i++) {   // from some month of 2025's last quarter or later to February 2027
      const y = 2025 + Math.floor((9 + i) / 12), m = (9 + i) % 12 + 1;
      if (rnd() < 0.12) continue;
      CATS.forEach((c, j) => { if (rnd() < (j < 3 ? 0.95 : 0.6)) rows.push([y, m, 1 + Math.floor(rnd() * 27), c, j < 3 && rnd() < 0.8 ? fixed[j] : Math.round((rnd() - (c && rnd() < 0.1 ? 1 : 0)) * 9000) || 1]); });
    }
    if (!rows.length) continue;
    rows.push([2027, 6, 3, 'Groceries', 777]);
    for (const [y, m] of [[2026, 8], [2026, 11], [2027, 1], [2027, 2]]) {
      const now = book(rows.filter(r => r[0] * 400 + r[1] * 32 + r[2] <= y * 400 + m * 32 + 13 || r[4] === 777));   // what is known on that day
      const past = m === 1 ? [y - 1, 12] : [y, m - 1], email = book(rows).monthly(y, m, 1), daily = now.daily(y, m, 14);
      const there = book(rows, past).year(y, m, 1), running = now.year(y, m, 14);
      near(email.usualTotal, there('TOTAL'), k + ' monthly ' + past);
      email.categories.forEach(c => { near(c.usual, there(c.cat === 'Transfers without a category' ? 'Transfers (uncategorized)' : c.cat), k + ' ' + past + ' ' + c.cat); compared++; });
      Object.keys(daily.usualByCategory).forEach(c => { near(daily.usualByCategory[c], running(c === 'Transfers without a category' ? 'Transfers (uncategorized)' : c), k + ' daily ' + y + m + ' ' + c); compared++; });
      near(daily.projected, now.pace(y, m, 13), k + ' pace ' + y + m);   // the email is about the day before
      if (Object.keys(daily.prevByCategory).some(c => Math.abs(daily.prevByCategory[c] / daily.prevMonthsWithData - daily.usualByCategory[c]) > 1)) different++;
    }
  }
  assert.ok(compared > 200, 'compared ' + compared);
  // from January to March both rules give the same months; from April they don't
  assert.ok(different >= 8, 'the three months before would not do: ' + different);
});

test('the pace keeps what each bill cost lately: the three months before, not the usual month', () => {
  // the water, 1,000 until August and 4,000 since: about 4,000 is still to come, not the 2,090 of a usual month
  const b = book(every(2026, 1, 11, 'Utilities', m => (m < 9 ? 1000 : [4000, 4300, 3700][m - 9])).concat(every(2026, 1, 11, 'Groceries', 3000), [[2026, 12, 4, 'Groceries', 1300]]));
  const s = b.daily(2026, 12, 14);
  near(s.usualByCategory.Utilities, 20000 / 11);
  near(s.pendingFixed, 4000);
  near(s.projected, 4000 + 1300 / 13 * 31);
  near(s.projected, b.pace(2026, 12, 13));
});

test('the monthly email: how many months it averages, its day-to-day pace over the same ones; the first month, nothing to compare', () => {
  const b = book(every(2026, 3, 11, 'Groceries', m => (m < 6 ? 6100 : 3000)).concat([[2026, 12, 4, 'Groceries', 3100]]));
  const m = b.monthly(2027, 1, 1), days = 31 + 30 + 31 + 30 + 31 + 31 + 30 + 31 + 30;
  near(m.usualTotal, (3 * 6100 + 6 * 3000) / 9);
  near(m.usualPerDay, (3 * 6100 + 6 * 3000) / days);
  assert.match(b.monthlyEmail(2027, 1, 1), /avg\. of 9 months/);
  const first = book([[2026, 12, 4, 'Groceries', 3100]]), one = first.monthly(2027, 1, 1);
  assert.deepEqual([one.usualTotal, one.usualMonths, one.vsUsual, one.usualPerDay], [0, 0, null, null]);
  assert.deepEqual(first.daily(2026, 12, 14).usualByCategory, { });
});

test('the corners of the rule, in the emails\' computation and in the Year tab', () => {
  const { ctx, plain } = load();
  /** One month on show, seen on the 14th of another: the same number in both. */
  const both = (rows, on, today, category) => {
    const byMonth = {};
    rows.forEach(([y, m, , c, a]) => { const k = y + '-' + String(m).padStart(2, '0'); (byMonth[k] = byMonth[k] || {})[c] = (byMonth[k][c] || 0) + a; });
    const key = ([y, m]) => y + '-' + String(m).padStart(2, '0'), u = plain(ctx.usualMonth(byMonth, key(on), key(today)));
    near(u.byCategory[category] || 0, book(rows, on).year(today[0], today[1], 14)(category), on + ' ' + category);
    return Object.assign(u, { value: u.byCategory[category] || 0 });
  };
  // about the same amount: within 2% of the average, on both sides
  const three = amounts => both(every(2026, 7, 7, 'Subscriptions', 400).concat(every(2026, 8, 10, 'Subscriptions', m => amounts[m - 8])), [2026, 11], [2026, 11], 'Subscriptions').value;
  near(three([1000, 1015, 1000]), 3015 / 3);
  near(three([1000, 1000, 1040]), 3440 / 4, 'the highest past it');
  near(three([1000, 1000, 960]), 3360 / 4, 'the lowest past it');
  // January, seen in June: its three months before are the last year's, in a category that this year doesn't have
  const old = every(2026, 9, 9, 'Gym', 100).concat(every(2026, 10, 12, 'Gym', 1500), every(2027, 1, 5, 'Groceries', 3000));
  near(both(old, [2027, 1], [2027, 6], 'Gym').value, 1500);
  // a month with more refunds than purchases is no month to average over, nor one of the three others that make a year enough
  const refund = [[2026, 12, 5, 'Groceries', 7000], [2027, 1, 5, 'Groceries', 1000], [2027, 2, 5, 'Groceries', 1000], [2027, 3, 5, 'Groceries', -300], [2027, 4, 5, 'Groceries', 10]];
  const u = both(refund, [2027, 4], [2027, 4], 'Groceries');
  near(u.value, (7000 + 1000 + 1000 - 300) / 3);
  assert.deepEqual(u.months, ['2026-12', '2027-01', '2027-02']);
});
