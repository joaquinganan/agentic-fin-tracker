'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.144 (reported, screenshot of the monthly email): "Loan Payments" and "Payments to People" — the categories typed
// with other capitals — were categories of their own in the summaries, so a loan counted as variable spending (the
// Dashboard's SUMIFS ignores case and counted them right). A name that is one of the categories but for case and
// spaces is that category: in the summaries, in Custom Rules (read and in the sheet). Amounts invented.

test('canonicalCategory: case and spaces ignored; a category of your own as typed', () => {
  const { ctx } = load();
  assert.equal(ctx.canonicalCategory('Loan Payments'), 'Loan payments');
  assert.equal(ctx.canonicalCategory('  payments TO  people '), 'Payments to people');
  assert.equal(ctx.canonicalCategory('Rent & housing'), 'Rent & housing');
  assert.equal(ctx.canonicalCategory('My Own Thing'), 'My Own Thing');
  assert.equal(ctx.canonicalCategory(''), '');
  assert.equal(ctx.canonicalCategory(null), '');
  assert.equal(ctx.isFixedCategory('Loan Payments'), true);
  assert.equal(ctx.isFixedCategory('loan payments'), true);
  assert.equal(ctx.categoryGroup('INSURANCE'), ctx.categoryGroup('Insurance'));
});

test('the monthly summary counts "Loan Payments" as Loan payments: one row, fixed', () => {
  const h = load();
  const row = (day, merchant, category, amount, type) => {
    const r = new Array(14).fill('');
    r[0] = h.date(2026, 11, day); r[1] = 'BDI'; r[2] = merchant; r[3] = amount; r[4] = 'DOP'; r[5] = category; r[11] = type || 'Transfer';
    return r;
  };
  const values = [new Array(14).fill('h'), row(3, 'PRESTAMO EJEMPLO', 'Loan Payments', 1000), row(20, 'PRESTAMO EJEMPLO', 'Loan payments', 500),
    row(5, 'COLMADO', 'Groceries', 2000, 'Transaction')];
  const m = h.plain(h.ctx.computeMonthlySummary(values, { today: h.date(2026, 12, 1, 9), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0, cards: [] }));
  assert.deepEqual(m.categories.map(c => [c.cat, c.amount, c.fixed]), [['Groceries', 2000, false], ['Loan payments', 1500, true]]);
  assert.equal(m.fixed, 1500);
  assert.equal(m.variable, 2000);
  assert.equal(m.byDayToDay[3], 0, 'a fixed category stays out of the calendar');
});

test('Custom Rules: a category with other capitals applies as the category, and the sheet gets its name', () => {
  const mock = makeServices();
  const h = load({ services: mock.services });
  const sheet = mock.ss.insertSheet('Custom Rules');
  [['UserEmail', 'Category', 'Keyword', 'Timestamp'], ['me@example.com', 'Loan Payments', 'PRESTAMO EJEMPLO', ''],
    ['me@example.com', 'My Own Thing', 'ALGO', ''], ['me@example.com', 'Rent', 'LANDLORD', '']].forEach(r => sheet.appendRow(r));
  const rules = h.plain(h.ctx.getUserCustomRules('me@example.com'));
  assert.deepEqual(Object.keys(rules).sort(), ['Loan payments', 'My Own Thing', 'Rent & housing']);
  assert.equal(h.ctx.renameLegacyCustomRules(), 2);
  assert.deepEqual(sheet.getRange(2, 2, 3, 1).getValues().map(r => r[0]), ['Loan payments', 'My Own Thing', 'Rent & housing']);
  assert.equal(h.ctx.renameLegacyCustomRules(), 0, 'nothing left to change');
});
