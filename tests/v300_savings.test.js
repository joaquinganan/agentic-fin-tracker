'use strict';
// v1.1.200 (asked): the savings accounts in Investment Years, under the TOTAL and apart from it. Every figure is invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

const near = (a, b, msg) => assert.ok(typeof a === 'number' && Math.abs(a - b) < 0.006, (msg || '') + ' ' + a + ' / ' + b);
const BOTH = 'INVESTED + SAVINGS', PESOS = 'BDI Savings DOP', DOLLARS = 'BDI Savings USD';
// [day, account, balance, currency, read from a statement]
const BALANCES = [['2026-09-30', PESOS, 20000, 'DOP', true], ['2026-10-31', PESOS, 26180, 'DOP', true], ['2026-12-31', PESOS, 31450, 'DOP', true],
  ['2026-09-30', DOLLARS, 0, 'USD', true], ['2026-12-31', DOLLARS, 802.7, 'USD', true]];
// as BDI's statement is saved: the interest, received; what was withheld from it, sent. [day, merchant, type, amount, currency]
const INTEREST = [['2026-09-30', 'CAPITALIZACION DE INTERESES', 'Incoming', -90, 'DOP'], ['2026-09-30', 'Retención de intereses', 'Transfer', 9, 'DOP'],   // in the first balance already
  ['2026-10-31', 'CAPITALIZACION DE INTERESES', 'Incoming', -200, 'DOP'], ['2026-10-31', 'Retención de intereses', 'Transfer', 20, 'DOP'],
  ['2026-12-31', 'CAPITALIZACION DE INTERESES', 'Incoming', -300, 'DOP'], ['2026-12-31', 'Retención de intereses', 'Transfer', 30, 'DOP'],
  ['2026-11-30', 'CAPITALIZACION DE INTERESES', 'Incoming', -3, 'USD'], ['2026-11-30', 'Retención de intereses', 'Transfer', 0.3, 'USD'],
  ['2026-11-12', 'Interes Mes Corriente', 'Transaction', 700, 'DOP'], ['2026-11-14', 'INTERESES', 'Transaction', 700, 'DOP'], ['2026-11-13', 'INTERESANTE EJEMPLO', 'Incoming', -5000, 'DOP']];   // a card's interest; a name that begins like it

function book(now, o = {}) {
  const mock = o.mock || makeServices({ ui: true }), h = load({ services: mock.services, now }), on = k => h.date(...k.split('-').map(Number));
  const add = list => { const s = h.ctx.getOrCreateLedgerSheet(); s.getRange(s.getLastRow() + 1, 1, list.length, 12).setValues(list); };
  const balance = ([day, account, value, cur, read]) => [on(day), account, 'Valuation', '', '', '', value, '', cur, read ? 'statement' : 'manual', '', read ? 'savings:' + account + ':' + day : ''];
  const addInterest = list => { const tx = mock.ss.getSheetByName('Transactions'), rows = list.map(([day, merchant, type, amount, cur], i) => { const x = new Array(15).fill(''); x[0] = on(day); x[1] = 'BDI';
    x[2] = x[6] = merchant; x[3] = amount; x[4] = cur; x[5] = type === 'Incoming' ? 'Exclude' : 'Bank fees & taxes'; x[11] = type; x[12] = 'm-' + day + i; return x; });
    if (rows.length) tx.getRange(tx.getLastRow() + 1, 1, rows.length, 15).setValues(rows); };
  if (!o.mock) {
    add([[on('2026-01-01'), 'ALPHA', 'Snapshot', 'AAA', 10, 100, 1000, '', 'USD', 'manual', '', ''], [on('2026-01-01'), 'ALPHA', 'Snapshot', 'CASH', '', '', 200, '', 'USD', 'manual', '', ''],
      ...(o.dollarsOnly ? [] : [[on('2025-12-31'), 'My fund', 'Valuation', '', '', '', 60000, '', 'DOP', 'manual', '', ''], [on('2026-12-31'), 'My fund', 'Valuation', '', '', '', 66000, '', 'DOP', 'manual', '', '']])]
      .concat((o.balances || BALANCES).map(balance)));
    const list = [['Account', 'Kind', 'Deposit keyword', 'Notes', 'Minimum (US$)'], ['ALPHA', 'Broker', '', '', ''], ['My fund', 'Fund', '', '', '']].concat((o.accounts || [DOLLARS, PESOS]).map(a => [a, 'Savings', '', '', '']));
    mock.ss.insertSheet('Investment Accounts').getRange(1, 1, list.length, 5).setValues(list);
    mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
    addInterest(o.interest || INTEREST);
  }
  h.ctx.readDashboardRates = () => ({ USD: o.rate || 60, EUR: 70, COP: 60 });
  const YC = h.plain(h.get('YC')), sheet = () => mock.ss.getSheetByName('Investment Years');
  const rows = () => h.plain(sheet()._rows(21)).filter(r => r[0]), line = (y, a) => Object.fromEntries(Object.keys(YC).map(k => [k, (rows().find(r => r[0] === y && r[1] === a) || [])[YC[k]]]));
  const type = (y, k, v) => sheet().getRange(rows().findIndex(r => r[0] === y && r[1] === 'TOTAL') + 2, YC[k] + 1).setValue(v);
  const day = v => h.ctx.normalizeDateForCompare(v);
  return { h, mock, YC, sheet, rows, line, type, day, addBalances: list => add(list.map(balance)), addInterest, run: () => h.plain(h.ctx.refreshHoldings()) };
}
const later = (b, now, o) => book(now, Object.assign({ mock: b.mock }, o));
/** 2026 closed as a user would. */
function closed(o) {
  let b = book('2026-12-29', o); b.run(); b.type(2026, 'rateStart', 58);
  b = later(b, '2027-01-01'); b.run(); b = later(b, '2027-01-14'); b.last = b.run();
  return b;
}

test('a row per savings account under the TOTAL, with its interest as the result, and the sum of everything last', () => {
  const b = closed();
  assert.deepEqual(b.rows().map(r => [r[1], r[2]]), [['TOTAL', 'final'], ['ALPHA', ''], ['My fund', ''], [DOLLARS, 'savings'], [PESOS, 'savings'], [BOTH, '']]);
  const p = b.line(2026, PESOS), d = b.line(2026, DOLLARS), t = b.line(2026, 'TOTAL'), all = b.line(2026, BOTH);
  [[p.start, 20000], [p.dividends, 450], [p.gain, 450], [p.end, 31450], [p.deposits, 11000]].forEach(([x, y]) => near(x, y, 'pesos'));   // September's interest was in its first balance
  [[d.start, 0], [d.dividends, 2.7], [d.gain, 2.7], [d.end, 802.7], [d.deposits, 800]].forEach(([x, y]) => near(x, y, 'dollars'));
  near(p.endUsd, 31450 / t.rateEnd); assert.ok(p.startUsd > 20000 / t.rateEnd && p.startUsd < 20000 / t.rateStart, 'at the rate of its day, between both');
  assert.deepEqual([p.back, p.backUsd, d.back, d.backUsd, p.realized, p.fees], ['', '', '', '', '', ''], 'no return: money that comes and goes');
  assert.deepEqual([p.cur, d.cur, b.day(p.from), b.day(p.to)], ['DOP', 'USD', '2026-09-30', '2026-12-31']);
  assert.equal(p.notes, 'Interest RD$500.00, less RD$50.00 withheld', 'its days are in From and To');
  near(all.end, t.end + d.endUsd + p.endUsd); near(all.endUsd, all.end);
  assert.deepEqual([all.start, all.gain, all.back, all.dividends], ['', '', '', '']); assert.match(all.notes, /^No Start: BDI Savings USD, BDI Savings DOP had no balance near 2026-01-01/);
});

test('the TOTAL, By year and Year-end Positions are the ones there would be without savings', () => {
  const a = closed(), b = closed({ balances: [], accounts: [], interest: [] });
  assert.deepEqual(a.line(2026, 'TOTAL'), b.line(2026, 'TOTAL'));
  assert.deepEqual(a.last.years, b.last.years, 'the year kept, read back from the sheet');
  assert.deepEqual(a.last.years.find(y => y.year === 2026).accounts.map(x => x.account).sort(), ['ALPHA', 'My fund']);
  const positions = x => x.h.plain(x.mock.ss.getSheetByName('Year-end Positions')._rows(18));
  assert.deepEqual(positions(a), positions(b));
  assert.deepEqual(b.rows().map(r => r[1]), ['TOTAL', 'ALPHA', 'My fund'], 'no savings: nothing more than before');
});

test('a savings statement that is late does not hold the year: only those rows are completed when it arrives', () => {
  const late = BALANCES.filter(x => x[0] !== '2026-12-31' || x[1] !== PESOS), december = ['2026-12-31', PESOS, 31450, 'DOP', true];
  let b = closed({ balances: late }); const others = () => JSON.stringify(b.rows().filter(r => r[2] !== 'savings' && r[1] !== BOTH));
  let t = b.line(2026, 'TOTAL'), p = b.line(2026, PESOS); const was = others(), startUsd = p.startUsd;
  assert.deepEqual([t.status, t.notes], ['final', 'Closed 2027-01-14']);
  near(p.end, 26180); assert.equal(p.notes, "Without December's balance. Interest RD$200.00, less RD$20.00 withheld");
  b.addBalances([december, ['2026-12-31', 'My fund', 99000, 'DOP', false]]); b = later(b, '2027-02-10', { rate: 75 }); b.run();
  p = b.line(2026, PESOS); near(p.end, 31450); near(p.endUsd, 31450 / t.rateEnd, 'at the rate the year closed with'); near(p.startUsd, startUsd, 'and the one it started with'); near(p.gain, 450); assert.equal(p.notes, 'Interest RD$500.00, less RD$50.00 withheld');
  near(b.line(2026, BOTH).end, t.end + b.line(2026, DOLLARS).endUsd + p.endUsd); assert.equal(others(), was, 'a correction to an investment does not reach a final year');
  assert.deepEqual(b.rows().filter(r => r[0] === 2026).map(r => r[1]), ['TOTAL', 'ALPHA', 'My fund', DOLLARS, PESOS, BOTH]);
  b.addBalances([['2026-12-31', PESOS, 40000, 'DOP', true]]); b = later(b, '2027-02-20'); b.run(); near(b.line(2026, PESOS).end, 31450, 'complete: not touched again');
  b = closed({ balances: late }); b.addBalances([december]); b = later(b, '2027-03-31'); b.run(); near(b.line(2026, PESOS).end, 31450, 'the last day');
  b = closed({ balances: late }); b.addBalances([december]); b = later(b, '2027-04-01'); b.run(); near(b.line(2026, PESOS).end, 26180, 'too late');
  b = closed({ balances: BALANCES.filter(x => x[1] !== PESOS || x[0] === '2026-09-30') });                     // its last balance is of September
  assert.equal(b.line(2026, 'TOTAL').status, 'final'); assert.deepEqual([b.line(2026, PESOS).end, b.line(2026, BOTH).end], ['', '']); assert.equal(b.line(2026, PESOS).notes, 'No balance near the end of 2026');
  b.addBalances([december]); b = later(b, '2027-02-10'); b.run(); near(b.line(2026, BOTH).end, b.line(2026, 'TOTAL').end + b.line(2026, DOLLARS).endUsd + 31450 / b.line(2026, 'TOTAL').rateEnd);
});

test('a December balance typed by hand, and the statement with its interest later: the row takes it', () => {
  let b = closed({ balances: [['2026-09-30', PESOS, 20000, 'DOP', true], ['2026-12-31', PESOS, 31450, 'DOP', false]], accounts: [PESOS], interest: [] });
  assert.deepEqual([b.line(2026, PESOS).end, b.line(2026, PESOS).gain], [31450, '']);
  b.addInterest([['2026-12-31', 'CAPITALIZACION DE INTERESES', 'Incoming', -300, 'DOP']]); b = later(b, '2027-02-10'); b.run();
  assert.deepEqual([b.line(2026, PESOS).gain, b.line(2026, PESOS).deposits], [300, 11150]);
});

test('an account no longer there: its row of a closed year stays as it was', () => {
  let b = closed({ balances: BALANCES.filter(x => x[0] !== '2026-12-31') }); const was = JSON.stringify(b.rows());
  const drop = (name, column) => { const s = b.mock.ss.getSheetByName(name); for (let r = s.getLastRow(); r > 1; r--) if (s.getRange(r, column).getValue() === PESOS) s.deleteRow(r); };
  drop('Investment Ledger', 2); drop('Investment Accounts', 1); b.addBalances([['2026-12-31', DOLLARS, 802.7, 'USD', true]]); b = later(b, '2027-02-10'); b.run();
  assert.equal(JSON.stringify(b.rows()), was);
});

test('reported: the notes ran over the columns next to them. Their column fits them, up to a width, and the rest goes on another line', () => {
  const b = closed(), s = b.sheet(), at = b.YC.notes + 1, width = () => s.widths[at], style = () => { b.h.logs.length = 0; b.h.ctx.styleInvestmentSheets(); return b.h.logs.find(l => l.startsWith('🎨 Styled')); };
  const longest = () => Math.max(...b.rows().map(r => String(r[b.YC.notes]).length));
  style(); assert.ok(width() >= longest() * 5.7 && width() <= 560, longest() + ' letters, ' + width() + ' px'); const before = width();
  s.getRange(3, at).setValue('x'.repeat(longest() + 10)); assert.match(style(), /Investment Years/); assert.ok(width() >= longest() * 5.7 && width() > before);
  s.getRange(3, at).setValue('x '.repeat(200)); style(); assert.equal(width(), 560);
  const wrap = s.styles.filter(x => x.m === 'setWrap' && x.rect.c1 <= at && x.rect.c2 >= at).pop(); assert.ok(wrap && wrap.args[0] === true && wrap.rect.c1 === at && wrap.rect.r2 >= 9);
  assert.match(style(), /none/);
});

test('the next year starts where they ended, and the sum has its Start', () => {
  let b = closed(); const was = JSON.stringify(b.rows());
  b.addBalances([['2027-12-31', PESOS, 40000, 'DOP', true], ['2027-12-31', DOLLARS, 1000, 'USD', true], ['2027-12-31', 'My fund', 70000, 'DOP', false]]);
  b = later(b, '2027-12-31', { rate: 62 }); b.run();
  assert.equal(JSON.stringify(b.rows().filter(r => r[0] === 2026)), was, 'final: not touched');
  const p = b.line(2027, PESOS), all = b.line(2027, BOTH), t = b.line(2027, 'TOTAL'), before = b.line(2026, BOTH);
  near(p.start, 31450); near(p.startUsd, 31450 / t.rateStart); near(p.gain, 0); near(p.deposits, 8550);
  assert.equal(b.day(p.from), '2026-12-31'); near(all.start, before.end, 'one year to the next');
});

test('only the savings are in pesos: the year asks for its rate too, to say them in US$', () => {
  const b = book('2026-12-29', { dollarsOnly: true }); b.run();
  assert.match(b.line(2026, 'TOTAL').notes, /^Type the US\$ rate of 2026-01-01 in Rate start/);
  const c = book('2026-12-29', { dollarsOnly: true, accounts: [DOLLARS], balances: BALANCES.filter(x => x[1] === DOLLARS) }); c.run();
  assert.doesNotMatch(c.line(2026, 'TOTAL').notes, /Type the US/);
});

test('interest split in categories is counted once', () => {
  const h = load(), row = (id, amount, category) => { const x = new Array(15).fill(''); x[0] = h.date(2026, 10, 31); x[1] = 'BDI'; x[2] = 'CAPITALIZACION DE INTERESES'; x[3] = amount; x[4] = 'DOP'; x[5] = category; x[11] = 'Incoming'; x[12] = id; return x; };
  assert.deepEqual(h.plain(h.ctx.savingsInterest([row('m-1', -200, 'Split'), row('split:m-1:1', -150, 'Exclude'), row('split:m-1:2', -50, 'Exclude')])),
    [{ account: 'bdi savings dop', day: '2026-10-31', amount: 200 }]);
});

test('a balance typed by hand says no interest: neither it nor the deposits are made up', () => {
  const b = closed({ accounts: ['Other bank'], balances: [['2026-06-30', 'Other bank', 500, 'USD', false], ['2026-12-31', 'Other bank', 900, 'USD', false]], interest: INTEREST });
  const x = b.line(2026, 'Other bank');
  assert.deepEqual([x.start, x.end, x.deposits, x.dividends, x.gain], [500, 900, '', '', '']); assert.match(x.notes, /Its interest is not known/);
  near(b.line(2026, BOTH).end, b.line(2026, 'TOTAL').end + 900);
});

test('Transactions is read for the interest only while a year is open, and only with savings accounts', () => {
  const reads = (b, fn) => { const R = Object.getPrototypeOf(b.sheet().getRange(1, 1)), real = R.getValues; let n = 0;
    R.getValues = function () { if (this.sheet.name === 'Transactions' && this.numCols >= 15) n++; return real.call(this); };
    try { fn(); } finally { R.getValues = real; } return n; };
  const steady = b => reads(b, () => b.h.ctx.refreshHoldings());
  let b = closed(); const shut = steady(b);
  b.type(2026, 'status', 'preliminary'); assert.equal(steady(b), shut + 1);
  b = closed({ balances: BALANCES.filter(x => x[0] !== '2026-12-31' || x[1] !== PESOS) }); assert.equal(steady(b), shut + 1, 'closed, a savings balance still to come');
  b = closed({ balances: [], accounts: [] }); b.type(2026, 'status', 'preliminary'); assert.equal(steady(b), shut);
});

test('their look: pesos as pesos, the sum as the TOTAL is, and drawn again when they appear', () => {
  const b = closed(); b.h.ctx.styleInvestmentSheets();
  const s = b.sheet(), at = a => b.rows().findIndex(r => r[1] === a) + 2, of = (m, r, c) => s.styles.filter(x => x.m === m && x.rect.r1 <= r && x.rect.r2 >= r && x.rect.c1 <= c && x.rect.c2 >= c).pop();
  const back = a => { const x = of('setBackgrounds', at(a), 9); return (x.v || x.args[0])[at(a) - x.rect.r1][9 - x.rect.c1]; };
  assert.equal(back(BOTH), back('TOTAL')); assert.notEqual(back(PESOS), back('TOTAL'));
  const format = a => of('setNumberFormat', at(a), b.YC.end + 1).v; assert.match(format(PESOS), /RD\$/); assert.match(format(BOTH), /^"US\$"/);
  const lines = s.styles.filter(x => x.m === 'setBorder' && x.args[0] === true && x.rect.r1 === x.rect.r2).map(x => x.rect.r1);
  assert.ok([at('TOTAL'), at(DOLLARS), at(BOTH)].every(r => lines.includes(r)) && !lines.includes(at(PESOS)), 'a line where the savings start');
  // asked: a color for them too, in the account's cell alone. Their own ones: listed first, they move nobody else's
  const cell = a => ['setBackgrounds', 'setFontColors'].map(m => { const x = of(m, at(a), 2); return (x.v || x.args[0])[at(a) - x.rect.r1][2 - x.rect.c1]; }), names = ['ALPHA', 'My fund', DOLLARS, PESOS], colors = names.map(cell);
  assert.equal(new Set(colors.map(c => c[0])).size, 4, 'each its own'); assert.ok([DOLLARS, PESOS].every(a => cell(a)[0] !== back(a))); assert.equal(cell(BOTH)[0], back(BOTH));
  const accounts = b.mock.ss.getSheetByName('Investment Accounts'), kinds = [DOLLARS, 'ALPHA', PESOS, 'My fund'].map(a => [a, /BDI/.test(a) ? 'Savings' : a === 'ALPHA' ? 'Broker' : 'Fund', '', '', '']);
  accounts.getRange(2, 1, 4, 5).setValues(kinds); b.h.ctx.styleInvestmentSheets(); assert.deepEqual(names.map(cell), colors);
  const styled = () => { b.h.logs.length = 0; b.h.ctx.styleInvestmentSheets(); return b.h.logs.find(l => l.startsWith('🎨 Styled')); };
  assert.match(styled(), /none/); s.getRange(at(PESOS), b.YC.status + 1).setValue(''); assert.match(styled(), /Investment Years/);
});
