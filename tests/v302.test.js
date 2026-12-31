'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.202. Reported: transfers counted in the day-to-day spending (the typical day, "one of your highest days", the pace). And asked: a
// yearly email. Every name and figure here is invented.
const RATES = { USD: 60, EUR: 64, COP: 0.015 }, INCOME = 100000, FOOD = 'Groceries', PETS = 'Pets', RENT = 'Rent & housing', SUBS = 'Subscriptions';
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, (msg || '') + ' ' + a + ' / ' + b);
/** rows: [y, m, d, category, amount, { type, name, bank, cur, id }]; a name is given only where it matters. */
function book(rows, o = {}) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services, now: o.now }), cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', INCOME], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'], ['notifyHour', 7],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].concat(o.config || []).forEach(r => cfg.appendRow(r));
  const tx = mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  rows.forEach(([y, m, d, category, amount, x = {}], i) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(y, m, d), bank: x.bank || 'LAFISE', merchant: x.name || 'TIENDA ' + i, amount,
    currency: x.cur || 'DOP', category, description: x.name || 'TIENDA ' + i, subject: 's', timestamp: '', type: x.type || (category ? 'Transaction' : 'Transfer'), messageId: x.id || 'id' + i })));
  const values = () => tx.getDataRange().getValues();
  const opts = (y, m, d) => ({ today: h.date(y, m, d, 7), rates: RATES, netIncomeDop: INCOME, cards: [] });
  return { h, mock, tx, values,
    daily: (y, m, d) => h.plain(h.ctx.computeDailySummary(values(), opts(y, m, d))),
    dailyMail: (y, m, d) => h.ctx.buildDailySummaryEmail(h.ctx.computeDailySummary(values(), opts(y, m, d)), { links: {} }),
    monthly: (y, m, d) => h.plain(h.ctx.computeMonthlySummary(values(), opts(y, m, d))),
    yearly: (year, [y, m, d], more) => h.plain(h.ctx.computeYearlySummary(values(), Object.assign(opts(y, m, d), { year }, more))),
    mail: (year, [y, m, d], more) => h.ctx.buildYearlySummaryEmail(h.ctx.computeYearlySummary(values(), Object.assign(opts(y, m, d), { year }, more)), { sheetName: 'My book', links: { dashboard: 'https://d.example' } }) };
}
const SENT = { type: 'Transfer' }, GOT = { type: 'Incoming' };

/* ---------- day-to-day spending ---------- */
const QUIET = Array.from({ length: 40 }, (_, i) => { const d = new Date(2026, 10, 1 + i); return [2026, d.getMonth() + 1, d.getDate(), FOOD, 900 + (i % 5) * 50]; });   // Nov 1 – Dec 10
test('reported: money sent to someone is not day-to-day spending, whatever its category', () => {
  const b = book(QUIET.concat([[2026, 12, 11, FOOD, 1000], [2026, 12, 11, PETS, 6400, SENT], [2026, 12, 11, 'Shopping & home', 850, SENT], [2026, 12, 11, RENT, 3000]])), s = b.daily(2026, 12, 12);
  assert.deepEqual([s.spent, s.spentDayToDay, s.spentTransfers, s.highDay], [11250, 1000, 7250, false], 'it was one of the highest days of the two months');
  near(s.mtdDayToDay, s.mtd - 7250 - 3000);
  const mail = b.dailyMail(2026, 12, 12);
  for (const part of [mail.text, mail.html]) { assert.match(part, /bills and fixed costs \(RD\$3,000\) and transfers \(RD\$7,250\) not compared/); assert.doesNotMatch(part, /highest/i); }
  // and a purchase of that amount still is
  assert.equal(book(QUIET.concat([[2026, 12, 11, PETS, 7250]])).daily(2026, 12, 12).highDay, true);
});

test('nor in the days it is compared with, nor in the big purchases named apart', () => {
  const sent = QUIET.map(r => [r[0], r[1], r[2], PETS, 4000, SENT]), day = [[2026, 12, 11, FOOD, 1000], [2026, 12, 11, PETS, 6400, Object.assign({ name: 'PERSONA EJEMPLO' }, SENT)]];
  const s = book(QUIET.concat(sent, day)).daily(2026, 12, 12), alone = book(QUIET.concat(day)).daily(2026, 12, 12);
  assert.equal(s.typicalDay, alone.typicalDay); assert.ok(s.typicalDay < 1200);
  assert.deepEqual(s.sporadic, []);
});

test('a day with only transfers, and one with transfers and bills, say so', () => {
  const only = rows => { const b = book(QUIET.concat(rows)); return b.dailyMail(2026, 12, 12).html; };
  assert.match(only([[2026, 12, 11, PETS, 6400, SENT]]), /Only transfers/);
  assert.match(only([[2026, 12, 11, PETS, 6400, SENT], [2026, 12, 11, RENT, 3000]]), /Only bills and transfers/);
  assert.match(only([[2026, 12, 11, RENT, 3000], [2026, 12, 11, RENT, 3000, SENT]]), /Only bills and fixed costs/, 'the rent paid by transfer is a bill');
});

test('the calendar of the monthly email: what you bought each day', () => {
  const b = book([[2026, 11, 5, FOOD, 1000], [2026, 11, 5, PETS, 8000, SENT], [2026, 11, 6, FOOD, 1500], [2026, 11, 7, PETS, 900, SENT], [2026, 12, 9, FOOD, 100]]), m = b.monthly(2026, 12, 10);
  assert.equal(m.spent, 11400, 'in the total they are');
  assert.deepEqual(m.topDays.map(d => [d.day, d.amount]), [[6, 1500], [5, 1000]]);
  const mail = b.h.ctx.buildMonthlySummaryEmail(b.h.ctx.computeMonthlySummary(b.values(), { today: b.h.date(2026, 12, 10, 7), rates: RATES, netIncomeDop: INCOME, cards: [] }), { links: {} });
  assert.match(mail.html, /bills and transfers are not here/);
});

test('the pace counts a transfer once, the same in the Dashboard and in the daily email', () => {
  const rows = [9, 10, 11].map(m => [2026, m, 3, RENT, 20000]).concat([[2026, 12, 2, FOOD, 3000], [2026, 12, 4, PETS, 7000, SENT], [2026, 12, 5, '', 1200], [2026, 12, 6, PETS, -500, GOT], [2026, 12, 8, 'Gym', 900]]);
  const b = book(rows), s = b.daily(2026, 12, 11);
  near(s.projected, 7000 + 1200 - 500 + 900 + 20000 + 3000 / 10 * 31);
  b.h.ctx.buildOrRefreshDashboard();
  near(evaluator(b.mock.ss, () => new Date(2026, 11, 10, 12)).cellValue(3, 12), s.projected, 'the Dashboard');
});

test('the daily email counts purchases and transfers apart (it said "5 purchases" for 2 and 3 transfers)', () => {
  const PAID = { type: 'Transfer', name: 'PERSONA EJEMPLO' }, said = rows => { const m = book(QUIET.concat(rows)).dailyMail(2026, 12, 12); return [m.html.match(/Spent yesterday &#183; ([^<]+)</)[1].replace(/&#183;/g, '·'),
    (m.html.match(/>(Yesterday&#39;s [^<]+|Yesterday's [^<]+)</) || [])[1].replace(/&#39;/g, "'"), m.text.split('\n')[0].split(' · ').slice(1, 3).join(' · ')]; };
  assert.deepEqual(said([[2026, 12, 11, FOOD, 1000], [2026, 12, 11, RENT, 3000], [2026, 12, 11, PETS, 400, PAID], [2026, 12, 11, PETS, 200, PAID], [2026, 12, 11, '', 100]]),
    ['2 purchases · 3 transfers', "Yesterday's purchases and transfers", '2 purchases · 3 transfers']);
  assert.deepEqual(said([[2026, 12, 11, PETS, 400, PAID]]).slice(0, 2), ['1 transfer', "Yesterday's transfers"]);
  assert.deepEqual(said([[2026, 12, 11, FOOD, 1000]]).slice(0, 2), ['1 purchase', "Yesterday's purchases"]);
  // one transfer in two categories is still one
  const parts = [[2026, 12, 11, 'Split', 900, { type: 'Transfer', id: 'T1' }], [2026, 12, 11, FOOD, 500, { type: 'Transfer', id: 'split:T1:1' }], [2026, 12, 11, PETS, 400, { type: 'Transfer', id: 'split:T1:2' }]];
  assert.equal(said(parts)[0], '1 transfer');
});

/* ---------- the dollar's rate, apart from what the market did ---------- */
const LEDGER = [['Date', 'Account', 'Type', 'Ticker', 'Quantity', 'Price', 'Amount', 'Fee', 'Currency', 'Source', 'Notes', 'Id']];
/** A portfolio of two days: 10 shares, 100 → 90; a pension of RD$600,000 and a fund of RD$120,000, valued at 60 and then at 60.3 per dollar. */
function twoDays(h, o = {}) {
  const at = (d, pension, fund, price, dc) => [[h.date(2026, 12, d), 'ACCIONES', 'AAA', 10, price, 10 * price, dc], [h.date(2026, 12, d), 'PENSION EJEMPLO', '', '', '', pension, ''],
    [h.date(2026, 12, d), 'FONDO EJEMPLO', '', 5, '', fund, ''], [h.date(2026, 12, d), 'TOTAL', '', '', '', 10 * price + pension + fund, '']];
  const val = (account, amount, cur, day) => [h.date(2026, ...(day || [11, 30])), account, 'Valuation', '', '', '', amount, '', cur, 'manual', '', ''];
  const history = [['Date', 'Account', 'Ticker', 'Quantity', 'Price (US$)', 'Value (US$)', 'Day change']].concat(at(10, 10000, 2000, 100, 0.01), at(11, (o.pension || 600000) / 60.3, o.fund || 120000 / 60.3, 90, -0.1));
  const ledger = LEDGER.concat([val('PENSION EJEMPLO', 9000, 'USD', [1, 31]), val('PENSION EJEMPLO', 600000, 'DOP'), val('FONDO EJEMPLO', o.fund || 120000, o.fundCur || 'DOP')], o.ledger || []);
  const iv = h.ctx.investmentsDailyBrief(history, ledger, { usdRate: 60.3, snapshotRates: 'rates' in o ? o.rates : { '2026-12-10': 60, '2026-12-11': 60.3 }, returns: { gain: 2070.16, periodReturn: 0.0987 } });
  const s = h.ctx.computeDailySummary([new Array(15).fill('h')], { today: h.date(2026, 12, 11, 8), rates: { USD: 60.3, EUR: 64, COP: 0.015 }, netIncomeDop: INCOME, cards: [], investments: iv });
  const mail = h.ctx.buildDailySummaryEmail(s, { links: {} });
  return { iv: h.plain(iv), text: mail.text, html: mail.html.replace(/&#(\d+);/g, (a, n) => String.fromCodePoint(Number(n))) };
}
test('reported: the change of the portfolio moved with the dollar; the email says how much of it is only the rate', () => {
  const h = load(), { iv, text, html } = twoDays(h), rate = 720000 / 60.3 - 12000;
  near(iv.change, -100 + rate, 'the change itself is the same');
  near(iv.byRate.amount, rate); assert.deepEqual([iv.byRate.from, iv.byRate.to, iv.byRate.accounts], [60, 60.3, ['PENSION EJEMPLO', 'FONDO EJEMPLO']]);
  const line = 'Of that change, −US$59.70 is only the exchange rate: PENSION EJEMPLO and FONDO EJEMPLO are in pesos (RD$60.00 → RD$60.30 per US$). Everything else: −US$100.00.';
  assert.ok(html.includes('>' + line + '<'), html.slice(html.indexOf('Of that change'), html.indexOf('Of that change') + 250)); assert.ok(text.includes('  ' + line));
});
test('a statement that arrives that day is not the rate; nor an account in dollars', () => {
  const h = load(), grown = twoDays(h, { pension: 630000 });
  near(grown.iv.byRate.amount, 720000 / 60.3 - 12000, 'only what was held the day before'); near(grown.iv.change - grown.iv.byRate.amount, -100 + 30000 / 60.3);
  const usd = twoDays(h, { fund: 2000, fundCur: 'USD' });
  near(usd.iv.byRate.amount, 600000 / 60.3 - 10000); assert.deepEqual(usd.iv.byRate.accounts, ['PENSION EJEMPLO']);
  assert.match(usd.text, /PENSION EJEMPLO is in pesos/);
});
test('no line without the rate of both days, or when it moved less than a dollar', () => {
  const h = load();
  for (const rates of [undefined, {}, { '2026-12-11': 60.3 }, { '2026-12-10': 60 }, { '2026-12-10': 60.299, '2026-12-11': 60.3 }]) {
    const { iv, text, html } = twoDays(h, { rates }); near(iv.change, -100 + 720000 / 60.3 - 12000);
    assert.doesNotMatch(text + html, /exchange rate:|NaN|undefined/, JSON.stringify(rates));
    if (!rates || Object.keys(rates).length < 2) assert.equal(iv.byRate, null, JSON.stringify(rates));
  }
});
test('each update keeps the rate its snapshot was valued at: the last one of the day, a few days only', () => {
  const mock = makeServices({ ui: true }), on = (now, rate) => { const h = load({ services: mock.services, now }); h.ctx.readDashboardRates = () => ({ USD: rate, EUR: 70, COP: 60 }); return h; };
  let h = on('2026-12-10', 60);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 2, 12).setValues([[h.date(2026, 12, 1), 'PENSION EJEMPLO', 'Valuation', '', '', '', 600000, '', 'DOP', 'manual', '', ''],
    [h.date(2026, 12, 1), 'ACCIONES', 'Snapshot', 'CASH', '', '', 500, '', 'USD', 'manual', '', '']]);
  h.ctx.refreshHoldings(); on('2026-12-11', 60.9).ctx.refreshHoldings(); h = on('2026-12-11', 60.3); h.ctx.refreshHoldings();
  const iv = h.plain(h.ctx.investmentsReportData('daily', { rates: { USD: 61, EUR: 70, COP: 60 } }));
  assert.deepEqual([iv.byRate.from, iv.byRate.to], [60, 60.3], 'not the rate of the moment it is sent'); near(iv.byRate.amount, iv.change);
  for (let d = 12; d <= 24; d++) h.ctx.rememberSnapshotRate('2026-12-' + d, 60 + d / 100);
  h.ctx.rememberSnapshotRate('2026-12-25', 0);
  const kept = JSON.parse(mock.props.SNAPSHOT_RATES); assert.deepEqual(Object.keys(kept), ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
  mock.props.SNAPSHOT_RATES = 'broken'; assert.deepEqual(h.plain(h.ctx.readSnapshotRates()), {});
});

test('the investment tiles fit a phone: no cents over US$10, which the text still has', () => {
  const h = load(), { text, html } = twoDays(h), tiles = html.slice(html.indexOf('>Portfolio<'), html.indexOf('Of that change'));
  for (const v of ['>US$12,840<', '>−US$160<', '>+9.87%<', '>+US$2,070<']) assert.ok(tiles.includes(v), v);
  assert.doesNotMatch(tiles, /US\$[\d,]+\.\d\d/); assert.match(text, /Investments: US\$12,840\.30 \(−US\$159\.70/);
  const t = (n, sign) => h.ctx.summaryUsdTile(n, sign);
  assert.deepEqual([t(6.35, true), t(-6.35, true), t(9.996), t(0, true), t(-143.19, true), t(1234.5)], ['+US$6.35', '−US$6.35', 'US$10', 'US$0.00', '−US$143', 'US$1,235']);
  const b = book([[2026, 11, 5, FOOD, 1000]]), m = b.h.ctx.computeMonthlySummary(b.values(), { today: b.h.date(2026, 12, 1, 7), rates: RATES, netIncomeDop: INCOME, cards: [],
    investments: { endValue: 28615.36, startValue: 27500.25, gain: 615.11, gainPct: 0.02, deposits: 500.5, dividends: 1.2, fees: 0.5, allocation: [], added: [] } });
  const mail = b.h.ctx.buildMonthlySummaryEmail(m, { links: {} });
  for (const v of ['US$28,615<', 'from US$27,500<', '+US$615<', 'US$501<', 'dividends US$1.20']) assert.ok(mail.html.includes(v), v);
  assert.match(mail.text, /Investments: US\$28,615\.36 at month end · gain \+US\$615\.11/);
});

/* ---------- the year, against the Year tab ---------- */
let seed = 7; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const CATS = [RENT, 'Utilities', 'Gym', FOOD, PETS, 'Restaurants & cafés', 'Travel', 'Cash', SUBS, 'Bank fees & taxes', ''];
const YEAR = Array.from({ length: 420 }, (_, i) => { const m = 1 + i % 12, c = CATS[Math.floor(rnd() * CATS.length)];
  return [2026, m, 1 + Math.floor(rnd() * 28), c, Math.round(rnd() * 4000) + 20, { type: !c || rnd() < 0.1 ? 'Transfer' : 'Transaction', cur: rnd() < 0.05 ? 'USD' : 'DOP', bank: rnd() < 0.5 ? 'BDI' : 'LAFISE', name: 'TIENDA ' + 'ABCDEFGHIJ'[Math.floor(rnd() * 10)] + 'XYZ' }]; })
  .concat([[2026, 4, 9, FOOD, -300, GOT], [2026, 5, 9, 'Exclude', 90000, SENT], [2026, 6, 9, 'Investments & savings', 50000, SENT], [2025, 12, 31, FOOD, 777], [2027, 1, 2, FOOD, 888], [2026, 7, 7, '', 650, { type: 'Cashback', bank: 'BDI' }]]);
test('its figures are the ones of the Year tab, category by category and month by month', () => {
  const b = book(YEAR); b.h.ctx.buildOrRefreshDashboard();
  b.mock.ss.getRangeByName('DASH_YEAR').setValue(2026); b.mock.ss.getRangeByName('RATE_USD').setValue(RATES.USD);
  const year = b.mock.ss.getSheetByName('Year'), ev = evaluator(b.mock.ss, () => new Date(2027, 0, 17, 12), 'Year'), row = {};
  [...year.cells.entries()].forEach(([k, v]) => { const [r, c] = k.split(',').map(Number); if (c === 2 && r > 4) row[v] = r; });
  const y = b.yearly(2026, [2027, 1, 17], { rates: RATES }), scale = c => c.months.map((v, i) => [v, ev.cellValue(row[c.cat === 'Transfers without a category' ? 'Transfers (uncategorized)' : c.cat], 3 + i)]);
  assert.ok(y.categories.length >= 11);
  y.categories.forEach(c => scale(c).forEach(([a, t], i) => near(a, t, c.cat + ' ' + (i + 1))));
  near(y.spent, y.months.reduce((t, m) => t + m.total, 0)); near(y.spent, y.fixed + y.variable + y.openTotal); near(y.spent, y.groups.reduce((t, g) => t + g.amount, 0));
  near(y.spent, ev.cellValue(row.TOTAL, 15));
  assert.deepEqual([y.creditsTotal, y.credits[0].bank, y.monthsCounted, y.running], [650, 'BDI', 12, false], 'a year that ended: the row of January 2 is not in it');
});

test('a year that is not over: the days it has had, and nothing after today', () => {
  const rows = [1, 2, 3].map(m => [2026, m, 5, FOOD, 3000]).concat([[2026, 4, 5, FOOD, 1500], [2026, 4, 20, FOOD, 999]]), y = book(rows).yearly(2026, [2026, 4, 15]);
  assert.deepEqual([y.running, y.spent, y.monthsCounted, y.until], [true, 10500, 3.5, '2026-04-15']);
  near(y.perMonth, 3000); near(y.income, 350000); assert.deepEqual([y.highest.month, y.lowest.month], [0, 2], 'April is not over: neither');
  assert.equal(y.days, 100, 'from the first day known, January 5, to yesterday');
  assert.equal(book([]).yearly(2026, [2026, 4, 15]).perMonth, 0, 'nothing yet: no division by zero');
});

test('what changed: against the year before or, without one, the second half against the first', () => {
  const months = (y, from, to, c, amount) => Array.from({ length: to - from + 1 }, (_, i) => [y, from + i, 5, c, amount]);
  const rows = months(2026, 1, 6, FOOD, 5000).concat(months(2026, 7, 12, FOOD, 8000), months(2026, 1, 6, 'Travel', 3000), months(2026, 1, 12, PETS, 2000), months(2026, 7, 12, PETS, 100));
  const y = book(rows).yearly(2026, [2027, 1, 17]);
  assert.equal(y.vsBefore, null); assert.equal(y.changesTitle, 'Jan–Jun → Jul–Dec');
  assert.deepEqual(y.changes.map(c => [c.cat, c.was, c.now]), [[FOOD, 5000, 8000], ['Travel', 3000, 0]], 'RD$100 more a month is no change');
  const two = book(rows.concat(months(2025, 10, 12, FOOD, 4000), months(2025, 10, 12, 'Gym', 1500))).yearly(2026, [2027, 1, 17]);
  assert.equal(two.changesTitle, '2025 → 2026'); near(two.vsBefore, (6500 + 1500 + 2050) / 5500 - 1);
  assert.deepEqual(two.changes.map(c => [c.cat, c.was, c.now]), [[FOOD, 4000, 6500], [PETS, 0, 2050], ['Travel', 0, 1500], ['Gym', 1500, 0]], 'and one you no longer have');
  assert.equal(book(rows.concat(months(2025, 12, 12, FOOD, 4000))).yearly(2026, [2027, 1, 17]).vsBefore, null, 'one month of 2025 is not a year');
  assert.deepEqual(book(months(2026, 9, 10, FOOD, 5000).concat(months(2026, 11, 12, FOOD, 9000))).yearly(2026, [2027, 1, 17]).changes, [], 'four months: no halves to compare');
});

/* ---------- who and what ---------- */
test('stores, people, biggest purchases: a split purchase is one, a withdrawal is none, the bank\'s charge is nobody', () => {
  const big = { name: 'MERCADO EJEMPLO', id: 'big' }, part = n => ({ name: '↳ MERCADO EJEMPLO', id: 'split:big:' + n });
  const y = book([[2026, 3, 3, 'Split', 9000, big], [2026, 3, 3, FOOD, 6000, part(1)], [2026, 3, 3, PETS, 3000, part(2)], [2026, 3, 9, FOOD, 1000, { name: 'Mercado Ejemplo SANTO DOMINGO DOM' }],
    [2026, 4, 1, 'Cash', 20000, { name: 'RETIRO CAJERO' }], [2026, 4, 2, RENT, 30000, { name: 'INMOBILIARIA EJEMPLO' }], [2026, 4, 3, FOOD, 8000, { name: 'OTRA TIENDA' }],
    [2026, 5, 1, PETS, 2000, { name: 'ANA EJEMPLO', type: 'Transfer' }], [2026, 6, 1, FOOD, 5000, { name: 'ANA EJEMPLO', type: 'Transfer' }], [2026, 6, 1, 'Bank fees & taxes', 40, { name: 'IMPUESTO 0.15%', type: 'Transfer' }],
    [2026, 6, 2, '', 100, { name: 'LUIS PRUEBA' }]]).yearly(2026, [2027, 1, 17]);
  assert.deepEqual(y.topStores.map(x => [x.total, x.count]), [[30000, 1], [20000, 1], [10000, 2], [8000, 1]]);
  assert.deepEqual(y.topPurchases.map(x => x.amount), [9000, 8000, 1000]);
  assert.equal(y.purchases, 5);
  assert.deepEqual(y.topPeople, [{ merchant: 'ANA EJEMPLO', total: 7000, count: 2, cat: FOOD }, { merchant: 'LUIS PRUEBA', total: 100, count: 1, cat: 'Transfers without a category' }], 'the category most of the money had');
  assert.equal(y.fees, 40); assert.deepEqual([y.openTotal, y.openCount], [100, 1]);
});

test('people go by the account the money went to, however the bank writes it, and it is not shown', () => {
  const s = (m, name, amount) => [2026, m, 4, RENT, amount, { name, type: 'Transfer' }];
  const b = book([s(1, 'MB a 800000001 Ana Ejemplo', 3000), s(2, 'IB a 0800000001', 2500), s(3, 'LUIS PRUEBA', 4000), s(4, 'Pago ACH MB a 800000002', 900), s(5, 'LUIS PRUEBA SOTO', 800), s(6, 'LBTR 800000001 EVA', 700)]), y = b.yearly(2026, [2027, 1, 17]);
  assert.deepEqual(y.topPeople.map(p => [p.merchant, p.total, p.count]), [['Ana Ejemplo', 5500, 2], ['LUIS PRUEBA', 4000, 1], ['Pago ACH MB a 800000002', 900, 1], ['LUIS PRUEBA SOTO', 800, 1], ['LBTR 800000001 EVA', 700, 1]],
    'as two they were 3,000 and 2,500, under the 4,000; the number of an LBTR is not an account');
  assert.doesNotMatch(b.mail(2026, [2027, 1, 17]).html, /0?800000001 Ana|IB a/);
});

test('a store is shown without the phone or the code of a charge in its name', () => {
  const { h } = book([]), shown = n => h.ctx.shownStore(n);
  assert.deepEqual(['TELEFONO PAGO 8095550123 SANTIAGO', 'RED*79400001 DUBLIN 2', 'PAGOS *TIENDA', 'MUSICAPP*P11A222B3C', '8095550123', '*'].map(shown), ['TELEFONO PAGO SANTIAGO', 'RED DUBLIN 2', 'PAGOS *TIENDA', 'MUSICAPP', '8095550123', '*']);
  const mail = book([[2026, 3, 3, FOOD, 500, { name: 'TELEFONO PAGO 8095550123' }], [2026, 3, 4, SUBS, 90, { name: 'RED*79400001 DUBLIN' }]]).mail(2026, [2027, 1, 17]);
  assert.doesNotMatch(mail.html + mail.text, /8095550123|79400001/);
});

test('subscriptions: one line per company, and what others paid you back taken off the total only', () => {
  const s = (m, name, amount, x) => [2026, m, 4, SUBS, amount, Object.assign({ name }, x)];
  const y = book([s(1, 'NUBE*FOTOS P11A222B3C', 300), s(2, 'Nube', 300), s(3, 'PAYPAL *NUBE', 300), s(1, 'MUSICAPP 8095550123', 200), s(5, 'PERSONA EJEMPLO', -100, GOT)]).yearly(2026, [2027, 1, 17]);
  assert.deepEqual(y.subscriptions.map(x => [x.merchant.toUpperCase().slice(0, 4), x.total, x.count]), [['NUBE', 900, 3], ['MUSI', 200, 1]]);
  assert.deepEqual([y.subscriptionsTotal, y.subscriptionsBack], [1000, 100]);
});

test('your days: an average for each weekday over all of them, the typical one, those without a purchase', () => {
  const y = book([[2026, 1, 1, FOOD, 100], [2026, 1, 5, FOOD, 5200], [2026, 1, 6, RENT, 9000], [2026, 1, 7, PETS, 4000, SENT]]).yearly(2026, [2027, 1, 17]);
  assert.deepEqual([y.days, y.quietDays, y.typicalDay], [365, 363, 0]); near(y.weekdays[0].average, 100, '5,200 in the 52 Mondays');
  assert.deepEqual([y.weekdays.map(w => w.day), y.highestDay.day, y.highestDay.amount], [[1, 2, 3, 4, 5, 6, 0], '2026-01-05', 5200]);
});

/* ---------- investments and savings ---------- */
function investments(h, o = {}) {
  const YC = h.plain(h.get('YC')), YP = h.plain(h.get('YP')), of = (C, x) => { const r = new Array(Object.keys(C).length).fill(''); Object.keys(x).forEach(k => { r[C[k]] = x[k]; }); return r; };
  const account = (name, cur, start, deposits, end, gain, more) => { const rate = cur === 'DOP' ? 60 : 1; return of(YC, Object.assign({ year: 2026, account: name, cur, start, deposits, end, gain, dividends: 0, fees: 0,
    startUsd: start / rate, endUsd: end / rate, gainUsd: gain / rate, backUsd: gain / (start || end) }, more)); };
  const years = [h.plain(h.get('YEARS_HEADERS')), of(YC, { year: 2026, account: 'TOTAL', status: o.status || 'final', cur: 'USD', startUsd: 4000, endUsd: 8000, gainUsd: 500, backUsd: 0.09, dividends: 12, fees: 3, realized: 80, rateStart: 60, rateEnd: 60, deposits: 3500, notes: o.notes || 'Closed 2027-01-14' }),
    account('BROKER EJEMPLO', 'USD', 1000, 2000, 3400, 400), account('PENSION EJEMPLO', 'DOP', 180000, 90000, 276000, 6000),
    account('AHORRO EJEMPLO', 'DOP', 0, 60000, 60600, 600, { status: 'savings', gainUsd: 10, dividends: 600, from: o.from || '' }), account('AHORRO USD', 'USD', 0, 200, 200, '', { status: 'savings', gainUsd: '', from: o.from || '' }),
    of(YC, { year: 2026, account: 'INVESTED + SAVINGS', cur: 'USD', endUsd: 9210 }), of(YC, { year: 2025, account: 'TOTAL', status: 'final', endUsd: 1, startUsd: 1, gainUsd: 1 })];
  const held = (ticker, unrealized) => of(YP, { year: 2026, account: 'BROKER EJEMPLO', kind: 'Stock/ETF', ticker, unrealized, unrealizedPct: unrealized / 1000 });
  const positions = [h.plain(h.get('YEAR_POSITIONS_HEADERS')), of(YP, { year: 2026, account: 'TOTAL', unrealized: 900 }), held('AAA', 300), held('BBB', -120), held('CCC', 40), held('DDD', 0.2), held('EEE', '')];
  const history = [h.plain(h.get('HISTORY_HEADERS') || [])].concat([[2026, 9, 1], [2026, 9, 30], [2026, 10, 31], [2026, 12, 31], [2027, 1, 5]].map((d, i) => [h.date(...d), 'TOTAL', '', '', '', 1000 * (i + 1), '']));
  const inCtx = v => { const list = h.ctx.eval ? v : v; return list; };
  return h.ctx.yearlyInvestments(2026, inCtx(years), positions, history, { usdRate: 60, kinds: { 'pension ejemplo': 'Pension', 'broker ejemplo': 'Broker' } });
}
test('investments and savings come from Investment Years, each figure as it says it', () => {
  const { h } = book([]), iv = h.plain(investments(h));
  assert.deepEqual([iv.final, iv.start, iv.end, iv.gain, iv.all, iv.savingsUsd, iv.note], [true, 4000, 8000, 500, 9210, 1210, '']);
  assert.deepEqual(iv.accounts.map(a => [a.account, a.value, a.pension]), [['PENSION EJEMPLO', 4600, true], ['BROKER EJEMPLO', 3400, false]]);
  near(iv.putIn, 2000, 'the pension comes off the salary before the net income'); near(iv.savedIn, 1000 + 200);
  assert.deepEqual(iv.savings.map(s => [s.account, s.end, s.interest]), [['AHORRO EJEMPLO', 60600, 600], ['AHORRO USD', 200, null]]);
  assert.deepEqual([iv.best.map(p => p.ticker), iv.worst.map(p => p.ticker)], [['AAA', 'CCC'], ['BBB']]);
  assert.deepEqual(iv.months, [{ month: 8, value: 2000 }, { month: 9, value: 3000 }, { month: 11, value: 4000 }], 'the last day of each month');
  assert.equal(h.ctx.yearlyInvestments(2024, [h.get('YEARS_HEADERS')], [[]], [[]], { usdRate: 60, kinds: {} }), null, 'a year without a record');
});

test('where the net income went adds up to it, or says by how much it did not', () => {
  const rows = [[2026, 1, 5, RENT, 300000], [2026, 1, 5, FOOD, 200000]].concat(Array.from({ length: 11 }, (_, i) => [2026, i + 2, 5, '', 1000])), b = book(rows), iv = investments(b.h);
  const f = b.yearly(2026, [2027, 1, 17], { investments: iv }).flow, by = Object.fromEntries(f.parts.map(p => [p.key, p.value]));
  assert.deepEqual(by, { fixed: 300000, variable: 200000, open: 11000, invested: 120000, saved: 72000, rest: 1200000 - 703000 }); assert.equal(f.over, 0);
  const over = b.yearly(2026, [2027, 1, 17], { investments: iv, netIncomeDop: 50000 }).flow;
  near(over.over, 703000 - 600000); assert.ok(over.parts.every(p => p.key !== 'rest'));
  assert.match(b.mail(2026, [2027, 1, 17], { investments: iv, netIncomeDop: 50000 }).html, /RD\$103,000 more: that came from money you already had/);
  assert.equal(b.yearly(2026, [2027, 1, 17], { netIncomeDop: 0 }).flow, null, 'no income in the setup');
});

test('investments and savings together stand out: the total, in pesos too, and the part of each', () => {
  const b = book([[2026, 1, 5, FOOD, 1000]]), iv = investments(b.h), mail = m => b.mail(2026, [2027, 1, 17], { investments: m }), one = mail(iv);
  const panel = one.html.slice(one.html.indexOf('Investments and savings together'), one.html.indexOf('For 2027'));
  for (const part of ['US$9,210.00', 'RD$552,600', 'US$8,000.00', '87%', 'US$1,210.00', '13%', 'width="87%"']) assert.ok(panel.includes(part), part);
  assert.ok(one.html.indexOf('AHORRO EJEMPLO') < one.html.indexOf('Investments and savings together'), 'under the accounts it adds up');
  assert.match(one.text, /Investments and savings together: US\$9,210\.00, about RD\$552,600/);
  assert.doesNotMatch(mail(Object.assign({}, iv, { all: null })).html, /savings together/, 'the record does not have the sum yet');
  const none = mail(Object.assign({}, iv, { savingsUsd: 0 })).html; assert.match(none, /savings together/); assert.doesNotMatch(none.slice(none.indexOf('savings together')), /width="(99|100|0|1)%"/, 'nothing saved: no bar of one color');
});

test('the tiles are short enough for three of them on a phone', () => {
  const { h } = book([]), short = v => h.ctx.summaryUsdShort(v);
  assert.deepEqual([24380, 9960, -41.2, 999.6, 999700, 1250000, 0, -3410].map(v => short(v)), ['US$24K', 'US$10K', '\u2212US$41', 'US$1000', 'US$1.0M', 'US$1.3M', 'US$0', '\u2212US$3.4K']); assert.equal(h.ctx.summaryUsdShort(24380, true), 'US$24.4K');
  const b = book(YEAR), html = b.mail(2026, [2027, 1, 17], { investments: Object.assign(investments(b.h), { end: 124380, all: 131900, gain: -13410 }) }).html;
  const tiles = [...html.matchAll(/font-size:19px;font-weight:700;color:#[0-9A-F]{6};margin:4px 0 2px;white-space:nowrap">([^<]*)</gi)].map(m => m[1].replace(/&#\d+;/g, '-'));
  assert.equal(tiles.length, 6); assert.ok(tiles.every(t => t.length <= 8), tiles.join(' '));
  // the twelve months of a whole year of investments: "24K" each; a few of them say more
  const months = n => b.mail(2026, [2027, 1, 17], { investments: Object.assign(investments(b.h), { months: Array.from({ length: n }, (_, i) => ({ month: i, value: 24380 })) }) }).html.split('Value at the end of each month')[1];
  assert.equal((months(12).match(/>24K</g) || []).length, 12); assert.equal((months(4).match(/>24\.4K</g) || []).length, 4);
});

test('what the money moved to savings leaves out is said: before the first balance known', () => {
  const b = book(Array.from({ length: 12 }, (_, i) => [2026, i + 1, 5, FOOD, 1000])), of = from => b.mail(2026, [2027, 1, 17], { investments: investments(b.h, { from: b.h.date(...from) }) }).html;
  assert.match(of([2026, 9, 30]), /Savings count from Sep 30, their first known balance/); assert.doesNotMatch(of([2025, 12, 31]), /first known balance/);
  assert.match(of([2025, 12, 31]), /What was left over is that, plus what you invested and saved/);
});

/* ---------- the email ---------- */
test('the email: every part in both bodies, not cut by Gmail, nothing that is not ASCII or that a store could inject', () => {
  const b = book(YEAR.concat([[2026, 8, 8, FOOD, 90000, { name: 'TIENDA <b>&MAS' }]])), iv = investments(b.h), mail = b.mail(2026, [2027, 1, 17], { investments: iv });
  for (const title of ['The year in numbers', 'Where your net income went', 'Month by month', 'Where it went', 'Each category, month by month', 'What changed', 'Top stores', 'Whom you sent the most money to', 'Biggest purchases', 'Subscriptions',
    'Your days', 'Cards and banks', 'Investments', 'Savings accounts', 'For 2027']) assert.ok(mail.html.includes(title), title);
  for (const line of [/^2026: RD\$/, /Month by month:/, /Top stores:/, /Investments: US\$8,000\.00 · gain \+US\$500\.00/, /AHORRO EJEMPLO: RD\$60,600 \(RD\$600 of interest/, /For 2027:/, /https:\/\/d\.example/]) assert.match(mail.text, line);
  assert.ok(mail.html.length < 95000, 'Gmail cuts an email past 102 KB: ' + mail.html.length);
  assert.doesNotMatch(mail.html, /[^\x00-\x7F]/); assert.doesNotMatch(mail.html, /TIENDA <b>/); assert.match(mail.html, /TIENDA &lt;b&gt;&amp;MAS/);
  assert.doesNotMatch(mail.html + mail.text + mail.subject, /NaN|undefined|Infinity|\[object/);
  assert.match(mail.subject, /^2026: RD\$[\d,]+ spent · /); assert.doesNotMatch(mail.html, /Not final yet|so far/);
});

test('a record that is not final says what it waits for; one with nothing yet still goes out', () => {
  const b = book(YEAR), waiting = investments(b.h, { status: 'preliminary', notes: 'Waiting for PENSION EJEMPLO. Closes from 2027-01-08' });
  const mail = b.mail(2026, [2026, 12, 28], { investments: waiting });
  assert.match(mail.html, /Not final yet\. Waiting for PENSION EJEMPLO\. Closes from Jan 8, 2027\./); assert.match(mail.subject, /^2026 so far: /);
  const empty = book([]).mail(2026, [2026, 12, 28], { netIncomeDop: 0 });
  assert.doesNotMatch(empty.html + empty.text, /NaN|undefined|Infinity/); assert.doesNotMatch(empty.html, /Top stores|Investments</);
});

test('what it recommends: the money you were short of, the months over the income, what is left to categorize', () => {
  const tips = (rows, more) => book(rows).yearly(2026, [2027, 1, 17], more).recommendations.map(r => r.text).join('\n');
  const all = tips([[2026, 1, 5, FOOD, 150000], [2026, 2, 5, RENT, 80000], [2026, 3, 5, 'Unclassified', 900], [2026, 3, 5, '', 400]], { netIncomeDop: 50000 });
  assert.match(all, /You spent RD\$81,300 more than your net income in 2026/); assert.match(all, /2 months went over your net income: January, February/);
  assert.match(all, /Groceries was what you spent the most on after the fixed costs: RD\$150,000\. Spending 10% less on it would leave you RD\$15,000 a year/);
  assert.match(all, /1 transfer without a category \(RD\$400\) and RD\$900 in Unclassified/);
  assert.match(tips([[2026, 1, 5, FOOD, 40000], [2026, 2, 5, FOOD, 40000]]), /You kept 60% of your net income: RD\$120,000/);
});

/* ---------- sending it ---------- */
const TICKED = [['notifyYearly', 'true']], TWO = [[2025, 12, 5, FOOD, 100], [2026, 3, 5, FOOD, 100], [2027, 1, 5, FOOD, 100]];
test('it goes out in January only, when it is ticked; an error is thrown again, for Google to tell', () => {
  const run = (now, config) => { const b = book(TWO, { now, config }); b.h.ctx.sendYearlySummary(); return b.mock.gmail.sent.map(m => m.subject.slice(0, 11)); };
  assert.deepEqual(run('2027-01-17', TICKED), ['2026: RD$10']);
  assert.deepEqual(run('2027-02-17', TICKED), [], 'its trigger fires on the 17th of every month');
  assert.deepEqual([run('2027-01-17'), run('2027-01-17', [['notifyYearly', 'false']])], [[], []], 'a setup saved before this version: off');
  const b = book(TWO, { now: '2027-01-17', config: TICKED }); b.mock.services.GmailApp.sendEmail = () => { throw new Error('quota'); };
  assert.throws(() => b.h.ctx.sendYearlySummary(), /yearly summary was not sent: Error: quota.*Send Yearly Summary Now/);
});

test('the menu: the last complete year; the one ending, from December 25; the only one there is', () => {
  const which = (rows, now) => { const b = book(rows, { now }); b.h.ctx.sendYearlySummaryNow(); return b.mock.gmail.sent[0].subject.split(':')[0]; };
  assert.deepEqual(['2027-01-03', '2026-12-24', '2026-12-25', '2026-12-31'].map(now => which(TWO, now)), ['2026', '2025', '2026 so far', '2026 so far']);
  assert.equal(which(TWO.slice(1, 2), '2026-08-03'), '2026 so far', 'no 2025 to send');
});

test('it asks for the records of its own year, the cards and the promotions; a sheet that fails does not stop it', () => {
  const b = book(TWO, { now: '2027-01-17' }), asked = []; b.h.ctx.yearlyInvestmentsData = (year, usd) => { asked.push(year, typeof usd); throw new Error('no sheet'); };
  b.h.ctx.sendYearlySummaryNow();
  assert.deepEqual(asked, [2026, 'number']); assert.equal(b.mock.gmail.sent.length, 1);
});

/** The Setup Wizard's window (as in v301): its script on simple elements. */
function wizard(h, mock) {
  h.ctx.openSetupWizard();
  const html = mock.ui.dialogs[mock.ui.dialogs.length - 1].html, els = {}, timers = [], page = { html, closed: false };
  const make = () => ({ value: '', checked: false, disabled: false, textContent: '', innerHTML: '', className: '', style: {}, children: [], on: {}, options: [], addEventListener(e, f) { this.on[e] = f; },
    appendChild(x) { this.children.push(x); }, insertBefore() {}, removeChild() {}, setAttribute() {}, getAttribute: () => '', scrollIntoView() {}, querySelector: () => make(), querySelectorAll: () => [] });
  const el = id => els[id] || (els[id] = make());
  const runner = (ok, fail) => new Proxy({}, { get: (_, name) => name === 'withSuccessHandler' ? f => runner(f, fail) : name === 'withFailureHandler' ? f => runner(ok, f)
    : (...args) => { const r = h.ctx[name](...args.map(a => (a === undefined ? a : vm.runInContext('(' + JSON.stringify(a) + ')', h.ctx)))); if (ok) ok(r === undefined ? r : JSON.parse(JSON.stringify(r))); } });
  const box = vm.createContext({ console, setTimeout: f => { timers.push(f); }, clearTimeout() {}, google: { script: { run: runner(), host: { close: () => { page.closed = true; } } } },
    document: { getElementById: el, createElement: make, querySelectorAll: () => [], querySelector: () => make() } });
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach(m => vm.runInContext(m[1], box));
  page.el = el; page.refresh = () => vm.runInContext('refresh()', box);
  page.save = () => { el('dedManual').checked = true; el('setupForm').on.submit({ preventDefault() {} }); timers.splice(0).forEach(f => f()); return el('status').textContent + el('status').innerHTML; };
  return page;
}
test('the Setup Wizard: ticked, it is saved, scheduled on the 17th, said in View Config and checked by Start here; it can be taken off', () => {
  const { h, mock } = book(TWO), on = () => h.plain(h.ctx.getConfig()).notifyYearly, triggers = () => mock.triggers.filter(t => t.handler === 'sendYearlySummary').map(t => [t.monthDay, t.hour]);
  let page = wizard(h, mock);
  assert.match(page.html, /id="notifyYearly"[\s\S]{0,160}on January 17/);
  assert.deepEqual([page.el('notifyYearly').checked, on()], [false, false]);
  page.refresh(); const hidden = page.el('notifyBox').style.display; page.el('notifyYearly').checked = true; page.refresh();
  assert.notEqual(page.el('notifyBox').style.display, hidden, 'its recipient and hour are shown with only this one ticked');
  const said = page.save(); assert.deepEqual([page.closed, on()], [true, true], said);
  assert.equal(triggers().length, 1); assert.equal(triggers()[0][0], 17);
  wizard(h, mock).save(); assert.equal(triggers().length, 1, 'saved again: still one, not two emails');
  const step = () => h.plain(h.ctx.startHereStatus(h.date(2027, 1, 3, 9))).steps.find(s => s.id === 'yearlyEmail');
  assert.equal(step().status || step().state, 'done');
  h.ctx.viewConfig(); assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Yearly summary: on — January 17/);
  mock.triggers.splice(mock.triggers.findIndex(t => t.handler === 'sendYearlySummary'), 1);
  assert.equal(step().status || step().state, 'error');
  page = wizard(h, mock); assert.equal(page.el('notifyYearly').checked, true, 'opened again');
  page.el('notifyYearly').checked = false; page.save();
  assert.deepEqual([on(), triggers(), step()], [false, [], undefined]);
});

/* ---------- Year-end Positions: the account and the Kind said once ---------- */
function positions() {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services, now: '2026-12-29' });
  const row = (account, t, q, p) => [h.date(2026, 2, 2), account, 'Snapshot', t, q, p, q ? q * p : p, '', 'USD', 'manual', '', ''];
  const rows = [row('ALPHA', 'AAA', 10, 100), row('ALPHA', 'BBB', 5, 80), row('ALPHA', 'ETHUSD', 1, 900), row('ALPHA', 'CASH', '', 950), row('BETA', 'CCC', 2, 300), row('BETA', 'DDD', 2, 200)];
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  h.ctx.readDashboardRates = () => ({ USD: 60, EUR: 70, COP: 60 }); h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Year-end Positions'), read = () => h.plain(sheet._rows(18)).filter(r => r[0]);
  const style = () => h.ctx.styleInvestmentSheets(), formats = () => h.plain(sheet.getRange(2, 1, read().length + 3, 18).getNumberFormats());
  return { h, mock, sheet, read, style, formats, seen: () => read().map((r, i) => r.slice(0, 4).map((v, c) => (formats()[i][c] === ';;;' ? '' : v)).join('|')) };
}
test('the account and its Kind are said where each group starts, and are still in every row', () => {
  const b = positions(); b.style();
  assert.deepEqual(b.seen(), ['2026|TOTAL||', '2026|ALPHA|Cash|CASH', '||Stock/ETF|AAA', '|||BBB', '||Crypto|ETHUSD', '2026|BETA|Stock/ETF|CCC', '|||DDD'], 'a new account says its Kind again');
  assert.ok(b.read().every(r => r[0] === 2026 && r[1]) && b.read().slice(1).every(r => r[2]), 'only out of sight');
  assert.ok(b.formats().every(r => r.slice(3).every(f => f !== ';;;')), 'nothing else is hidden');
});

test('said again where a group starts now; and no hidden text left under a list that got shorter', () => {
  const b = positions(); b.style();
  const at = b.read().findIndex(r => r[3] === 'BBB') + 2; b.sheet.getRange(at, 3).setValue('Crypto'); b.style();
  assert.equal(b.seen()[at - 2], '||Crypto|BBB'); assert.equal(b.seen()[at - 1], '|||ETHUSD');
  const rows = b.h.plain(b.sheet._rows(18)).filter(r => r[0]); b.sheet.getRange(2, 1, rows.length, 18).setValues(rows.slice(0, 3).concat(rows.slice(3).map(r => r.map(() => '')))); b.style();
  assert.deepEqual(b.seen(), ['2026|TOTAL||', '2026|ALPHA|Cash|CASH', '||Stock/ETF|AAA']);
  assert.ok(b.formats().slice(3).every(r => r.every(f => f !== ';;;')));
});
