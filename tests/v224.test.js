'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.124 (requested, mock approved): a wide layout for 2K / 4K screens (2560 wide), chosen in 📊 Tracker › 🖥️ Display
// size and kept in the script properties (the Setup Wizard rewrites Configuration). This version: the menu and Holdings —
// the positions with every column open (no folded avg cost / cost basis / dividends), and at their right, past the hidden
// helpers R:W, Other accounts, Performance and the value over time (X:AC); three more cards: cash, the day's movers and
// where it is. FHD stays as it was.
function book(size) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (size) h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 5, 12).setValues([
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'MSFT', 1, 400, 380, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 25, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 27), 'Liquidity fund', 'Valuation', '', 50, 2277.6, '', '', 'DOP', 'manual', '', ''],
    [h.date(2026, 9, 8), 'Pension fund', 'Valuation', '', '', '', 800000, '', 'DOP', 'manual', '', '']]);
  return { h, mock };
}
const cellsWith = (sheet, re) => [...sheet.cells.entries()].filter(([, v]) => re.test(String(v))).map(([k]) => k.split(',').map(Number));

test('the menu: 🖥️ Display size, FHD and 2K / 4K, each calling a function that exists', () => {
  const { h, mock } = book();
  h.ctx.onOpen();
  const menu = mock.ui.menus.find(m => m.caption === '📊 Tracker');
  const sub = menu.items.find(i => i.sub && i.sub.caption === '🖥️ Display size').sub;
  assert.deepEqual(sub.items.map(i => i.fn), ['setDisplaySizeFHD', 'setDisplaySizeWide']);
  sub.items.forEach(i => assert.equal(typeof h.ctx[i.fn], 'function'));
});

test('choosing 2K / 4K keeps it and rebuilds Holdings wide; FHD goes back', () => {
  const { h, mock } = book();
  h.ctx.getConfig = () => ({ email: 'user@example.com' });
  h.ctx.setDisplaySizeWide();
  assert.equal(h.ctx.displaySize(), 'WIDE');
  const sheet = mock.ss.getSheetByName('Holdings');
  assert.ok(cellsWith(sheet, /Performance/).some(([, c]) => c === 24), 'Performance in X');
  h.ctx.setDisplaySizeFHD();
  assert.equal(h.ctx.displaySize(), 'FHD');
  assert.ok(cellsWith(mock.ss.getSheetByName('Holdings'), /Performance/).some(([, c]) => c === 11), 'Performance in K');
});

test('FHD (the default): as before — avg cost / cost basis / dividends folded, Performance in K:P', () => {
  const { h, mock } = book();
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  assert.equal(sheet.getColumnGroupDepth(6), 1);
  assert.ok(cellsWith(sheet, /^📐  Performance$/).some(([, c]) => c === 11));
  assert.equal(cellsWith(sheet, /^CASH$|MOVERS/).length, 0);
});

test('wide: every column open, the right panel in X:AC past the hidden helpers, the notes across', () => {
  const { h, mock } = book('WIDE');
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  assert.ok(sheet.getMaxColumns() >= 30);
  assert.equal(sheet.getColumnGroupDepth(6), 0, 'avg cost not folded');
  const at = re => cellsWith(sheet, re)[0];
  assert.deepEqual(at(/^🏦  Accounts$/), [8, 24], 'Other accounts at the top of the panel');
  const perf = at(/^📐  Performance$/), value = at(/^Value over time$/);
  assert.equal(perf[1], 24); assert.equal(value[1], 24);
  assert.ok(perf[0] > 8 && value[0] > perf[0]);
  assert.equal(cellsWith(sheet, /^Where it is$/).length, 0, 'where it is is a card');
  // the US$ of Other accounts, past column Z: the formula names AC
  const usd = sheet.getRange(11, 29).getValue();   // the broker is in row 10 since v1.1.164
  assert.match(String(usd), /^=IF\(S11="DOP",IFERROR\(Y11\//);
  // TOTAL INVESTED and the portfolio card read AC
  assert.match(String(sheet.getRange(5, 2).getValue()), /^=AC\d+$/);
  const notes = at(/^Notes — how positions are computed/);
  assert.ok(sheet.merges.some(m => m.r1 === notes[0] && m.c1 === 2 && m.c2 === 16), 'notes B:P');
  assert.equal(sheet.widths[24], 150);   // v1.1.126: narrower, to fit 2560 (on purpose)
});

// found in the layout preview: the band, the warnings and the notes merged across the hidden helpers — the value-over-time
// data in U:V starts at row 1 and runs down every recorded day; and Other accounts shares its rows with the positions, so
// its hidden date can't go in R (the price's source text, read by the live-price wait)
test('wide: no merge crosses the hidden helpers R:W; the positions\' source text stays in R, the statement date goes to W', () => {
  const { h, mock } = book('WIDE');
  const hist = mock.ss.insertSheet('Portfolio History');
  hist.appendRow(['Date', 'Account', 'Ticker', 'Quantity', 'Price (US$)', 'Value (US$)', 'Day change']);
  for (let i = 0; i < 60; i++) hist.appendRow([h.date(2026, 9, 1 + i), 'TOTAL', '', '', '', 1000 + i, '']);
  h.ctx.getOrCreateLedgerSheet().appendRow([h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'NVDA', 3, 100, 300, '', 'USD', 'manual', '', '']);
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  sheet.merges.forEach(m => assert.ok(m.c2 < 18 || m.c1 > 23, 'merge ' + JSON.stringify(m)));
  assert.equal(sheet.getRange(1, 21).getValue(), 'Date');
  const fund = cellsWith(sheet, /^Liquidity fund$/).find(([, c]) => c === 24)[0];
  assert.ok(fund >= 10 && fund <= 12, 'on the rows of the positions');
  assert.match(String(sheet.getRange(fund, 18).getValue()), /GOOGLEFINANCE|live|last known/, 'R keeps the price source');
  assert.equal(typeof sheet.getRange(fund, 23).getValue().getFullYear, 'function', 'the date in W');
});

test('wide: the cards — cash, the day\'s movers from the hidden changepct, where it is from the accounts\' values', () => {
  const { h, mock } = book('WIDE');
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings');
  assert.equal(sheet.getRange(4, 15).getValue(), 'CASH');
  assert.match(String(sheet.getRange(5, 15).getValue()), /^=SUM\(K\d+:K\d+\)$/);
  assert.match(String(sheet.getRange(6, 15).getValue()), /HAPI US\$25/);
  // v1.1.154: realized P/L took J:K; the return moved to L:N, dividends to X:Y, the movers to Z:AA, where it is to AB:AC
  assert.match(String(sheet.getRange(4, 26).getValue()), /"TODAY'S MOVERS"/);   // v1.1.168 (on purpose): a formula
  assert.match(String(sheet.getRange(5, 26).getValue()), /INDEX\(B10:B11,MATCH\(MAX\(T10:T11\),T10:T11,0\)\)/);
  assert.equal(sheet.getRange(4, 28).getValue(), 'WHERE IT IS');
  assert.match(String(sheet.getRange(3, 23).getValue()),   // the hidden cell the card reads (v1.1.156)
    /^Pension fund \d+% · /);
  assert.equal(sheet.getRange(4, 12).getValue(), 'RETURN SINCE START');
  assert.match(String(sheet.getRange(5, 12).getValue()), /^=IF\(\$W\$5=/, 'the return card reads the hidden return');
});
