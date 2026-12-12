'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.115, reported with a screenshot of Holdings: a pension's contributions shown as its "cash" among the positions;
// "Value (US$)" of the other accounts empty (and TOTAL INVESTED without them); the cards cut by the folded columns;
// the BHD fund's statement filed under a second account next to the user's own.
const LG_ROW = (h, d, account, type, ticker, qty, price, amount, cur, id) =>
  [h.date(2026, 11, d), account, type, ticker, qty, price, amount, '', cur, 'statement', '', id || ''];

test('an account kept by its balance has no cash: its deposits are inside the balance', () => {
  const { ctx, plain, date } = load();
  const h = { date };
  const values = [new Array(12).fill('h'),
    LG_ROW(h, 1, 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, 'USD'),
    LG_ROW(h, 2, 'HAPI', 'Deposit', '', '', '', 100, 'USD'),
    LG_ROW(h, 30, 'Pension', 'Valuation', '', '', '', 500000, 'DOP'),
    LG_ROW(h, 30, 'Pension', 'Deposit', '', '', '', 12000, 'DOP')];
  const r = plain(ctx.computeHoldings(values, { usdRate: 60, year: 2026 }));
  assert.deepEqual(r.cash.map(c => c.account), ['HAPI'], 'a broker\'s deposit is cash; the pension\'s is in its balance');
  assert.equal(r.totals.contributionsYtd.DOP, 12000, 'still counted as deposited this year');
  assert.deepEqual(r.valuations.map(v => v.account), ['Pension']);
});

test('a named range is moved, never removed and made again (the formulas that name it would break)', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const s = mock.ss.insertSheet('X');
  h.ctx.setNamedRangeSafe(mock.ss, 'RATE_USD', s.getRange('A1'));
  let removed = 0;
  const remove = mock.ss.removeNamedRange.bind(mock.ss);
  mock.ss.removeNamedRange = n => { removed++; return remove(n); };
  h.ctx.setNamedRangeSafe(mock.ss, 'RATE_USD', s.getRange('B2'));
  assert.equal(removed, 0);
  const r = mock.ss.getRangeByName('RATE_USD');
  assert.deepEqual([r.getRow(), r.getColumn()], [2, 2]);
});

function holdings() {
  const mock = makeServices();
  const h = load({ services: mock.services });
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 3, 12).setValues([
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 10, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 27), 'Pension', 'Valuation', '', '', '', 600000, '', 'DOP', 'manual', '', '']]);
  h.ctx.refreshHoldings();
  return { h, sheet: mock.ss.getSheetByName('Holdings') };
}

test('Holdings: the rate falls back to the one the build read; the cards sit off the folded columns', () => {
  const { sheet } = holdings();
  const cells = [...sheet.cells.entries()].map(([k, v]) => ({ r: +k.split(',')[0], c: +k.split(',')[1], v: String(v) }));
  const usd = cells.find(x => /^=IF\(S\d+="DOP",IFERROR\(D\d+\/IFERROR\(1\*RATE_USD,/.test(x.v));   // v1.1.119: currency hidden in S, value in D
  assert.ok(usd, 'Value (US$) with the fallback');
  assert.match(usd.v, /IFERROR\(1\*RATE_USD,\d+(\.\d+)?\)/, 'a number, not ""');
  const folded = c => sheet.getColumnGroupDepth(c) > 0;
  const cards = sheet.merges.filter(m => m.r1 === 4);   // merged across, row by row
  assert.ok(cards.length >= 5);
  for (const m of cards) for (let c = m.c1; c <= m.c2; c++) if (folded(c)) assert.ok(m.c2 - m.c1 >= 2 && !folded(m.c1), 'card at ' + m.c1 + ' starts on a folded column');
  assert.ok([2, 4, 9, 11, 13, 15].every(c => !folded(c)), 'v1.1.117: B · D · I · K · M · O');
});

test("the BHD fund's statement goes to the user's only BHD fund account, whatever its name", () => {
  const { ctx } = load();
  const pick = (accounts, fund) => ctx.fundStatementAccount(accounts, fund);
  assert.equal(pick([{ account: 'HAPI', kind: 'Broker' }, { account: 'BHD Liquidity Fund', kind: 'Fund' }], 'BHD LIQUIDEZ'), 'BHD Liquidity Fund');
  assert.equal(pick([{ account: 'Fondo Liquidez BHD', kind: 'Fund' }, { account: 'BHD Plazo', kind: 'Fund' }], 'BHD LIQUIDEZ'), 'Fondo Liquidez BHD', "the fund's word first");
  assert.equal(pick([{ account: 'BHD A', kind: 'Fund' }, { account: 'BHD B', kind: 'Fund' }], 'BHD LIQUIDEZ'), 'BHD Liquidez', 'two of the issuer: its own name');
  assert.equal(pick([], 'BHD LIQUIDEZ'), 'BHD Liquidez');
});
