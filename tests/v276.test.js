'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.176 (seen in a screenshot): "#ERROR!" under FIXED VS. VARIABLE since v1.1.174 — a formula Sheets could not read.
// No test had read that cell; now every formula written is checked, in the two sizes.
function book(size) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const tx = mock.ss.getSheetByName('Transactions');
  [[10, 'Groceries', 4000], [10, 'Gym', 900], [11, 'Groceries', 6000], [12, 'Groceries', 1000]].forEach(([m, category, amount], i) =>
    tx.appendRow(h.ctx.transactionToRow({ date: h.date(2026, m, 9), bank: 'LAFISE', merchant: 'M' + i, amount, currency: 'DOP', category,
      description: 'M', subject: 's', timestamp: '', type: 'Transaction', messageId: 'id' + i })));
  h.ctx.buildOrRefreshDashboard();
  return mock.ss;
}
const formulas = sheet => [...sheet.cells.entries()].filter(([, v]) => typeof v === 'string' && v.charAt(0) === '=');

for (const size of ['FHD', 'WIDE']) {
  test(size + ': "Variable in a usual month" is the average of the other months', () => {
    const ss = book(size), dash = ss.getSheetByName('Dashboard');
    const cells = formulas(dash).filter(([, v]) => v.includes('Variable in a usual month'));
    assert.equal(cells.length, 1);
    const [r, c] = cells[0][0].split(',').map(Number);
    assert.equal(evaluator(ss, () => new Date(2026, 11, 14, 12)).cellValue(r, c), 'Variable in a usual month: RD$5,000');
  });

  test(size + ': no formula has a reference inside another, or a value that was missing when it was written', () => {
    const ss = book(size);
    let seen = 0;
    for (const name of ['Dashboard', 'Year', 'Cards']) {
      for (const [cell, f] of formulas(ss.getSheetByName(name))) {
        const code = f.replace(/"[^"]*"/g, '""');
        seen++;
        assert.doesNotMatch(code, /[$:\d][A-Za-z_]+!|\b(undefined|NaN|null)\b|\[object/, `${name} ${cell}: ${f.slice(0, 200)}`);
      }
    }
    assert.ok(seen > 300, 'formulas read: ' + seen);
  });
}

// v1.1.176 (asked: where to see each category's average): the Year tab's "Usual month", which the Dashboard reads.
for (const size of ['FHD', 'WIDE']) {
  test(size + ': Year shows the usual month of each category, beside its total, and the Dashboard has the same number', () => {
    const ss = book(size), year = ss.getSheetByName('Year'), dash = ss.getSheetByName('Dashboard');
    const today = () => new Date(2026, 11, 14, 12);
    const onYear = evaluator(ss, today, 'Year'), onDash = evaluator(ss, today);
    assert.deepEqual([15, 16, 17].map(c => year.getRange(4, c).getValue()), ['Total', 'Usual month', 'Type']);
    const rowOf = text => {
      for (let r = 5; r < 90; r++) if (year.getRange(r, 2).getValue() === text) return r;
      throw new Error('no row: ' + text);
    };
    // December on show, so October and November: groceries 4,000 and 6,000; the gym 900 in October alone
    const usual = name => Math.round(onYear.cellValue(rowOf(name), 16));
    assert.equal(usual('Groceries'), 5000);
    assert.equal(usual('Gym'), 450);
    assert.equal(usual('TOTAL'), 5450);
    assert.equal(usual('Subtotal fixed'), 450);
    assert.equal(usual('Subtotal variable'), 5000);
    assert.equal(year.getRange(rowOf('Groceries'), 17).getValue(), 'Variable');
    assert.ok(onYear.cellValue(rowOf('% of net income'), 16) > 0);
    const m = [...dash.cells.entries()].filter(([k, v]) => k.endsWith(',13') && v === '=MAX(0,Year!$P$' + rowOf('Groceries') + ')');
    assert.equal(m.length, 1);
    assert.equal(onDash.cellValue(Number(m[0][0].split(',')[0]), 13), 5000);
  });
}
