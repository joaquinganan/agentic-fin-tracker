'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.174 (found simulating January 2027; amounts invented): the Dashboard's usual month read only the year on show, so in
// January there was none: every bar red, no "vs. usual", no average.
function build(rows) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', 'WIDE');
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const tx = mock.ss.getSheetByName('Transactions');
  rows.forEach(([y, m, d, category, amount]) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(y, m, d), bank: 'LAFISE', merchant: 'M', amount,
    currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: 'Transaction', messageId: 'id' + Math.random() })));
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const rowOf = re => Number([...dash.cells.entries()].find(([k, v]) => /,2$/.test(k) && re.test(String(v)))[0].split(',')[0]);
  return { mock, h, dash, rowOf, at: (y, m, d) => evaluator(mock.ss, () => new Date(y, m - 1, d, 12)) };
}
const GROCERIES = /Groceries$/, RENT = /Rent & housing$/, TOTAL = /^TOTAL spent$/;
// 2026: groceries 1,000 in September, 2,000 in October, 3,000 in November, 4,000 in December; rent 500 every month
const YEAR = [9, 10, 11, 12].flatMap((m, i) => [[2026, m, 6, 'Groceries', 1000 * (i + 1)], [2026, m, 2, 'Rent & housing', 500]]);

test('January: the usual month is October to December; the TOTAL\'s and the average, the same months', () => {
  const { at, rowOf, dash } = build(YEAR.concat([[2027, 1, 2, 'Rent & housing', 500], [2027, 1, 5, 'Groceries', 3600]]));
  const ev = at(2027, 1, 10), g = rowOf(GROCERIES);
  assert.equal(ev.cellValue(g, 13), 3000);
  assert.equal(ev.cellValue(g, 6), 0.2);
  assert.equal(ev.cellValue(rowOf(RENT), 13), 500);
  assert.equal(ev.cellValue(rowOf(TOTAL), 13), 3500);
  assert.equal(ev.cellValue(3, 13), 3500, 'M3, the month table\'s average');
  assert.equal(ev.cellValue(3, 14), 0, 'N3, the fixed costs still to pay (v1.1.175)');
  assert.ok(String(dash.getRange(g, 3).getValue()).includes('IF(Year!$F$3=0,"#4472C4","#E9A8A8")'));
});

test('February and March take what is missing; from April, the year\'s own months', () => {
  const months = [[2027, 1, 5, 'Groceries', 6000], [2027, 2, 5, 'Groceries', 7000], [2027, 3, 5, 'Groceries', 8000], [2027, 4, 5, 'Groceries', 1]];
  const usual = n => { const { at, rowOf } = build(YEAR.concat(months.slice(0, n))); return at(2027, n, 10).cellValue(rowOf(GROCERIES), 13); };
  assert.equal(usual(2), (6000 + 4000 + 3000) / 3);
  assert.equal(usual(3), (6000 + 7000 + 4000) / 3);
  assert.equal(usual(4), 7000);
});

test('a year with three other months or more reads only itself, as before', () => {
  const { at, rowOf } = build(YEAR.concat([[2025, 12, 5, 'Groceries', 90000]]));
  assert.equal(at(2026, 12, 20).cellValue(rowOf(GROCERIES), 13), 2000);
});

test('the first month ever: nothing to compare with, and the year says so', () => {
  const { at, rowOf, mock } = build([[2026, 12, 5, 'Groceries', 900]]);
  assert.equal(at(2026, 12, 10).cellValue(rowOf(GROCERIES), 13), 0);
  assert.equal(at(2026, 12, 10).cellValue(rowOf(GROCERIES), 6), '');
  assert.equal(evaluator(mock.ss, () => new Date(2026, 11, 10, 12), 'Year').cellValue(3, 6), 0);
  assert.deepEqual([18, 19, 20, 21, 22, 23].filter(c => mock.ss.getSheetByName('Year').hidden.indexOf(c) === -1), [], 'the helpers are hidden');
});

test('the pace waits for day 5, in SPENT and in the month table', () => {
  const { dash, at } = build(YEAR.concat([[2027, 1, 1, 'Groceries', 1000]]));
  const note = [...dash.cells.values()].find(v => typeof v === 'string' && v.includes('pace RD$'));
  assert.ok(note.includes('IF(DAY(TODAY())<5,"  ·  pace from day 5","  ·  pace RD$"'), note);
  const [r, c] = [...dash.cells.entries()].find(([, v]) => typeof v === 'string' && v.includes('1=MONTH(TODAY())),"In progress"'))[0].split(',').map(Number);
  assert.equal(at(2027, 1, 4).cellValue(r, c + 3), '');
  assert.notEqual(at(2027, 1, 5).cellValue(r, c + 3), '');
});

test('the Setup Wizard clears Configuration, its look included: styled again', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const save = () => h.ctx.saveSetupConfig({ email: 'user@example.com', monthlyIncome: 1000, incomeCurrency: 'USD', deductionMode: 'manual', deductions: {},
    banksToTrack: { LAFISE: true }, cards: [], notify: {}, timestamp: '2026-12-18' });
  assert.equal(save(), true);
  const sheet = mock.ss.getSheetByName('Configuration'), header = () => sheet.styles.filter(s => s.m === 'setBackground' && s.v === '#1F3864').length;
  h.ctx.formatDataSheets();
  const before = header();
  h.ctx.formatDataSheets();
  assert.equal(header(), before, 'nothing changed: not styled');
  save();
  assert.ok(header() > before);
});

test('the daily run stops looking for a receipt after a week, and reads only the receipts of the days it needs', () => {
  const ride = (day, daily) => {
    const mock = makeServices({ ui: true }), h = load({ services: mock.services });
    mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
    mock.ss.getSheetByName('Transactions').appendRow(h.ctx.transactionToRow({ date: h.date(2026, 12, day), bank: 'LAFISE', merchant: 'UBER*RIDES SANTO DOMINGO DOM',
      amount: 100, currency: 'DOP', category: 'Ride apps & taxis', description: 'UBER*RIDES', subject: 's', timestamp: '', type: 'Transaction', messageId: 'r1_0' }));
    mock.gmail.threads.push(fakeThread('t', []));
    h.ctx.reconcileRideReceipts(h.date(2026, 12, 18, 6), h.date(2026, 12, 1), daily);
    return mock.gmail.queries;
  };
  assert.deepEqual(ride(10, true), [], 'eight days');
  assert.match(ride(11, true)[0], /after:2026\/12\/08$/, 'a week: from three days before the ride');
  assert.match(ride(2, false)[0], /after:2026\/11\/29$/, 'by date range: still looked for');
});
