'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.194 (asked): Year-end Positions grouped by account and Kind. They went by value alone, so the crypto was in among the stocks.
// Every figure is invented.
function book(extra = () => []) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services, now: '2026-12-29' });
  const row = (account, type, t, q, p, cur) => [h.date(2026, 2, 2), account, type, t, q, p, q && p ? q * p : p, '', cur || 'USD', 'manual', '', ''];
  const rows = [row('ALPHA', 'Snapshot', 'AAA', 10, 100), row('ALPHA', 'Snapshot', 'ETHUSD', 1, 900), row('ALPHA', 'Snapshot', 'BBB', 5, 80), row('ALPHA', 'Snapshot', 'SHIBUSD', 1000, 0.2),
    row('ALPHA', 'Snapshot', 'CASH', '', 950), row('ALPHA', 'Snapshot', 'OLD', 1, 50), [h.date(2026, 5, 5), 'ALPHA', 'Sell', 'OLD', 1, 60, 60, '', 'USD', 'manual', '', ''],
    row('BETA', 'Snapshot', 'CCC', 2, 300), row('BETA', 'Snapshot', 'CASH', '', 700), row('My fund', 'Valuation', '', '', 60000, 'DOP'),
    [h.date(2026, 11, 30), 'My fund', 'Valuation', '', '', '', 60000, '', 'DOP', 'manual', '', '']].concat(extra(row));
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  h.ctx.readDashboardRates = () => ({ USD: 60, EUR: 70, COP: 60 });
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Year-end Positions'), read = () => h.plain(sheet._rows(18)).filter(r => r[0]);
  return { h, mock, sheet, read, style: () => { h.logs.length = 0; h.ctx.styleInvestmentSheets(); return h.logs.find(l => l.startsWith('🎨 Styled')); } };
}

test('by account; in each its cash, then stocks and crypto by value; one sold in full last among its own', () => {
  const { read } = book();
  assert.deepEqual(read().map(r => [r[1], r[2], r[3]].join(' ').trim()), ['TOTAL', 'ALPHA Cash CASH', 'ALPHA Stock/ETF AAA', 'ALPHA Stock/ETF BBB', 'ALPHA Stock/ETF OLD', 'ALPHA Crypto ETHUSD', 'ALPHA Crypto SHIBUSD',
    'BETA Cash CASH', 'BETA Stock/ETF CCC', 'My fund Balance']);
});

test('a line where each group starts, a darker one where the account changes', () => {
  const b = book(); b.style();
  const lines = b.sheet.styles.filter(x => x.m === 'setBorder' && x.args[0] === true && x.rect.r1 === x.rect.r2).map(x => [b.read()[x.rect.r1 - 2].slice(1, 3).join(' ').trim(), x.args[6]]);
  const at = n => lines.find(l => l[0] === n);
  assert.deepEqual(lines.map(l => l[0]), ['TOTAL', 'ALPHA Cash', 'ALPHA Stock/ETF', 'ALPHA Crypto', 'BETA Cash', 'BETA Stock/ETF', 'My fund Balance']);
  assert.equal(at('BETA Cash')[1], at('My fund Balance')[1]); assert.equal(at('ALPHA Crypto')[1], at('BETA Stock/ETF')[1]);
  assert.notEqual(at('BETA Cash')[1], at('ALPHA Crypto')[1]);
});

test('the lines follow the groups: as many rows, but one now of another kind, and they are drawn again', () => {
  const b = book(); assert.match(b.style(), /Year-end Positions/); assert.match(b.style(), /none/);
  const at = b.read().findIndex(r => r[3] === 'BBB') + 2;
  b.sheet.getRange(at, 9).setValue(123); assert.match(b.style(), /none/, 'another figure: the same look');
  b.sheet.getRange(at, 3).setValue('Crypto'); assert.match(b.style(), /Year-end Positions/);
});

test('seen in the sheet: texts at the left and figures at the right, each header as its column; none centered', () => {
  const b = book(); b.style();
  const TEXT = { 'Investment Years': ['Year', 'Account', 'Status', 'Cur.', 'Notes'], 'Year-end Positions': ['Year', 'Account', 'Kind', 'Ticker', 'Notes'] };
  Object.keys(TEXT).forEach(name => {
    const s = b.mock.ss.getSheetByName(name), of = (r, c) => s.styles.filter(x => x.m === 'setHorizontalAlignment' && x.rect.r1 <= r && x.rect.r2 >= r && x.rect.c1 <= c && x.rect.c2 >= c).pop().v;
    const heads = s.getRange(1, 1, 1, name === 'Investment Years' ? 21 : 18).getValues()[0];
    heads.forEach((h, i) => { assert.equal(of(1, i + 1), TEXT[name].includes(h) ? 'left' : 'right', name + ' ' + h); assert.equal(of(3, i + 1), of(1, i + 1), h); });
  });
});

/* ---------- the accounts by what they are (reported from a mock-up: the fund was between two brokers) ---------- */
function kinds(h, mock, list) {
  const s = mock.ss.getSheetByName('Investment Accounts') || mock.ss.insertSheet('Investment Accounts');
  s.getRange(1, 1, list.length + 1, 5).setValues([['Account', 'Kind', 'Deposit keyword', 'Notes', 'Minimum balance (US$)']].concat(list.map(x => [x[0], x[1], '', '', ''])));
}
const KINDS = [['My pension', 'Pension'], ['Small fund', 'Fund'], ['My fund', 'fund'], ['ALPHA', 'Broker'],   // BETA, not written there: it holds stocks
   ['By balance', 'Broker'], ['Gold', 'Other']];
/** By value: the one of another kind, the pension, a fund, the brokers and a small fund. */
function mixed() {
  const more = (h, account, value, cur) => [[2, 2], [11, 30]].map(([m, d]) => [h.date(2026, m, d), account, 'Valuation', '', '', '', value, '', cur || 'USD', 'manual', '', '']);
  const b = book(); kinds(b.h, b.mock, KINDS);
  const s = b.h.ctx.getOrCreateLedgerSheet(), rows = [].concat(more(b.h, 'My pension', 900000, 'DOP'), more(b.h, 'My fund', 180000, 'DOP'), more(b.h, 'Small fund', 6000, 'DOP'), more(b.h, 'By balance', 500), more(b.h, 'Gold', 20000));
  s.getRange(s.getLastRow() + 1, 1, rows.length, 12).setValues(rows);
  b.h.ctx.refreshHoldings();
  return b;
}
const ORDER = ['ALPHA', 'BETA', 'By balance', 'My fund', 'Small fund', 'My pension', 'Gold'];

test('brokers, then funds, then pensions, then the rest, each by value: in both sheets, as Accounts in Holdings', () => {
  const b = mixed(), once = list => list.filter((x, i) => x && x !== 'TOTAL' && list.indexOf(x) === i);
  assert.deepEqual(once(b.read().map(r => r[1])), ORDER);
  assert.deepEqual(once(b.h.plain(b.mock.ss.getSheetByName('Investment Years')._rows(21)).map(r => r[1])), ORDER);
});

test('By year in Holdings still goes by value, the years kept too', () => {
  const b = mixed(), rows = b.h.plain(b.mock.ss.getSheetByName('Investment Years').getRange(1, 1, 9, 21).getValues());
  const kept = b.h.plain(b.h.ctx.yearFromRecord(2026, b.h.ctx.readYearRecords(rows)[2026])).accounts.map(a => a.endValue);
  assert.equal(kept.length, 7); assert.deepEqual(kept, kept.slice().sort((x, y) => y - x));
});

/* ---------- the look (asked, after seeing it in a mock-up) ---------- */
const lum = c => { const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** A record sheet as it is painted: its rows, with the background, the font color and the number format of each cell. */
function painted(b, name) {
  const s = b.mock.ss.getSheetByName(name), n = name === 'Investment Years' ? 21 : 18, last = m => b.h.plain(s.styles.filter(x => x.m === m).pop().v);
  const rows = b.h.plain(s._rows(n)).filter(r => r[0]), bg = last('setBackgrounds'), font = last('setFontColors'), formats = b.h.plain(s.getRange(2, 1, rows.length, n).getNumberFormats());
  return { s, rows, bg, font, formats, heads: b.h.plain(s.getRange(1, 1, 1, n).getValues())[0], at: a => rows.findIndex(r => r[1] === a) };
}

test('Status and both rates in the TOTAL row alone, the one they are read from', () => {
  const b = book(); b.style();
  const Y = painted(b, 'Investment Years'), [status, start, end] = ['Status', 'Rate start', 'Rate end'].map(x => Y.heads.indexOf(x));
  assert.deepEqual([Y.rows[0][status], Y.rows[0][end]], ['preliminary', 60]);
  Y.rows.slice(1).forEach(r => assert.deepEqual([r[status], r[start], r[end]], ['', '', ''], r[1]));
});

test('a zero is a dash, in US$ and in pesos; a gain or a return of zero still says so', () => {
  const b = book(); b.style();
  const Y = painted(b, 'Investment Years'), P = painted(b, 'Year-end Positions'), third = (t, r, head) => t.formats[t.at(r)][t.heads.indexOf(head)].split(';')[2];
  ['Start', 'Net deposits', 'Dividends', 'Fees', 'End'].forEach(x => ['ALPHA', 'My fund'].forEach(a => assert.equal(third(Y, a, x), '"—"', a + ' ' + x)));
  ['Value US$', 'Bought', 'Sold', 'Dividends'].forEach(x => assert.equal(third(P, 'ALPHA', x), '"—"', x));
  assert.match(Y.formats[Y.at('My fund')][Y.heads.indexOf('Fees')], /^"RD\$"/);
  assert.equal(third(Y, 'ALPHA', 'Return'), '0.0%'); assert.match(third(Y, 'My fund', 'Gain'), /RD\$/);
});

test('an account in US$: its four US$ columns repeat the others, so in grey, their gains too; pesos and TOTAL keep their colors', () => {
  const b = book(); b.style();
  const Y = painted(b, 'Investment Years'), cols = ['Start US$', 'End US$', 'Gain US$', 'Return US$'].map(x => Y.heads.indexOf(x)), grey = Y.font[0][Y.heads.indexOf('Notes')];
  cols.forEach(c => { assert.equal(Y.font[Y.at('ALPHA')][c], grey); assert.equal(Y.font[Y.at('BETA')][c], grey); assert.notEqual(Y.font[Y.at('My fund')][c], grey); assert.notEqual(Y.font[0][c], grey); });
  assert.notEqual(Y.font[Y.at('ALPHA')][Y.heads.indexOf('End')], grey);
  // the green and the red are conditional formats, which paint over the font color
  const signs = Y.s.getConditionalFormatRules().filter(r => 'whenNumberGreaterThan' in r || 'whenNumberLessThan' in r);
  const over = (a, head) => { const row = Y.at(a) + 2, c = Y.heads.indexOf(head) + 1; return signs.filter(r => r.ranges.map(g => g._rect()).some(g => g.r1 <= row && g.r2 >= row && g.c1 <= c && g.c2 >= c)).length; };
  assert.deepEqual(['Gain US$', 'Return US$'].map(x => ['TOTAL', 'ALPHA', 'BETA', 'My fund'].map(a => over(a, x))), [[2, 0, 0, 2], [2, 0, 0, 2]]);
  assert.deepEqual(['Gain', 'Return', 'Realized P/L'].map(x => over('ALPHA', x)), [2, 2, 2]);
});

test('no gridlines in either sheet', () => {
  const b = book(), hidden = [];
  ['Investment Years', 'Year-end Positions'].forEach(n => { const s = b.mock.ss.getSheetByName(n); s.setHiddenGridlines = v => { if (v === true) hidden.push(n); return s; }; });
  b.style(); assert.deepEqual(hidden, ['Investment Years', 'Year-end Positions']);
});

test('a color per account in its own cell, the same in both sheets, by its place in Investment Accounts; none for TOTAL or one not listed', () => {
  const b = mixed(); b.style();
  const Y = painted(b, 'Investment Years'), P = painted(b, 'Year-end Positions'), of = (t, a) => [t.bg[t.at(a)][1], t.font[t.at(a)][1]], listed = KINDS.map(x => x[0]);
  listed.forEach(a => { assert.deepEqual(of(Y, a), of(P, a), a); assert.ok(contrast(...of(Y, a)) >= 4.5, a); });
  assert.equal(new Set(listed.map(a => of(Y, a)[0])).size, listed.length, 'each its own');
  P.rows.forEach((r, i) => { if (r[1] === 'ALPHA') { assert.equal(P.bg[i][1], of(P, 'ALPHA')[0]); assert.notEqual(P.bg[i][2], P.bg[i][1], 'that cell alone'); } });
  assert.equal(Y.bg[0][1], Y.bg[0][4], 'TOTAL'); assert.equal(of(Y, 'BETA')[0], Y.bg[Y.at('BETA')][4], 'not in Investment Accounts');
  const tints = b.h.plain(b.h.get('ACCOUNT_TINTS')); assert.equal(new Set(tints.map(t => t[0])).size, tints.length); tints.forEach(t => assert.ok(contrast(t[0], t[1]) >= 4.5, t[0]));
  assert.deepEqual(listed.map(a => of(Y, a)), tints.slice(0, listed.length), 'the background and the font, in the order of the list');
});

test('a savings account moves nobody\'s color; the accounts in another order are painted again', () => {
  const b = mixed(), first = () => painted(b, 'Investment Years'), of = a => { const Y = first(); return Y.bg[Y.at(a)][1]; };
  b.style(); const [pension, small] = [of('My pension'), of('Small fund')];
  kinds(b.h, b.mock, [['My savings', 'Savings']].concat(KINDS)); assert.doesNotMatch(b.style(), /Investment Years|Year-end/); assert.equal(of('My pension'), pension);
  kinds(b.h, b.mock, [KINDS[1], KINDS[0]].concat(KINDS.slice(2), [['', '']])); assert.match(b.style(), /Investment Years, Year-end Positions/);
  assert.deepEqual([of('My pension'), of('Small fund')], [small, pension]);
});

test('one held before an account began within the year says from when', () => {
  const b = book(); const { ctx } = b.h;
  assert.equal(ctx.heldBefore(2026, '2025-12-31'), 'Held before 2026'); assert.equal(ctx.heldBefore(2026, '2026-01-02'), 'Held before 2026'); assert.equal(ctx.heldBefore(2026, '2026-05-04'), 'Held before 2026-05-04');
});
