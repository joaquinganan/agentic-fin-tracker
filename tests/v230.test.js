'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.130 (requested): the Dashboard band's month and year filters in the middle, the exchange rates at the far right.
// FHD (band B:K): the month (row 2) and year (row 4) stacked in D:F, each input merged over E:F; the rates in H:K.
// 2K / 4K (band B:X): the month and year side by side in H:K, the middle; the rates in U:X, past the hidden helpers.
// The rates' inputs on row 2, Google's under them on row 4, GOOGLEFINANCE's numbers in the hidden row 3.
function book(size) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (size) h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', '[]']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  const named = n => mock.ss.getRangeByName(n);
  return { h, mock, named, sheet: mock.ss.getSheetByName('Dashboard') };
}
const at = r => [r.getRow(), r.getColumn()];
const merged = (sheet, r1, c1, r2, c2) => sheet.merges.some(m => m.r1 === r1 && m.c1 === c1 && m.r2 === r2 && m.c2 === c2);
const formulas = sheet => [...sheet.cells.values()].map(String).filter(v => v.startsWith('='));

const LAYOUT = {
  FHD: { month: [2, 5], year: [4, 5], monthLabel: [2, 4], yearLabel: [4, 4], rates: [9, 10, 11], rateLabel: [2, 8], edited: [4, 8],
    monthA1: '$E$2', yearA1: '$E$4', usdA1: '$I$2', google: 'K3' },
  WIDE: { month: [2, 9], year: [2, 11], monthLabel: [2, 8], yearLabel: [2, 10], rates: [22, 23, 24], rateLabel: [2, 21], edited: [4, 21],
    monthA1: '$I$2', yearA1: '$K$2', usdA1: '$V$2', google: 'X3' }
};

Object.keys(LAYOUT).forEach(size => test(size + ': month and year in the middle, the rates at the far right, Google\'s under them', () => {
  const L = LAYOUT[size];
  const { named, sheet } = book(size === 'WIDE' ? 'WIDE' : undefined);
  assert.deepEqual([at(named('DASH_MONTH')), at(named('DASH_YEAR'))], [L.month, L.year]);
  assert.equal(sheet.getRange(L.monthLabel[0], L.monthLabel[1]).getValue(), '📅  Month');
  assert.equal(sheet.getRange(L.yearLabel[0], L.yearLabel[1]).getValue(), 'Year');
  assert.deepEqual(['RATE_USD', 'RATE_EUR', 'RATE_COP'].map(n => at(named(n))), L.rates.map(c => [2, c]));
  assert.equal(sheet.getRange(2, L.rateLabel[1]).getValue(), '💱  DOP per 1');
  assert.deepEqual(at(named('RATE_UPDATED')), L.edited);
  const g = named('RATE_GOOGLE');
  assert.deepEqual([g.getRow(), g.getColumn(), g.getNumColumns()], [3, L.rates[0], 3], 'GOOGLEFINANCE in the hidden row, over the rates');
  assert.equal(sheet.getRange(4, L.rates[2]).getValue(), '=IFERROR("Google "&TEXT(' + L.google + ',"0.00##"),"")', 'Google\'s under the rate');
  // the rates are the rightmost thing in the band: nothing to their right but the band's margin
  assert.equal(L.rates[2] + 1, size === 'WIDE' ? 25 : 12, 'the last column before the margin');
  // the formulas read the new cells: the month and year helpers, and the rates
  const f = formulas(sheet);
  assert.equal(sheet.getRange('C3').getValue().split(L.monthA1).length - 1, 2, 'the month helper reads the Month cell');
  assert.ok(sheet.getRange('E3').getValue().includes('--' + L.yearA1 + '>=2000'), 'the year helper reads the Year cell');
  assert.ok(f.some(x => x.includes('*' + L.usdA1)), 'the conversions read USD');
  assert.ok(!f.some(x => /\$I\$4(?!\d)|\$J\$4(?!\d)|\$K\$4(?!\d)/.test(x)), 'nothing reads the cells of v1.1.129');
  // each rate column is wide enough for "EUR 66.59" bold; the year's input for "Current year"
  L.rates.forEach(c => assert.ok(sheet.getColumnWidth(c) >= 80, 'column ' + c));
}));

test('FHD: the month and year inputs span E:F; the subtitle shrinks to B:C so the middle is free', () => {
  const { sheet } = book();
  assert.ok(merged(sheet, 2, 5, 2, 6) && merged(sheet, 4, 5, 4, 6), 'E2:F2 and E4:F4');
  assert.ok(merged(sheet, 2, 2, 2, 3), 'the subtitle over B:C');
  assert.ok(sheet.getColumnWidth(5) + sheet.getColumnWidth(6) >= 110, '"Current month" fits');
  assert.equal(sheet.getRange('E2').getValue(), 'Current month');
  assert.equal(sheet.getRange('E4').getValue(), 'Current year');
});

test('2K / 4K: the rates in U:X; no merged cell crosses the hidden helpers M:R', () => {
  const { sheet } = book('WIDE');
  assert.ok(merged(sheet, 2, 2, 2, 6), 'the subtitle keeps B:F');
  assert.ok(!sheet.merges.some(m => m.r1 <= 5 && m.c1 <= 18 && m.c2 >= 13), 'no merge of the band crosses M:R');
  assert.equal(sheet.getRange('I2').getValue(), 'Current month');
  assert.equal(sheet.getRange('K2').getValue(), 'Current year');
});

test('switching the size keeps the month, year and rates you chose (the named ranges move)', () => {
  const { h, named } = book();
  named('DASH_MONTH').setValue('March');
  named('DASH_YEAR').setValue(2025);
  named('RATE_EUR').setValue(70.5);
  h.ctx.setDisplaySizeWide();
  assert.deepEqual([named('DASH_MONTH').getValue(), named('DASH_YEAR').getValue(), named('RATE_EUR').getValue()], ['March', 2025, 70.5]);
  assert.deepEqual(at(named('RATE_EUR')), [2, 23]);
  h.ctx.setDisplaySizeFHD();
  assert.deepEqual([named('DASH_MONTH').getValue(), named('DASH_YEAR').getValue(), named('RATE_EUR').getValue()], ['March', 2025, 70.5]);
  assert.deepEqual(at(named('DASH_YEAR')), [4, 5]);
});

test('a Dashboard of v1.1.129 (rates on row 4 under the month) keeps its rates and date', () => {
  const { h, mock, named, sheet } = book();
  sheet.getRange('E4:F4').breakApart();
  [['RATE_USD', 'I4', 61.5], ['RATE_EUR', 'J4', 70.25], ['RATE_COP', 'K4', 0.0161]].forEach(([n, a1, v]) => {
    sheet.getRange(a1).setValue(v); mock.ss.removeNamedRange(n); mock.ss.setNamedRange(n, sheet.getRange(a1));
  });
  const edited = h.date(2026, 12, 14);
  sheet.getRange('H5').setValue(edited); mock.ss.removeNamedRange('RATE_UPDATED'); mock.ss.setNamedRange('RATE_UPDATED', sheet.getRange('H5'));
  h.ctx.buildOrRefreshDashboard();
  assert.deepEqual(['RATE_USD', 'RATE_EUR', 'RATE_COP'].map(n => named(n).getValue()), [61.5, 70.25, 0.0161]);
  assert.equal(named('RATE_UPDATED').getValue().getTime(), edited.getTime());
  assert.deepEqual(at(named('RATE_UPDATED')), [4, 8]);
});
