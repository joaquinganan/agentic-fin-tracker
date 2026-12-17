'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.164 (reported, screenshot of Holdings; figures invented): Performance had no currency, and the brokers' amounts in RD$
// were nowhere: "Other accounts" left them out while its total counted them.
function holdings(size, noBalances) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const rows = [[h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 25, '', 'USD', 'manual', '', ''],
    [h.date(2026, 6, 1), 'IBKR', 'Snapshot', 'ABC', 2, 100, 180, '', 'USD', 'manual', '', '']]
    .concat(noBalances ? [] : [[h.date(2026, 6, 1), 'Pension fund', 'Valuation', '', '', '', 800000, '', 'DOP', 'manual', '', '']]);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings'), O = h.plain(h.ctx.holdingsLayout(size)).other, HC = h.plain(h.get('HC'));
  const find = re => [...sheet.cells.entries()].filter(([, v]) => typeof v === 'string' && re.test(v)).map(([k]) => k.split(',').map(Number))[0];
  const at = (r, c) => sheet.getRange(r, c).getValue();
  const fmt = (r, c) => sheet.styles.filter(s => s.m === 'setNumberFormat' && s.rect.r1 <= r && s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c).pop().args[0];
  return { sheet, O, HC, find, at, fmt };
}

test('every account in one table: the brokers too, in RD$ and US$, so the total is the sum of what is listed', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const { O, find, at, fmt } = holdings(size), head = find(/^🏦  Accounts$/)[0], first = head + 2;
    assert.deepEqual([0, 1, 2, 3].map(i => at(first + i, O.acct)), ['HAPI', 'IBKR', 'Pension fund', 'TOTAL INVESTED'], size);
    const usd = String(at(first, O.usd));
    assert.match(usd, /^=SUMIF\(\$C\$10:\$C\$12,"HAPI",\$K\$10:\$K\$12\)$/, 'its positions and its cash');
    assert.match(String(at(first, O.value)), /^=IFERROR\([A-Z]+\d+\*IFERROR\(1\*RATE_USD,.*,""\)$/);
    assert.deepEqual([fmt(first, O.value), fmt(first, O.usd)], ['"RD$"#,##0', '"US$"#,##0']);
    assert.deepEqual([at(first, O.units), at(first + 1, O.units)], ['1 position + cash  ·  live', '1 position  ·  live']);
    const total = String(at(first + 3, O.usd));
    assert.ok(total.endsWith(':' + total.match(/SUM\(([A-Z]+)/)[1] + (first + 2) + ')') && total.includes('SUM(' + total.match(/SUM\(([A-Z]+)/)[1] + (first + 2)), 'the positions once, then only the balances: ' + total);
  });
});

test('no account kept by its balance: the brokers are listed and the line that says how to add one stays', () => {
  const { O, find, at } = holdings('WIDE', true), first = find(/^🏦  Accounts$/)[0] + 2;
  assert.deepEqual([at(first, O.acct), at(first + 1, O.acct)], ['HAPI', 'IBKR']);
  assert.match(String(at(first + 2, O.c1)), /^Add a balance/);
  assert.equal(at(first + 3, O.acct), 'TOTAL INVESTED');
});

test('Performance says its currency: in its title, in each amount', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const { find, at, fmt } = holdings(size), [head, c1] = find(/^📐  Performance$/), row = head + 2;
    assert.ok(find(/^US\$  ·  deposits left out$/), size);
    assert.deepEqual([fmt(row, c1 + 2), fmt(row, c1 + 3)], ['"US$"#,##0', '"US$"#,##0']);
    assert.match(String(at(row, c1 + 4)), /^US\$[\d,]+ · [+−][\d,]+$/);
  });
});
