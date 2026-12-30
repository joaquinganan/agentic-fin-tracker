'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.193 (asked: a record of each year's investment results, with what they were in): "By year" works every year out again at every
// update, so one that had ended could still change. Investment Years and Year-end Positions keep it. Every figure is invented.
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.006, (msg || '') + ' ' + a + ' / ' + b);
const rowOf = h => (y, m, d, account, type, o = {}) => [h.date(y, m, d), account, type, o.t || '', o.q || '', o.p || '', o.amount || '', o.fee || '', o.cur || 'USD', 'manual', '', ''];

/* ---------- (1) By year: what made an ended year change ---------- */
function pure() {
  const h = load({ now: '2027-09-15' }), row = rowOf(h), head = h.plain(h.get('LEDGER_HEADERS'));
  const history = [['Date', 'Account', 'Ticker', 'Quantity', 'Price', 'Value', 'Change'], [h.date(2027, 1, 1), 'BROKER', 'XYZ', 8, 150, 1200, '']];
  const year = (rows, y, o) => h.plain(h.ctx.investmentYears([head].concat(rows), history, { BROKER: 1300, FUND: 12000 },
    Object.assign({ usdRate: 60, today: '2027-09-15', savings: [] }, o))).find(x => x.year === y);
  return { h, row, year };
}
const BROKER = row => [row(2026, 1, 1, 'BROKER', 'Snapshot', { t: 'XYZ', q: 10, p: 90, amount: 900 }), row(2026, 1, 1, 'BROKER', 'Snapshot', { t: 'ABC', q: 5, p: 100, amount: 500 }),
  row(2026, 5, 4, 'BROKER', 'Sell', { t: 'XYZ', q: 2, p: 120, amount: 240 }), row(2026, 9, 1, 'BROKER', 'Sell', { t: 'ABC', q: 5, p: 130, amount: 650 })];

test('a Snapshot made the next year does not take an ended year\'s realized P/L away', () => {
  const { row, year } = pure(), rows = BROKER(row), later = row(2027, 8, 1, 'BROKER', 'Snapshot', { t: 'XYZ', q: 8, p: 160, amount: 720 });
  near(year(rows, 2026).realized, 60 + 150);
  const y = year(rows.concat([later]), 2026);
  near(y.realized, 60 + 150, 'ABC, sold out before that Snapshot, keeps its cost');
  assert.deepEqual([y.sales, y.salesNoCost, y.accounts[0].sales], [2, 0, 2]);
});

test('an account whose only Snapshot is a later one still works its sales back from it', () => {
  const { row, year } = pure();
  const y = year([row(2026, 2, 1, 'BROKER', 'Sell', { t: 'XYZ', q: 2, p: 120, amount: 240 }), row(2027, 1, 20, 'BROKER', 'Snapshot', { t: 'XYZ', q: 8, p: 150, amount: 720 })], 2026);
  near(y.realized, 60);
});

const FUND = row => [row(2026, 1, 1, 'FUND', 'Valuation', { amount: 600000, cur: 'DOP' }), row(2026, 7, 2, 'FUND', 'Deposit', { amount: 61000, cur: 'DOP' }),
  row(2026, 12, 31, 'FUND', 'Valuation', { amount: 720000, cur: 'DOP' })];
test('pesos at each date\'s rate: an ended year no longer moves with today\'s', () => {
  const { row, year } = pure(), rates = { 2026: 60, 2027: 62 };
  for (const usdRate of [60, 70]) {
    const y = year(FUND(row), 2026, { usdRate, rates });
    near(y.startValue, 10000); near(y.endValue, 720000 / 62);
    near(y.netDeposits, 1000, 'July 2, half way: 61');
    near(y.gain, 720000 / 62 - 11000);
  }
  near(year(FUND(row), 2027, { usdRate: 70, rates }).startValue, 720000 / 62, 'and the next year starts where it ended');
  near(year(FUND(row), 2026, { rates: { 2027: 62 } }).startValue, 600000 / 62, 'only the last rate known: that one');
  near(year(FUND(row), 2026).startValue, 10000, 'none: today\'s, as before');
});

/* ---------- (2) the record of a year ---------- */
const HEAD = ['Date', 'Account', 'Ticker', 'Quantity', 'Price (US$)', 'Value (US$)', 'Day change'];
// what the brokers held on a day: [account, ticker, quantity, price, value]
const HELD = [['HAPI', 'VOO', 3.2, 640, 2048], ['HAPI', 'AAPL', 5, 268, 1340], ['HAPI', 'KO', 10, 71.5, 715], ['HAPI', 'BTCUSD', 0.007, 96000, 672], ['HAPI', 'CASH', '', '', 210],
  ['IBKR', 'VXUS', 20, 74, 1480], ['IBKR', 'JNJ', 5, 205.98, 1029.9], ['IBKR', 'CASH', '', '', 200.1]];
function ledger2026(row, o = {}) {
  const hapi = o.balanceOnly ? [row(2025, 12, 31, 'HAPI', 'Valuation', { amount: 3420 }), row(2026, 2, 2, 'HAPI', 'Snapshot', { t: 'VOO', q: 2, p: 600, amount: 1000 }),
    row(2026, 2, 2, 'HAPI', 'Snapshot', { t: 'AAPL', q: 5, p: 215, amount: 1025 }), row(2026, 2, 2, 'HAPI', 'Snapshot', { t: 'MCD', q: 5, p: 214, amount: 1000 }), row(2026, 2, 2, 'HAPI', 'Snapshot', { t: 'CASH', amount: 117.05 })]
    : [row(2026, 1, 1, 'HAPI', 'Snapshot', { t: 'VOO', q: 2, p: 590, amount: 1000 }), row(2026, 1, 1, 'HAPI', 'Snapshot', { t: 'AAPL', q: 5, p: 212, amount: 1025 }),
      row(2026, 1, 1, 'HAPI', 'Snapshot', { t: 'MCD', q: 5, p: 212.59, amount: 1000 }), row(2026, 1, 1, 'HAPI', 'Snapshot', { t: 'CASH', amount: 117.05 })];
  return hapi.concat([
    row(2026, 3, 2, 'HAPI', 'Deposit', { amount: 900 }), row(2026, 3, 10, 'HAPI', 'Buy', { t: 'VOO', q: 1.2, p: 606.67, amount: 728 }), row(2026, 4, 6, 'HAPI', 'Buy', { t: 'KO', q: 10, p: 62, amount: 620 }),
    row(2026, 8, 14, 'HAPI', 'Sell', { t: 'MCD', q: 5, p: 225.6, amount: 1128 }), row(2026, 9, 1, 'HAPI', 'Buy', { t: 'BTCUSD', q: 0.007, p: 88000, amount: 616 }), row(2026, 6, 15, 'HAPI', 'Dividend', { t: 'VOO', amount: 22.4 }),
    row(2026, 6, 16, 'HAPI', 'Dividend', { t: 'AAPL', amount: 5.15 }), row(2026, 7, 1, 'HAPI', 'Dividend', { t: 'KO', amount: 6.6 }), row(2026, 7, 2, 'HAPI', 'Fee', { amount: 5.2 }),
    row(2026, 5, 4, 'IBKR', 'Deposit', { amount: 2500 }), row(2026, 5, 6, 'IBKR', 'Buy', { t: 'VXUS', q: 20, p: 68, amount: 1360, fee: 2.1 }), row(2026, 5, 7, 'IBKR', 'Buy', { t: 'JNJ', q: 5, p: 190, amount: 950, fee: 2 }),
    row(2026, 9, 20, 'IBKR', 'Dividend', { t: 'VXUS', amount: 11.7 }), row(2026, 9, 9, 'IBKR', 'Dividend', { t: 'JNJ', amount: 2.5 }),
    row(2025, 12, 31, 'My pension', 'Valuation', { amount: 384500, cur: 'DOP' }), row(2026, 7, 2, 'My pension', 'Deposit', { amount: 44000, cur: 'DOP' }), row(2026, 11, 30, 'My pension', 'Valuation', { amount: 463800, cur: 'DOP' }),
    row(2025, 12, 31, 'My fund', 'Valuation', { q: 1000, p: 150, cur: 'DOP' }), row(2026, 7, 2, 'My fund', 'Deposit', { amount: 30000, cur: 'DOP' }), row(2026, 12, 31, 'My fund', 'Valuation', { q: 1216.25, p: 160, cur: 'DOP' })]);
}
const DECEMBER = row => [row(2026, 12, 31, 'My pension', 'Deposit', { amount: 4000, cur: 'DOP' }), row(2026, 12, 31, 'My pension', 'Valuation', { amount: 471900, cur: 'DOP' })];
const KINDS = { hapi: 'Broker', ibkr: 'Broker', 'my pension': 'Pension', 'my fund': 'Fund' };
function record(o = {}) {
  const h = load({ now: '2027-01-14' }), row = rowOf(h), rows = (o.rows || (r => ledger2026(r).concat(DECEMBER(r))))(row), [y, m, d] = o.day || [2027, 1, 1];
  const history = [HEAD].concat((o.held || HELD).map(x => [h.date(y, m, d), ...x, '']), (o.history || (() => []))(h));
  const r = h.ctx.yearRecord(2026, [h.plain(h.get('LEDGER_HEADERS'))].concat(rows), history, Object.assign({ today: '2027-01-14', usdRate: 66, savings: [], kinds: KINDS, rateStart: 63.1, rateEnd: 64.9 }, o.opts));
  if (!r) return { h, r };
  const YC = h.plain(h.get('YC')), YP = h.plain(h.get('YP')), as = (C, list) => Array.from(list, x => Object.fromEntries(Object.keys(C).map(k => [k, x[C[k]] && typeof x[C[k]] === 'object' ? h.ctx.normalizeDateForCompare(x[C[k]]) : x[C[k]]])));
  const years = as(YC, r.years), positions = as(YP, r.positions);
  return { h, r, years, positions, of: n => years.find(x => x.account === n), at: (a, t) => positions.find(x => x.account === a && x.ticker === t) };
}

test('a year: a row per account in its currency and in US$, and a TOTAL they add up to', () => {
  const { r, years, of } = record(), t = of('TOTAL');
  assert.deepEqual(years.map(x => [x.account, x.status, x.cur]), [['TOTAL', 'final', 'USD'], ['HAPI', '', 'USD'], ['IBKR', '', 'USD'], ['My fund', '', 'DOP'], ['My pension', '', 'DOP']]);
  const a = of('HAPI');
  [[a.start, 3420], [a.deposits, 900], [a.dividends, 34.15], [a.realized, 128], [a.fees, 5.2], [a.end, 4985], [a.gain, 665], [a.gainUsd, 665]].forEach(([x, y]) => near(x, y, 'HAPI'));
  const p = of('My pension');
  [[p.start, 384500], [p.deposits, 48000], [p.end, 471900], [p.gain, 39400], [p.startUsd, 384500 / 63.1], [p.endUsd, 471900 / 64.9]].forEach(([x, y]) => near(x, y, 'pension'));
  near(p.gainUsd, 471900 / 64.9 - 384500 / 63.1 - 44000 / 64 - 4000 / 64.9, 'July 2 is half way: 64');
  assert.ok(p.back > p.backUsd && p.backUsd > 0, 'the dollar went up: less in US$ than in pesos');
  near(of('My fund').end, 194600, 'units by their value');
  const i = of('IBKR');
  [[i.start, 0], [i.end, 2710], [i.gain, 210], [i.fees, 4.1]].forEach(([x, y]) => near(x, y, 'IBKR'));
  assert.equal(i.realized, '', 'nothing sold: empty, not zero');
  for (const k of ['startUsd', 'endUsd', 'gainUsd']) near(t[k], years.slice(1).reduce((s, x) => s + x[k], 0), k);
  near(Math.round((t.startUsd + t.deposits + t.gainUsd - t.endUsd) * 100) / 100 / 4, 0, 'four figures, each to the cent');
  [[t.dividends, 48.35], [t.realized, 128], [t.fees, 9.3]].forEach(([x, y]) => near(x, y, 'TOTAL'));
  assert.deepEqual([t.rateStart, t.rateEnd, a.from, a.to, p.to, t.notes], [63.1, 64.9, '2026-01-01', '2027-01-01', '2026-12-31', 'Closed 2027-01-14']);
  assert.equal(r.status, 'final');
});

test('what the money was in: every position, the one sold, the cash, the fund and the pension, adding up to the year', () => {
  const { positions, of, at } = record(), t = positions[0];
  near(t.value, of('TOTAL').endUsd); near(t.dividends, 48.35); near(t.realized, 128); assert.equal(t.weight, 1);
  near(t.gain, of('TOTAL').gainUsd + 9.3, 'the gain before fees');
  near(positions.slice(1).reduce((s, x) => s + x.weight, 0), 1);
  const v = at('HAPI', 'VOO');
  assert.deepEqual([v.kind, v.qty, v.average, v.cost, v.price, v.bought, v.unrealized], ['Stock/ETF', 3.2, 540, 1728, 640, 728, 320]);
  near(v.gain, 2048 + 22.4 - 728 - 1180, 'from the price of the Snapshot it began with');
  near(at('HAPI', 'KO').gain, 715 + 6.6 - 620); assert.equal(at('HAPI', 'KO').notes, 'Bought in 2026');
  const sold = at('HAPI', 'MCD');
  assert.deepEqual([sold.qty, sold.value, sold.sold, sold.realized, sold.cost, sold.notes], [0, 0, 1128, 128, '', 'Sold in full 2026-08-14']);
  near(sold.gain, 1128 - 1062.95);
  assert.deepEqual([at('HAPI', 'BTCUSD').kind, at('HAPI', 'CASH').kind, at('HAPI', 'CASH').value, at('HAPI', 'CASH').gain], ['Crypto', 'Cash', 210, '']);
  const f = positions.find(x => x.account === 'My fund'), p = positions.find(x => x.account === 'My pension');
  assert.deepEqual([f.kind, f.qty, p.kind, p.qty, p.notes], ['Fund', 1216.25, 'Pension', '', 'RD$471,900.00 at 64.90']);
  near(f.price * f.qty, f.value); near(f.gain, of('My fund').gainUsd);
  assert.deepEqual(positions.slice(1).map(x => x.account + ' ' + x.ticker), ['HAPI CASH', 'HAPI VOO', 'HAPI AAPL', 'HAPI KO', 'HAPI MCD', 'HAPI BTCUSD', 'IBKR CASH', 'IBKR VXUS', 'IBKR JNJ', 'My fund ', 'My pension ']);
});

test('held since before and its price of January 1 unknown: no gain is made up, for it nor for the year; what was bought in the year has it', () => {
  const { positions, at, of } = record({ rows: r => ledger2026(r, { balanceOnly: true }).concat(DECEMBER(r)) });
  near(of('HAPI').start, 3420);
  ['VOO', 'AAPL', 'MCD'].forEach(t => { assert.equal(at('HAPI', t).gain, '', t); assert.match(at('HAPI', t).notes, /Held before 2026$/); });
  near(at('HAPI', 'KO').gain, 101.6); near(at('IBKR', 'JNJ').gain, 1029.9 + 2.5 - 950);
  assert.deepEqual([positions[0].gain, positions[0].notes], ['', "3 positions without a Year gain: the whole year's is in Investment Years"]);
  near(at('HAPI', 'VOO').unrealized, 320, 'its cost is known all the same');
});

test('bought in the year and split later: still bought in the year, whatever the account began with', () => {
  const { at } = record({ held: HELD.concat([['HAPI', 'NVDA', 10, 150, 1500]]), rows: r => ledger2026(r, { balanceOnly: true }).concat(DECEMBER(r),
    [r(2026, 3, 12, 'HAPI', 'Buy', { t: 'NVDA', q: 1, p: 1200, amount: 1200 }), r(2026, 6, 10, 'HAPI', 'Split', { t: 'NVDA', q: 10 })]) }), n = at('HAPI', 'NVDA');
  near(n.gain, 300); assert.deepEqual([n.average, n.cost, n.notes], [120, 1200, 'Bought in 2026']);
});

test('the second year starts from Portfolio History\'s day, position by position, splits included', () => {
  const h = load({ now: '2028-01-14' }), row = rowOf(h), on = (y, list) => list.map(x => [h.date(y, 1, 1), 'HAPI', ...x, '']);
  const history = [HEAD].concat(on(2027, [['VOO', 3, 600, 1800], ['KO', 10, 70, 700], ['CASH', '', '', 100]]), on(2028, [['VOO', 9, 230, 2070], ['CASH', '', '', 790]]));
  const rows = [row(2026, 1, 1, 'HAPI', 'Snapshot', { t: 'VOO', q: 3, p: 500, amount: 1500 }), row(2026, 1, 1, 'HAPI', 'Snapshot', { t: 'KO', q: 10, p: 60, amount: 600 }), row(2026, 1, 1, 'HAPI', 'Snapshot', { t: 'CASH', amount: 100 }),
    row(2027, 6, 1, 'HAPI', 'Split', { t: 'VOO', q: 3 }), row(2027, 8, 1, 'HAPI', 'Sell', { t: 'KO', q: 10, p: 68, amount: 680 }), row(2027, 9, 1, 'HAPI', 'Dividend', { amount: 10 })];
  const r = h.ctx.yearRecord(2027, [h.plain(h.get('LEDGER_HEADERS'))].concat(rows), history, { today: '2028-01-14', usdRate: 66, savings: [], kinds: {}, rateStart: 0, rateEnd: 0 });
  const YP = h.plain(h.get('YP')), at = t => h.plain(r.positions).find(x => x[YP.ticker] === t);
  near(at('VOO')[YP.gain], 2070 - 1800); near(at('KO')[YP.gain], 680 - 700); near(at('KO')[YP.realized], 80);
  assert.deepEqual([at('CASH')[YP.dividends], at('CASH')[YP.gain], at('CASH')[YP.notes]], [10, 10, 'Interest, among the dividends']);
  near(h.plain(r.positions)[0][YP.gain], 260);
  assert.equal(r.status, 'final', 'nothing in pesos: no rate is asked for');
});

test('preliminary until every balance has its December, both rates are known and the first week has gone; after March, final with what there is', () => {
  const noDecember = r => ledger2026(r), get = (rows, opts) => { const x = record({ rows, opts }); return [x.r.status, x.of('TOTAL').notes]; };
  assert.deepEqual(get(noDecember), ['preliminary', 'Waiting for My pension']);
  assert.match(record({ rows: noDecember }).of('My pension').notes, /^Balance of 2026-11-30: December's is not in yet$|^Balance of 2026-11-30\. December's is not in yet$/);
  assert.deepEqual(get(undefined, { today: '2027-01-05' }), ['preliminary', 'Closes from 2027-01-08']);
  assert.deepEqual(get(undefined, { rateStart: 0 }), ['preliminary', 'Type the US$ rate of 2026-01-01 in Rate start']);
  assert.deepEqual(get(undefined, { rateEnd: 0, rateStart: 0 })[1], 'Type the US$ rate of 2026-01-01 in Rate start and the US$ rate of 2027-01-01 in Rate end');
  assert.deepEqual(get(noDecember, { today: '2027-04-01', rateStart: 0 }), ['final', 'Closed 2027-04-01. without a December value for My pension. not known: the US$ rate of 2026-01-01 in Rate start']);
  const x = record({ opts: { rateStart: 0 } });
  assert.equal(x.of('TOTAL').rateStart, ''); near(x.of('My pension').startUsd, 384500 / 64.9, 'meanwhile, the end rate for both');
});

test('no value near January 1: the account says so, the year has no total, and it stays preliminary', () => {
  const { r, of, positions } = record({ day: [2026, 12, 20] });
  assert.deepEqual([r.status, of('TOTAL').end, of('HAPI').end, of('HAPI').from], ['preliminary', '', '', '']);
  assert.match(of('HAPI').notes, /^No value near the start or the end of 2026/); near(of('HAPI').dividends, 34.15); near(of('My fund').end, 194600);
  assert.deepEqual([...new Set(positions.slice(1).map(x => x.account))], ['My fund', 'My pension']);
});

test('money in a broker and nothing bought yet: its cash is its value; a savings account counts in nothing', () => {
  const { of, positions } = record({ held: HELD.concat([['NEW', 'CASH', '', '', 500]]), opts: { savings: ['My savings'] },
    rows: r => ledger2026(r).concat(DECEMBER(r), [r(2026, 12, 1, 'NEW', 'Deposit', { amount: 500 }), r(2026, 12, 1, 'My savings', 'Valuation', { amount: 9999 })]) });
  assert.deepEqual([of('NEW').end, of('NEW').gain], [500, 0]);
  // v1.1.200 (asked): it has its row, apart (it had none): the TOTAL is still the investments alone
  assert.equal(of('My savings').status, 'savings'); near(of('TOTAL').end, positions[0].value); near(of('INVESTED + SAVINGS').end, of('TOTAL').end + 9999);
  assert.ok(!positions.some(x => x.account === 'My savings'));
});

test('a year in which nothing moved has its record too', () => {
  const { of, r } = record({ rows: r => [r(2025, 12, 31, 'My fund', 'Valuation', { q: 1000, p: 150, cur: 'DOP' }), r(2026, 12, 31, 'My fund', 'Valuation', { q: 1000, p: 160, cur: 'DOP' })], held: [] });
  assert.deepEqual([r.status, of('My fund').start, of('My fund').end, of('My fund').gain], ['final', 150000, 160000, 10000]);
});

test('nobody tracked anything that year: no record', () => {
  assert.equal(record({ rows: r => [r(2026, 12, 28, 'HAPI', 'Snapshot', { t: 'VOO', q: 1, p: 600, amount: 600 })] }).r, null);
  assert.equal(record({ rows: () => [] }).r, null);
});

/* ---------- (3) in the sheet ---------- */
/** A sheet with the ledger, the accounts and the brokers' days, on `now`. Another day is another load over the same sheet. */
function book(now, o = {}) {
  const mock = o.mock || makeServices({ ui: true }), h = load({ services: mock.services, now });
  if (!o.mock) {
    const rows = (o.rows || ledger2026)(rowOf(h));
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
    mock.ss.insertSheet('Investment Accounts').getRange(1, 1, 5, 5).setValues([['Account', 'Kind', 'Deposit keyword', 'Notes', 'Minimum balance (US$)'], ['HAPI', 'Broker', '', '', ''], ['IBKR', 'Broker', '', '', ''],
      ['My pension', 'Pension', '', '', ''], ['My fund', 'Fund', '', '', '']]);
    h.ctx.getOrCreateLedgerSheet().getRange(1, 1).getValue();
  }
  const rate = v => { h.ctx.readDashboardRates = () => ({ USD: v, EUR: 70, COP: 60 }); }, YC = h.plain(h.get('YC'));
  rate(o.rate || 64.9);
  const sheet = n => mock.ss.getSheetByName(n), rows = n => (sheet(n) ? h.plain(sheet(n)._rows(n === 'Investment Years' ? 21 : 18)) : []);
  const line = (y, a) => rows('Investment Years').find(r => r[0] === y && r[1] === a), cell = (y, a, k) => (line(y, a) || [])[YC[k]];
  const type = (y, k, v) => sheet('Investment Years').getRange(rows('Investment Years').findIndex(r => r[0] === y && r[1] === 'TOTAL') + 2, YC[k] + 1).setValue(v);
  const add = list => { const s = h.ctx.getOrCreateLedgerSheet(); s.getRange(s.getLastRow() + 1, 1, list.length, 12).setValues(list); };
  return { h, mock, rate, sheet, rows, line, cell, type, add, row: rowOf(h), YC };
}
const later = (b, now, o) => book(now, Object.assign({ mock: b.mock }, o));

test('from December 25 on, preliminary and new at every update; before, no sheet at all', () => {
  let b = book('2026-12-24');
  b.h.ctx.refreshHoldings();
  assert.deepEqual([b.sheet('Investment Years'), b.sheet('Year-end Positions')], [null, null]);
  b = later(b, '2026-12-29'); b.h.ctx.refreshHoldings();
  assert.deepEqual([b.cell(2026, 'TOTAL', 'status'), b.cell(2026, 'TOTAL', 'rateEnd')], ['preliminary', 64.9]);
  assert.deepEqual(b.rows('Investment Years').map(r => r[0]), [2026, 2026, 2026, 2026, 2026]);
  assert.match(b.cell(2026, 'TOTAL', 'notes'), /^Type the US\$ rate of 2026-01-01 in Rate start\. Waiting for My pension\. Closes from 2027-01-08$/);
  near(b.rows('Year-end Positions')[0][8], b.cell(2026, 'TOTAL', 'endUsd'));
  b = later(b, '2026-12-31', { rate: 65.5 }); b.h.ctx.refreshHoldings();
  assert.equal(b.cell(2026, 'TOTAL', 'rateEnd'), 65.5, 'still December: the last rate');
});

/** 2026 closed as a user would: the rate typed, January's run, the statement, and the week gone. */
function closed() {
  let b = book('2026-12-29'); b.h.ctx.refreshHoldings(); b.type(2026, 'rateStart', 63.1);
  b = later(b, '2027-01-01', { rate: 64.9 }); b.h.ctx.refreshHoldings();
  b = later(b, '2027-01-06', { rate: 70 }); b.h.ctx.refreshHoldings();
  assert.deepEqual([b.cell(2026, 'TOTAL', 'rateStart'), b.cell(2026, 'TOTAL', 'rateEnd'), b.cell(2026, 'TOTAL', 'status')], [63.1, 64.9, 'preliminary'], 'January 1\'s rate stays, and the one typed');
  b = later(b, '2027-01-14', { rate: 71 }); b.add(DECEMBER(b.row)); b.h.ctx.refreshHoldings();
  assert.deepEqual([b.cell(2026, 'TOTAL', 'status'), b.cell(2026, 'TOTAL', 'notes')], ['final', 'Closed 2027-01-14']);
  return b;
}

test('once final nothing changes it: another rate, a new Snapshot, a row corrected', () => {
  let b = closed();
  const years = JSON.stringify(b.rows('Investment Years')), positions = JSON.stringify(b.rows('Year-end Positions'));
  b = later(b, '2027-08-02', { rate: 80 });
  b.add([b.row(2027, 8, 1, 'HAPI', 'Snapshot', { t: 'VOO', q: 1, p: 700, amount: 100 }), b.row(2026, 11, 1, 'HAPI', 'Dividend', { t: 'VOO', amount: 500 })]);
  b.h.ctx.refreshHoldings();
  assert.equal(JSON.stringify(b.rows('Investment Years')), years); assert.equal(JSON.stringify(b.rows('Year-end Positions')), positions);
  // … and asked for, it is worked out again, with its own rates
  b.type(2026, 'status', 'preliminary'); b.h.ctx.refreshHoldings();
  assert.deepEqual([b.cell(2026, 'TOTAL', 'status'), b.cell(2026, 'TOTAL', 'rateStart'), b.cell(2026, 'TOTAL', 'rateEnd')], ['final', 63.1, 64.9]);
  near(b.cell(2026, 'HAPI', 'dividends'), 534.15); near(b.cell(2026, 'HAPI', 'realized'), 128, 'MCD, sold before the new Snapshot');
});

test('Holdings shows the year as it was kept, and the next one starts where it ended, at its rate', () => {
  const b = closed(), h = b.h.plain(b.h.ctx.refreshHoldings()), [now, y] = h.years;
  assert.deepEqual([now.year, now.running, y.year, y.status], [2027, true, 2026, 'final']);
  near(y.endValue, b.cell(2026, 'TOTAL', 'endUsd')); near(y.netDeposits, b.cell(2026, 'TOTAL', 'deposits')); near(y.periodReturn, b.cell(2026, 'TOTAL', 'backUsd'));
  near(now.startValue, y.endValue);
  const s = b.sheet('Holdings'), HC = b.h.plain(b.h.get('HC')), at = [...s.cells.entries()].find(([, v]) => v === '2026  ·  final')[0].split(',').map(Number);
  assert.equal(at[1], HC.ticker); near(s.getRange(at[0], HC.pl).getValue(), y.endValue);
  assert.match(s.getRange(at[0], HC.source).getNote(), /Kept in Investment Years\.$/);
  const p = y.accounts.find(a => a.account === 'My pension');
  near(p.netDeposits, p.endValue - p.startValue - p.gain); assert.equal(y.accounts.find(a => a.account === 'IBKR').sales, 0);
});

test('the next year goes over it and takes its rate; rows of yours, of other years, stay', () => {
  let b = closed();
  const mine = [2024, 'TOTAL', 'final', 'USD', 100, 0, 0, '', 0, 110, 10, 0.1, 100, 110, 10, 0.1, 58, 59, '', '', 'typed by hand'], s = b.sheet('Investment Years');
  s.getRange(s.getLastRow() + 1, 1, 1, 21).setValues([mine]);
  b = later(b, '2027-12-28', { rate: 67 }); b.h.ctx.refreshHoldings();
  assert.deepEqual([...new Set(b.rows('Investment Years').map(r => r[0]))], [2027, 2026, 2024]);
  assert.deepEqual([b.cell(2027, 'TOTAL', 'rateStart'), b.cell(2027, 'TOTAL', 'status'), b.cell(2026, 'TOTAL', 'status')], [64.9, 'preliminary', 'final']);
  assert.deepEqual(b.rows('Investment Years').pop(), mine);
  assert.deepEqual(b.h.plain(b.h.ctx.refreshHoldings()).years.map(y => y.year), [2027, 2026, 2024]);
});

test('nothing new, nothing written; and out of the season it is one read of the sheet', () => {
  let b = book('2026-12-29'); b.h.ctx.refreshHoldings(); b.h.logs.length = 0;
  b.h.ctx.refreshHoldings();
  assert.ok(!b.h.logs.some(l => /^🗓️/.test(l)), 'the same day again');
  b = closed(); b = later(b, '2027-06-10');
  const R = Object.getPrototypeOf(b.sheet('Investment Years').getRange(1, 1)), real = R.getValues, reads = [];
  R.getValues = function () { reads.push(this.sheet.name); return real.call(this); };
  try { b.h.ctx.refreshHoldings(); } finally { R.getValues = real; }
  assert.deepEqual([reads.filter(n => n === 'Investment Years').length, reads.filter(n => n === 'Year-end Positions').length], [1, 0]);
});

/** As v287: the run stopped right before its write number k. */
function cutAt(mock, k, fn) {
  const s = mock.ss.sheets[0], R = Object.getPrototypeOf(s.getRange(1, 1)), saved = ['setValues', 'setValue', 'clearContent'].map(n => [n, R[n]]);
  let n = 0;
  saved.forEach(([name, real]) => { R[name] = function (...a) { if (n++ >= k) throw new Error('CUT'); return real.apply(this, a); }; });
  try { fn(); } catch (error) { if (!/CUT/.test(String(error))) throw error; } finally { saved.forEach(([name, real]) => { R[name] = real; }); }
  return n > k;
}
test('cut at any write: the years before are there, and the next update finishes the year', () => {
  let cuts = 0;
  for (let k = 0; k < 12; k++) {
    let b = closed(); b = later(b, '2027-12-28', { rate: 67 });
    b.add([b.row(2027, 11, 30, 'My pension', 'Valuation', { amount: 500000, cur: 'DOP' }), b.row(2027, 11, 30, 'My fund', 'Valuation', { amount: 200000, cur: 'DOP' })]);
    const before = JSON.stringify(b.rows('Investment Years')), positions = JSON.stringify(b.rows('Year-end Positions'));
    const step = () => b.h.ctx.keepInvestmentYears(b.h.ctx.readLedger(b.sheet('Investment Ledger')), b.h.ctx.readHistory({}), { today: '2027-12-28', usdRate: 67, savings: [], kinds: {} });
    b.h.ctx.recordPortfolioHistory([{ account: 'HAPI', ticker: 'VOO', qty: 3.2, price: 650, value: 2080, dayChange: '' }, { account: 'IBKR', ticker: 'JNJ', qty: 5, price: 200, value: 1000, dayChange: '' }], '2027-12-28');
    const cut = cutAt(b.mock, k, step), only = n => JSON.stringify(b.rows(n).filter(r => r[0] === 2026));
    assert.equal(only('Investment Years'), before, 'cut ' + k); assert.equal(only('Year-end Positions'), positions, 'cut ' + k);
    step();
    near(b.rows('Year-end Positions').find(r => r[0] === 2027)[8], b.cell(2027, 'TOTAL', 'endUsd'));
    if (!cut) break;
    cuts++;
  }
  assert.ok(cuts >= 2, 'both sheets were cut before');
});

test('cut in the run that closes the year: never final without its positions', () => {
  let cuts = 0;
  for (let k = 0; k < 12; k++) {
    let b = book('2027-01-01'); b.h.ctx.refreshHoldings(); b.type(2026, 'rateStart', 63.1);
    b = later(b, '2027-01-14', { rate: 70 }); b.add(DECEMBER(b.row));
    const step = () => b.h.ctx.keepInvestmentYears(b.h.ctx.readLedger(b.sheet('Investment Ledger')), b.h.ctx.readHistory({}), { today: '2027-01-14', usdRate: 70, savings: [], kinds: KINDS });
    const cut = cutAt(b.mock, k, step), pension = () => b.rows('Year-end Positions').find(r => r[1] === 'My pension')[8];
    if (b.cell(2026, 'TOTAL', 'status') === 'final') near(pension(), 471900 / 64.9, 'cut ' + k);
    step();
    assert.equal(b.cell(2026, 'TOTAL', 'status'), 'final'); near(pension(), 471900 / 64.9);
    if (!cut) break;
    cuts++;
  }
  assert.ok(cuts >= 2);
});

test('the record starts with 2026, whatever the ledger has of the year before (asked)', () => {
  const b = book('2026-12-29', { rows: r => [r(2025, 3, 1, 'My fund', 'Valuation', { amount: 100000, cur: 'DOP' }), r(2025, 5, 1, 'My fund', 'Deposit', { amount: 20000, cur: 'DOP' })].concat(ledger2026(r)) });
  const h = b.h.plain(b.h.ctx.refreshHoldings());
  assert.ok(h.years.some(y => y.year === 2025), 'By year still works it out');
  for (const n of ['Investment Years', 'Year-end Positions']) assert.deepEqual([...new Set(b.rows(n).map(r => r[0]))], [2026], n);
});

test('positions that do not add up to the year are said, never hidden', () => {
  const b = book('2026-12-29'), real = b.h.ctx.yearRecord;
  b.h.ctx.yearRecord = (...a) => { const r = real(...a); r.endValue += 25; return r; };
  assert.ok(b.h.plain(b.h.ctx.refreshHoldings()).warnings.some(w => /^Year-end Positions 2026: its positions add up to US\$[\d.]+ and Investment Years says US\$[\d.]+$/.test(w)));
});

test('it fails: Holdings is updated all the same, and says it', () => {
  const b = book('2026-12-29');
  b.h.ctx.yearRecord = () => { throw new Error('boom'); };
  const h = b.h.plain(b.h.ctx.refreshHoldings());
  assert.ok(h.warnings.some(w => /Investment Years could not be updated: Error: boom/.test(w))); assert.ok(h.years.length);
});

test('the rate typed: its cell is not yellow any more after the next update', () => {
  let b = book('2026-12-29');
  const yellow = () => { b.h.ctx.styleTrackerSheets(); return b.sheet('Investment Years').styles.filter(x => x.m === 'setBackgrounds').pop().v[0][b.YC.rateStart] === b.h.get('DASH_THEME').input; };
  b.h.ctx.refreshHoldings(); assert.equal(yellow(), true);
  b.type(2026, 'rateStart', 63.1); b.h.ctx.refreshHoldings(); assert.equal(yellow(), false);
});

test('seen in the real sheet: the Status list only where it does something, not down every empty row; and a quantity of eight decimals fits', () => {
  const b = book('2026-12-29'); b.h.ctx.refreshHoldings(); b.h.ctx.styleTrackerSheets();
  const s = b.sheet('Investment Years'), col = b.YC.status + 1, of = m => s.styles.map((x, i) => ({ ...x, i })).filter(x => x.m === m && x.rect.c1 <= col && x.rect.c2 >= col);
  const cleared = of('clearDataValidations').pop(), lists = of('setDataValidation').filter(x => cleared && x.i > cleared.i);
  assert.ok(cleared && cleared.rect.r1 === 2 && cleared.rect.r2 === s.getMaxRows(), 'the ones a version before left in every row go');
  assert.deepEqual(lists.map(x => [x.rect.r1, x.rect.r2]), [[2, 2]], 'the TOTAL row');
  assert.ok(b.sheet('Year-end Positions').widths[5] >= '12,345,678.12345678'.length * 6);
});

test('an account whose name would be a formula is written as text', () => {
  const b = book('2026-12-29', { rows: r => ledger2026(r).map(x => x.map((v, i) => (i === 1 && v === 'IBKR' ? '=IBKR' : v))) });
  b.h.ctx.refreshHoldings();
  for (const n of ['Investment Years', 'Year-end Positions']) {
    assert.ok(b.rows(n).some(r => r[1] === 'IBKR'), n);
    assert.ok(!b.rows(n).some(r => r.some(v => typeof v === 'string' && /^[=+]/.test(v))), n);
  }
});

test('their look: pesos as pesos, the rate to type in yellow, both tabs after Holdings, visible, and kept by Reset System', () => {
  const b = book('2026-12-29'); b.h.ctx.refreshHoldings(); b.h.ctx.styleTrackerSheets(); b.h.ctx.ensureSheetOrder(); b.h.ctx.hideStorageSheets();
  const s = b.sheet('Investment Years'), rows = b.rows('Investment Years'), at = a => rows.findIndex(r => r[1] === a) + 2, fmt = (a, k) => s.getRange(at(a), b.YC[k] + 1).getNumberFormats()[0][0];
  assert.match(fmt('My pension', 'end'), /RD\$/); assert.match(fmt('My pension', 'endUsd'), /US\$/); assert.match(fmt('HAPI', 'gain'), /▲ US\$.*▼ US\$/);
  assert.match(fmt('TOTAL', 'backUsd'), /%/); assert.equal(fmt('HAPI', 'to'), 'yyyy-MM-dd');
  const bg = s.styles.filter(x => x.m === 'setBackgrounds').pop().v, input = b.h.get('DASH_THEME').input;
  assert.deepEqual([bg[0][b.YC.rateStart], bg[1][b.YC.rateStart] === input, bg[0][b.YC.rateEnd] === input], [input, false, false]);
  assert.deepEqual([s.frozenRows, s.frozenColumns], [1, 2]);
  assert.deepEqual(b.mock.ss.getSheets().filter(x => !x.isSheetHidden()).map(x => x.name).slice(0, 4), ['Holdings', 'Investment Years', 'Year-end Positions', 'Investment Ledger']);
  assert.ok(s.getTabColor() && b.sheet('Year-end Positions').getTabColor());
  b.h.logs.length = 0; b.h.ctx.styleTrackerSheets();
  assert.ok(b.h.logs.includes('🎨 Styled: none, nothing changed'), 'styled once');
  assert.ok(b.h.plain(b.h.ctx.runProtectedSheets()).includes('Investment Years'));
  b.h.ctx.resetSystem();
  assert.ok(b.sheet('Investment Years') && b.sheet('Year-end Positions'));
  assert.ok(['Investment Years', 'Year-end Positions'].every(n => b.mock.ui.alerts[0].includes(n)));
});

/* ---------- (4) seen with it in the real sheet: the tabs, two returns for one period, sheets styled for nothing ---------- */
const TABS = ['Dashboard', 'Transactions', 'Holdings', 'Investment Ledger', 'Portfolio History', 'Custom Rules', 'Configuration', 'Categories'];
function tabs(names, hidden) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services }), log = [];
  names.forEach(n => mock.ss.insertSheet(n));
  hidden.forEach(n => mock.ss.getSheetByName(n).hideSheet());
  mock.ss.active = mock.ss.getSheetByName('Dashboard');
  const S = Object.getPrototypeOf(mock.ss.sheets[0]), hide = S.hideSheet, activate = mock.ss.setActiveSheet;
  mock.ss.setActiveSheet = function (s) { log.push('open ' + s.name); return activate.call(this, s); };
  mock.ss.sheets.forEach(s => { s.hideSheet = function () { log.push('hide ' + s.name); return hide.call(this); }; });
  return { h, mock, log, order: () => mock.ss.getSheets().map(s => s.name), hidden: () => mock.ss.getSheets().filter(s => s.isSheetHidden()).map(s => s.name) };
}
test('two new tabs: only they are moved, and no hidden one is opened on the way', () => {
  const t = tabs(TABS.concat(['My notes', 'Year-end Positions', 'Investment Years']), ['Portfolio History', 'Configuration', 'Categories']);
  t.h.ctx.ensureSheetOrder();
  assert.deepEqual(t.order(), ['Dashboard', 'Transactions', 'Holdings', 'Investment Years', 'Year-end Positions', 'Investment Ledger', 'Portfolio History', 'Custom Rules', 'Configuration', 'Categories', 'My notes']);
  assert.deepEqual(t.log, ['open Investment Years', 'open Year-end Positions', 'open Dashboard']);
  t.log.length = 0; t.h.ctx.ensureSheetOrder();
  assert.deepEqual(t.log.filter(l => l !== 'open Dashboard'), [], 'in order: nothing');
});
test('any order ends in the right one, with the tabs in the way of yours where they were among them', () => {
  const all = Array.from(load({ services: makeServices({ ui: true }).services }).get('CANONICAL_SHEET_ORDER'));
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 25; k++) {
    const names = all.concat(['Mine', 'Mine too']).map(n => [rnd(), n]).sort((a, b) => a[0] - b[0]).map(x => x[1]), hidden = names.filter(n => n !== 'Dashboard' && rnd() < 0.4);
    const t = tabs(names, hidden); t.h.ctx.ensureSheetOrder();
    assert.deepEqual(t.order().filter(n => all.includes(n)), all); assert.deepEqual(t.hidden().sort(), hidden.slice().sort());
  }
});
test('a hidden tab that had to be moved is hidden again after another one is opened, whatever it says of itself', () => {
  const t = tabs(['Dashboard', 'Categories', 'Transactions', 'Holdings'], ['Categories']);
  t.mock.ss.getSheetByName('Categories').isSheetHidden = () => true;   // Apps Script may still say so once it is on screen
  t.h.ctx.ensureSheetOrder();
  assert.deepEqual(t.log, ['open Categories', 'open Dashboard', 'hide Categories']);
});

/** The menu's Refresh Investments over a book, with every data sheet there. */
function refreshed(b) {
  b.h.ctx.requireConfig = () => ({ email: 'user@example.com' });
  b.h.ctx.refreshInvestmentsNow();
  return b;
}
const styledNow = b => b.h.logs.filter(l => l.startsWith('🎨 Styled')).join(' ');
test('Refresh Investments hides the settings tabs again, and leaves the bank sheets alone', () => {
  const b = book('2026-12-29');
  b.mock.ss.insertSheet('Transactions'); b.h.ctx.initializeTransactionsSheet(); b.mock.ss.insertSheet('Categories');
  const tx = b.sheet('Transactions'), fitted = [], fit = b.h.ctx.autoFitColumns;
  b.h.ctx.autoFitColumns = (s, o) => { fitted.push(s.name); return fit(s, o); };
  const before = tx.styles.length;
  refreshed(b);
  assert.deepEqual(['Categories', 'Portfolio History', 'Investment Accounts'].map(n => b.sheet(n).isSheetHidden()), [true, true, true]);
  assert.deepEqual(['Holdings', 'Investment Years', 'Year-end Positions', 'Investment Ledger', 'Transactions'].map(n => b.sheet(n).isSheetHidden()), [false, false, false, false, false]);
  assert.equal(b.mock.ss.getActiveSheet().name, 'Holdings');
  assert.equal(tx.styles.length, before);
  assert.deepEqual(fitted.sort(), ['Investment Accounts', 'Investment Ledger', 'Portfolio History']);
  assert.match(styledNow(b), /Investment Years/);
});
test('Recategorize from the menu styles the bank sheets, not the investment ones that are already right', () => {
  const b = book('2026-12-29');
  b.mock.ss.insertSheet('Transactions'); b.h.ctx.initializeTransactionsSheet();
  refreshed(b); b.h.logs.length = 0;
  b.h.ctx.styleTrackerSheets(true);
  assert.match(styledNow(b), /Transactions/); assert.doesNotMatch(styledNow(b), /Investment|Year-end|Portfolio/);
});

test('new figures do not style the two sheets again; an account more, or its currency, does', () => {
  let b = refreshed(book('2026-12-29'));
  b = later(b, '2026-12-30', { rate: 65.5 }); b.h.logs.length = 0; refreshed(b);
  assert.ok(b.h.logs.some(l => /^🗓️ Investment Years: 2026 written/.test(l))); assert.doesNotMatch(styledNow(b), /Investment Years|Year-end/);
  b = later(b, '2026-12-31', { rate: 65.5 }); b.add([b.row(2026, 12, 30, 'HAPI', 'Dividend', { t: 'NVDA', amount: 3 })]); b.h.logs.length = 0; refreshed(b);
  assert.match(styledNow(b), /Year-end Positions/, 'a row more'); assert.doesNotMatch(styledNow(b), /Investment Years/);
  // the same rows, one of them now in pesos
  const s = b.sheet('Investment Years'), r = b.rows('Investment Years').findIndex(x => x[1] === 'IBKR') + 2;
  s.getRange(r, b.YC.cur + 1).setValue('DOP'); b.h.logs.length = 0; b.h.ctx.styleTrackerSheets();
  assert.match(styledNow(b), /Investment Years/);
  // green and red follow the figure by themselves
  for (const n of ['Investment Years', 'Year-end Positions']) assert.equal(b.sheet(n).cfRules.filter(x => x.whenNumberGreaterThan === 0 || x.whenNumberLessThan === 0).length, 2, n);
});

test('one return for one period: Performance, its card and the emails take pesos at each date\'s rate, as By year', () => {
  const b = book('2026-12-29'); b.h.ctx.refreshHoldings(); b.type(2026, 'rateStart', 58);
  const h = b.h.plain(b.h.ctx.refreshHoldings()), y = h.years.find(x => x.year === 2026), pension = l => l.find(a => a.account === 'My pension');
  near(h.returns.total.gain, y.gain); assert.ok(Math.abs(h.returns.total.periodReturn - y.periodReturn) < 1e-9);
  near(pension(h.returns.accounts).startValue, 384500 / 58);
  for (const kind of ['daily', 'monthly']) {
    const mail = b.h.plain(b.h.ctx.investmentsReportData(kind, { rates: { USD: 64.9 }, month: b.h.date(2026, 12, 1) }));
    near(mail.returns.gain, h.returns.total.gain, kind); assert.ok(Math.abs(mail.returns.periodReturn - y.periodReturn) < 1e-5, kind + ': Portfolio History is kept to the cent');
  }
});
test('no rate kept yet: every return at today\'s, as before; and a date before the first rate known takes that one', () => {
  const { h, row } = pure(), head = h.plain(h.get('LEDGER_HEADERS')), of = (rows, o) => h.plain(h.ctx.computeReturns([head].concat(rows), { FUND: 12000 }, Object.assign({ usdRate: 60, today: '2027-09-15' }, o))).total;
  for (const o of [{}, { rates: {} }]) { near(of(FUND(row), o).startValue, 10000); near(of(FUND(row), o).netDeposits, 61000 / 60); }
  const old = [row(2024, 3, 1, 'FUND', 'Valuation', { amount: 580000, cur: 'DOP' }), row(2024, 9, 1, 'FUND', 'Deposit', { amount: 5800, cur: 'DOP' })];
  near(of(old, { rates: { 2026: 58, 2027: 62 } }).startValue, 10000); near(of(old, { rates: { 2026: 58, 2027: 62 } }).netDeposits, 100);
});
