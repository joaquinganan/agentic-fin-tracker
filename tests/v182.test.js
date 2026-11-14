'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.82: Holdings' positions ordered by Weight (they were ordered by cost basis). Numbers invented.

test('the order: largest market value first; ties keep their place; no number goes last', () => {
  const f = load().ctx.positionOrderByValue;
  assert.deepEqual(Array.from(f([100, 300, 200])), [1, 2, 0]);
  assert.deepEqual(Array.from(f([100, 100, 200])), [2, 0, 1]);
  assert.deepEqual(Array.from(f(['#N/A', 50, 80])), [2, 1, 0]);
});

// GOOGLEFINANCE never evaluates in the mock: the market values and sources are set when the refresh first waits.
// Snapshots by cost: the first one listed has the largest cost, so computeHoldings starts in this order.
function refresh(positions, values, sources) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const rows = positions.map(([t, q, c]) => [h.date(2026, 9, 1), 'HAPI', 'Snapshot', t, q, c / q, c, '', 'USD', 'manual', '', '']);
  rows.push([h.date(2026, 9, 2), 'HAPI', 'Deposit',   // after the Snapshot, which sets the cash of its day
 '', '', '', 50, '', 'USD', 'manual', '', '']);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  const stamp = () => {
    const s = mock.ss.getSheetByName('Holdings');
    s.getDataRange().getValues().forEach((r, i) => {
      if (!(r[2] in values)) return;
      s.getRange(i + 1, 8).setValue(values[r[2]]);
      s.getRange(i + 1, 13).setValue((sources || {})[r[2]] || 'live');
      if (!h.ctx.isCryptoPair(r[2])) s.getRange(i + 1, 20).setValue(values[r[2]] / 1e4);
    });
  };
  h.get('Utilities').sleep = stamp;
  h.ctx.refreshHoldings();
  const key = h.ctx.normalizeDateForCompare(new Date());
  const table = h.plain(mock.ss.getSheetByName('Holdings').getDataRange().getValues());
  const history = h.plain(mock.ss.getSheetByName('Portfolio History').getDataRange().getValues())
    .filter(r => h.ctx.normalizeDateForCompare(r[0]) === key);
  return { table, history };
}
const THREE = [['AAA', 1, 900], ['BBB', 2, 500], ['CCC', 4, 100]];

test('a refresh writes the table largest first, each row with its own data and formulas', () => {
  const { table } = refresh(THREE, { AAA: 200, BBB: 800, CCC: 400 });
  assert.deepEqual(table.slice(9, 12).map(r => r[2]), ['BBB', 'CCC', 'AAA'], 'from row 10, the first of the table');
  assert.deepEqual(table.slice(9, 12).map(r => [r[3], r[5]]), [[2, 500], [4, 100], [1, 900]], 'quantity and cost move with the ticker');
  const totalRow = table.findIndex(r => r[1] === 'TOTAL') + 1;
  table.slice(9, 12).forEach((r, i) => {
    const row = 10 + i;
    assert.equal(r[7], '=D' + row + '*G' + row, 'market value on its own row');
    assert.equal(r[10], '=IF($H$' + totalRow + '>0,H' + row + '/$H$' + totalRow + ',"")', 'weight on its own row, of the same total');
    assert.ok(String(r[19]).includes('GOOGLEFINANCE("' + r[2] + '","changepct")'), 'its own day change: ' + r[19]);
    assert.ok(String(r[6]).includes('GOOGLEFINANCE("' + r[2] + '","price")'), 'its own price: ' + r[6]);
  });
  assert.equal(table[12][2], 'Cash', 'cash stays below the positions');
});

test('Portfolio History keeps each value and day change with its ticker', () => {
  const { history } = refresh(THREE, { AAA: 200, BBB: 800, CCC: 400 });
  const of = t => history.find(r => r[2] === t);
  assert.deepEqual(['AAA', 'BBB', 'CCC'].map(t => [of(t)[3], of(t)[5], of(t)[6]]), [[1, 200, 0.02], [2, 800, 0.08], [4, 400, 0.04]]);
  assert.equal(of('BBB')[4], 400, 'price = value ÷ its own quantity');
  assert.equal(history.find(r => r[1] === 'TOTAL')[5], 200 + 800 + 400 + 50);
});

test('crypto has no day change formula on its new row, and the stock that was there leaves none behind', () => {
  const { table } = refresh([['BBB', 2, 900], ['ETHUSD', 1, 500]], { BBB: 100, ETHUSD: 800 });
  assert.deepEqual(table.slice(9, 11).map(r => r[2]), ['ETHUSD', 'BBB']);
  assert.equal(table[9][19], '', 'crypto: empty');
  assert.ok(String(table[10][19]).includes('GOOGLEFINANCE("BBB"'));
});

test('a table already in order stays as built', () => {
  const { table, history } = refresh(THREE, { AAA: 900, BBB: 500, CCC: 100 });
  assert.deepEqual(table.slice(9, 12).map(r => r[2]), ['AAA', 'BBB', 'CCC']);
  assert.equal(history.find(r => r[2] === 'CCC')[5], 100);
});

test('a position without a live price stays without one when it moves up the table', () => {
  const { history, table } = refresh(THREE, { AAA: 200, BBB: 800, CCC: 400 }, { BBB: 'last known' });
  assert.equal(table[9][2], 'BBB');
  const of = t => history.find(r => r[2] === t);
  assert.equal(of('BBB')[4], '', 'BBB has no price recorded');
  assert.equal(of('AAA')[4], 200, 'AAA, now on the row BBB was not, keeps its live price');
});
