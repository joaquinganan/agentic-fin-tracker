'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.178 (asked: what happens to Holdings in 2027): the cards count the running year, so the year before was nowhere on the
// sheet. "By year" keeps every one. Figures invented.
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, (msg || '') + ' ' + a + ' / ' + b);
function setup() {
  const h = load();
  const row = (y, m, d, account, type, o = {}) => [h.date(y, m, d), account, type, o.t || '', o.q || '', o.p || '', o.amount || '', o.fee || '', o.cur || 'USD', 'manual', '', ''];
  const head = h.plain(h.get('LEDGER_HEADERS')), TOTAL = h.get('HISTORY_TOTAL');
  const years = (rows, history, current, today, savings) => h.plain(h.ctx.investmentYears([head].concat(rows),
    [['Date', 'Account', 'Ticker', 'Qty', 'Price', 'Value', 'Change']].concat(history.flatMap(([y, m, d, account, value]) =>
      [[h.date(y, m, d), account, 'XYZ', 1, value, value, ''], [h.date(y, m, d), TOTAL, '', '', '', value, '']])), current,
    { usdRate: 50, today, savings: savings || [] }));
  const of = (list, y) => list.find(x => x.year === y);
  return { h, row, head, years, of };
}
// a broker worth US$1,000 on December 31, 2025, and 2027 under way
const base = ({ row }) => [row(2025, 12, 31, 'BROKER', 'Valuation', { amount: 1000 }), row(2026, 1, 1, 'BROKER', 'Snapshot', { t: 'XYZ', q: 10, amount: 900 }),
  row(2026, 3, 2, 'BROKER', 'Dividend', { t: 'XYZ', amount: 12 }), row(2026, 4, 1, 'BROKER', 'Fee', { amount: 3 }),
  row(2026, 5, 4, 'BROKER', 'Sell', { t: 'XYZ', q: 2, p: 120, amount: 240 }), row(2027, 2, 1, 'BROKER', 'Dividend', { t: 'XYZ', amount: 7 })];

test('each year keeps its own figures; newest first', () => {
  const s = setup(), list = s.years(base(s), [[2027, 1, 1, 'BROKER', 1200]], { BROKER: 1260 }, '2027-02-15');
  assert.deepEqual(list.map(y => [y.year, y.running]), [[2027, true], [2026, false]]);
  const a = s.of(list, 2026), b = s.of(list, 2027);
  assert.deepEqual([a.dividends, a.fees, a.sales, b.dividends, b.fees, b.sales], [12, 3, 1, 7, 0, 0]);
  near(a.realized, 60);   // 240 − 2 × 90
});

test('the return of each year, from the value at the turn of the year; the running one to today', () => {
  const s = setup(), list = s.years(base(s), [[2026, 12, 28, 'BROKER', 5000], [2027, 1, 1, 'BROKER', 1200], [2027, 1, 3, 'BROKER', 7000]], { BROKER: 1260 }, '2027-02-15');
  near(s.of(list, 2026).periodReturn, 0.2, '2026');
  near(s.of(list, 2027).periodReturn, 0.05, '2027');
  assert.deepEqual([s.of(list, 2026).from, s.of(list, 2026).to, s.of(list, 2027).from], ['2025-12-31', '2027-01-01', '2027-01-01']);
});

test('a deposit is no return, in the year it was made and in the next', () => {
  const s = setup(), rows = base(s).concat([s.row(2027, 1, 20, 'BROKER', 'Deposit', { amount: 400 }), s.row(2027, 2, 10, 'BROKER', 'Withdrawal', { amount: 100 })]);
  const list = s.years(rows, [[2027, 1, 1, 'BROKER', 1200]], { BROKER: 1500 }, '2027-02-15');
  near(s.of(list, 2027).gain, 0);
  near(s.of(list, 2027).netDeposits, 300);
  near(s.of(list, 2026).netDeposits, 0);
  near(s.of(list, 2026).periodReturn, 0.2);
});

test('in the first year, the same return as Performance', () => {
  const s = setup(), rows = base(s).slice(0, 5).concat([s.row(2026, 6, 1, 'FUND', 'Valuation', { amount: 50000, cur: 'DOP' }),
    s.row(2026, 8, 1, 'FUND', 'Deposit', { amount: 10000, cur: 'DOP' }), s.row(2026, 11, 30, 'FUND', 'Valuation', { amount: 61000, cur: 'DOP' })]);
  const now = { BROKER: 1150, FUND: 1220 };
  const list = s.years(rows, [], now, '2026-12-18');
  const perf = s.h.plain(s.h.ctx.computeReturns([s.head].concat(rows), now, { usdRate: 50, today: '2026-12-18' })).total;
  near(s.of(list, 2026).periodReturn, perf.periodReturn);
  near(s.of(list, 2026).netDeposits, 200);
});

test('an account kept by its balance: a December statement read in January corrects the year, whatever the history said', () => {
  const s = setup(), fund = (y, m, d, type, amount) => s.row(y, m, d, 'FUND', type, { amount, cur: 'DOP' });
  const rows = [fund(2026, 1, 1, 'Valuation', 50000), fund(2026, 11, 30, 'Valuation', 52500), fund(2026, 12, 15, 'Deposit', 5000)];
  const history = [[2027, 1, 1, 'FUND', 1050]];
  // without it: up to November 30; the December deposit isn't in that balance, so it isn't subtracted from it either
  near(s.of(s.years(rows, history, { FUND: 1050 }, '2027-01-05'), 2026).periodReturn, 0.05);
  const list = s.years(rows.concat([fund(2026, 12, 31, 'Valuation', 60000)]), history, { FUND: 1200 }, '2027-01-12');
  near(s.of(list, 2026).gain, (60000 - 50000 - 5000) / 50);
  near(s.of(list, 2027).periodReturn, 0);
});

test('an account first tracked in the year, and one closed in it', () => {
  const s = setup(), rows = base(s).concat([s.row(2027, 2, 1, 'NEW', 'Deposit', { amount: 500 }), s.row(2027, 2, 2, 'NEW', 'Buy', { t: 'ABC', q: 5, p: 100, amount: 500 }),
    s.row(2025, 12, 31, 'OLD', 'Snapshot', { t: 'DEF', q: 1, p: 300, amount: 300 }), s.row(2027, 1, 15, 'OLD', 'Withdrawal', { amount: 300 })]);
  const list = s.years(rows, [[2027, 1, 1, 'BROKER', 1200], [2027, 1, 1, 'OLD', 300]], { BROKER: 1200, NEW: 500 }, '2027-02-15');
  near(s.of(list, 2027).gain, 0, 'the new one is a deposit, the closed one a withdrawal');
  near(s.of(list, 2026).periodReturn, 200 / 1300, 'the new one is not in 2026');
});

test('no value near the turn of the year: no return, and whose; savings are left out', () => {
  const s = setup(), rows = base(s).concat([s.row(2027, 1, 10, 'My savings', 'Deposit', { amount: 999 })]);
  const list = s.years(rows, [[2026, 12, 20, 'BROKER', 1100]], { BROKER: 1260 }, '2027-02-15', ['My savings']);
  list.forEach(y => { assert.equal(y.periodReturn, null); assert.deepEqual(y.missing, ['BROKER']); });
  assert.equal(s.of(list, 2027).netDeposits, 0);
  const before = s.years(base(s).concat([s.row(2025, 7, 1, 'BROKER', 'Dividend', { t: 'XYZ', amount: 4 })]), [], { BROKER: 1100 }, '2026-12-18');
  assert.deepEqual([s.of(before, 2025).dividends, s.of(before, 2025).periodReturn, s.of(before, 2025).missing], [4, null, []]);
  near(s.of(before, 2026).periodReturn, 0.1);
});

test('each account has its row: its own figures and return, adding up to the year', () => {
  const s = setup(), rows = base(s).concat([s.row(2026, 2, 1, 'FUND', 'Valuation', { amount: 50000, cur: 'DOP' }), s.row(2026, 12, 31, 'FUND', 'Valuation', { amount: 45000, cur: 'DOP' }),
    s.row(2026, 9, 1, 'FUND', 'Deposit', { amount: 5000, cur: 'DOP' })]);
  const y = s.of(s.years(rows, [[2027, 1, 1, 'BROKER', 1200]], { BROKER: 1260, FUND: 900 }, '2027-02-15'), 2026);
  assert.deepEqual(y.accounts.map(a => a.account), ['BROKER', 'FUND'], 'the largest first');
  const [b, f] = y.accounts;
  assert.deepEqual([b.dividends, b.fees, b.sales, f.dividends, f.fees, f.sales], [12, 3, 1, 0, 0, 0]);
  assert.deepEqual([b.startValue, b.endValue, b.gain, f.startValue, f.netDeposits, f.endValue, f.gain], [1000, 1200, 200, 1000, 100, 900, -200]);
  near(b.periodReturn, 0.2);
  for (const k of ['startValue', 'netDeposits', 'dividends', 'fees', 'realized', 'endValue', 'gain']) near(y[k], b[k] + f[k], k);
  near(y.startValue + y.netDeposits + y.gain, y.endValue);
});

test('one account without a value: its row says so, the others keep their return, the year has none', () => {
  const s = setup(), rows = base(s).concat([s.row(2026, 2, 1, 'FUND', 'Valuation', { amount: 50000, cur: 'DOP' }), s.row(2026, 3, 1, 'FUND', 'Deposit', { amount: 500, cur: 'DOP' })]);
  const y = s.of(s.years(rows, [[2027, 1, 1, 'BROKER', 1200]], { BROKER: 1260, FUND: 900 }, '2027-02-15'), 2026);
  assert.deepEqual([y.periodReturn, y.endValue, y.missing], [null, null, ['FUND']]);
  near(y.accounts.find(a => a.account === 'BROKER').periodReturn, 0.2);
  const f = y.accounts.find(a => a.account === 'FUND');
  assert.deepEqual([f.periodReturn, f.netDeposits], [null, 10]);
});

test('an account\'s realized P/L takes its splits', () => {
  const s = setup(), rows = [s.row(2026, 1, 5, 'BROKER', 'Buy', { t: 'XYZ', q: 1, p: 300, amount: 300 }), s.row(2026, 2, 5, 'BROKER', 'Split', { t: 'XYZ', q: 3 }),
    s.row(2026, 3, 5, 'BROKER', 'Sell', { t: 'XYZ', q: 1, p: 110, amount: 110 })];
  near(s.years(rows, [], { BROKER: 220 }, '2026-12-18')[0].accounts[0].realized, 10);
});

for (const size of ['FHD', 'WIDE']) {
  test(size + ': the table on Holdings, the width of the positions, over nothing else', () => {
    // v1.1.186: a set day — on January 1–3 today's value is the year's start
    const mock = makeServices({ ui: true }), h = load({ services: mock.services, now: '2026-12-18' });
    h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
    const y = 2026, row = (year, m, type, t, q, p, amount) => [h.date(year, m, 1), 'BROKER', type, t, q, p, amount, '', 'USD', 'manual', '', ''];
    const rows = [row(y - 1, 1, 'Snapshot', 'XYZ', 10, 60, 500), row(y - 1, 2, 'Dividend', 'XYZ', '', '', 25), row(y - 1, 3, 'Sell', 'XYZ', 1, 40, 40), row(y, 1, 'Fee', '', '', '', 2)];
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
    h.ctx.refreshHoldings();
    h.ctx.refreshHoldings();   // over itself: v1.1.190, only its figures…
    h.ctx.refreshHoldings(null, { redraw: true });   // …and rebuilt whole
    const sheet = mock.ss.getSheetByName('Holdings'), HC = h.plain(h.get('HC'));
    const at = pred => [...sheet.cells.entries()].filter(([, v]) => pred(String(v))).map(([k]) => k.split(',').map(Number));
    const title = at(v => v === '🗓️  By year');
    assert.deepEqual(title.map(x => x[1]), [HC.ticker], 'once, from B');
    const r = title[0][0], total = at(v => /^TOTAL · /.test(v))[0][0], notes = at(v => /^Notes — /.test(v))[0][0];
    if (size === 'WIDE') assert.equal(r, total + 2, 'right under the positions');
    else assert.ok(r > at(v => v === 'TOTAL INVESTED')[0][0] && r > at(v => v === 'Value over time')[0][0] + 7, 'under the two columns');
    const line = i => ['ticker', 'weightBar', 'weight', 'price', 'value', 'day', 'pl', 'plPct', 'source'].map(k => sheet.getRange(r + i, HC[k]).getValue());
    assert.deepEqual(line(1), ['Year  ·  account', 'Start', 'Net deposits', 'Dividends', 'Realized P/L', 'Fees', 'End', 'Gain', 'Return']);
    assert.deepEqual(line(2).slice(0, 6), [y + ' to date', '—', 0, 0, '—', 2]);
    assert.equal(line(3)[0], 'BROKER');
    assert.deepEqual(line(4), [String(y - 1), '—', 0, 25, -10, 0, '—', '—', '—']);
    assert.equal(line(5)[0], 'BROKER');
    assert.ok(notes > r + 5, 'the notes after it');
    assert.match(sheet.getRange(r + 4, HC.source).getNote(), /No value near the start or the end of \d+: BROKER/);
    if (size === 'FHD') for (let i = 1; i <= 5; i++) for (const c of [HC.avg, HC.cost, HC.div]) assert.equal(sheet.getRange(r + i, c).getValue(), '', 'nothing under the folded columns');
  });
}

test('the history of an earlier turn of the year is never taken for a later one', () => {
  const s = setup(), list = s.years(base(s), [[2026, 1, 1, 'BROKER', 1000]], { BROKER: 1260 }, '2027-02-15');
  list.forEach(y => { assert.equal(y.periodReturn, null, String(y.year)); assert.deepEqual(y.missing, ['BROKER']); });
});

test('a year without a return still takes the withdrawals off its net deposits', () => {
  const s = setup(), rows = base(s).concat([s.row(2025, 3, 1, 'BROKER', 'Deposit', { amount: 800 }), s.row(2025, 4, 1, 'BROKER', 'Withdrawal', { amount: 300 })]);
  const y = s.of(s.years(rows, [], { BROKER: 1100 }, '2026-12-18'), 2025);
  assert.deepEqual([y.periodReturn, y.netDeposits, y.accounts[0].netDeposits], [null, 500, 500]);
});

test('a past year with nothing but fees is not listed; with any other figure, or running, it is', () => {
  const s = setup(), listed = extra => s.years(base(s).slice(0, 2).concat(extra), [], { BROKER: 1100 }, '2026-12-18').map(y => y.year);
  const fee = s.row(2025, 5, 1, 'BROKER', 'Fee', { amount: 2 }), lost = s.row(2025, 6, 1, 'BROKER', 'Sell', { t: 'QRS', q: 1, p: 50, amount: 50 });
  assert.deepEqual(listed([fee, lost]), [2026], 'a sale with no known cost has no figure either');
  assert.deepEqual(listed([fee, s.row(2025, 6, 1, 'BROKER', 'Dividend', { t: 'XYZ', amount: 4 })]), [2026, 2025]);
  assert.deepEqual(listed([fee, s.row(2025, 6, 1, 'BROKER', 'Deposit', { amount: 90 })]), [2026, 2025]);
  assert.deepEqual(listed([s.row(2025, 6, 1, 'BROKER', 'Sell', { t: 'XYZ', q: 1, p: 120, amount: 120 })]), [2026, 2025], 'realized');
  assert.deepEqual(s.years([s.row(2026, 5, 1, 'BROKER', 'Fee', { amount: 2 })], [], { BROKER: 0 }, '2026-12-18').map(y => y.year), [2026]);
});
