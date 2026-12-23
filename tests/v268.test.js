'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.168 (reported; figures invented): before the market opened, TODAY showed the day before's change.
function holdings(size, tickers) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const rows = tickers.map(([t, qty]) => [h.date(2026, 6, 1), 'HAPI', 'Snapshot', t, qty, 60, 60 * qty, '', 'USD', 'manual', '', '']);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  h.ctx.refreshHoldings();
  return { h, mock, sheet: mock.ss.getSheetByName('Holdings') };
}
// The title's formula, worked out as Sheets would, with days as numbers (TODAY() = 100)
function shown(formula, day) {
  const m = /^=IF\(\$W\$7="","([^"]*)",IF\(\$W\$7>=TODAY\(\),"([^"]*)","([^"]*)"&UPPER\(TEXT\(\$W\$7,"mmm d"\)\)\)\)$/.exec(formula);
  assert.ok(m, formula);
  return day === '' ? m[1] : day >= 100 ? m[2] : m[3] + '<date>';
}

test('the card says TODAY only once the market has traded today; before, the last session and its date', () => {
  ['FHD', 'WIDE'].forEach(size => {
    const label = String(holdings(size, [['XYZ', 10]]).sheet.getRange(4, 4).getValue());
    assert.equal(shown(label, 99), 'LAST SESSION · <date>', size);
    assert.equal(shown(label, 100), 'TODAY', size);
    assert.equal(shown(label, ''), 'DAY CHANGE', size);
  });
});

test('wide: the movers card too', () => {
  const label = String(holdings('WIDE', [['XYZ', 10]]).sheet.getRange(4, 26).getValue());
  assert.equal(shown(label, 99), 'MOVERS · <date>');
  assert.equal(shown(label, 100), 'TODAY\'S MOVERS');
});

test('the day is the last trade\'s of the first stock, not crypto\'s, and stays after the whole refresh', () => {
  ['FHD', 'WIDE'].forEach(size => assert.equal(holdings(size, [['ETHUSD', 1], ['XYZ', 10]]).sheet.getRange(7, 23).getValue(),
    '=IFERROR(INT(GOOGLEFINANCE("XYZ","tradetime")),"")', size));
});

test('written again by weight, the day follows the stock that is now first', () => {
  const { h, sheet } = holdings('WIDE', [['AAA', 1], ['BBB', 50]]);
  const p = t => ({ account: 'HAPI', ticker: t, qty: 1, cost: 60, dividends: 0, lastPrice: 60 });
  h.ctx.writeHoldingPositions(sheet, { positions: [p('BBB'), p('AAA')] }, {}, { posFirst: 10, posTotal: 12 });
  assert.match(String(sheet.getRange(7, 23).getValue()), /"BBB","tradetime"/);
});

test('only crypto: its change is since 00:00 UTC (v1.1.185), always TODAY', () => {
  const { sheet } = holdings('WIDE', [['ETHUSD', 1]]);
  assert.equal(sheet.getRange(4, 4).getValue(), 'TODAY');
  assert.equal(sheet.getRange(4, 26).getValue(), 'TODAY\'S MOVERS');
  assert.equal(sheet.getRange(7, 23).getValue(), '');
});
