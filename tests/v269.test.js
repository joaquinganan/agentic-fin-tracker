'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.169 (requested; amounts invented): in the month running, "vs. usual" shows only what is past the whole usual month.
function build(size) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size || 'WIDE');
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const tx = mock.ss.getSheetByName('Transactions');
  const add = (m, category, amount) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(2026, m, 5), bank: 'LAFISE', merchant: 'M', amount,
    currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: 'Transaction', messageId: 'id' + Math.random() }));
  [10, 11].forEach(m => { add(m, 'Restaurants & cafés', 100); add(m, 'Groceries', 1000); add(m, 'Gym', 1000); });
  add(12, 'Restaurants & cafés', 120); add(12, 'Groceries', 900); add(12, 'Gym', 1002);
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const rowOf = re => Number([...dash.cells.entries()].find(([k, v]) => /,2$/.test(k) && re.test(String(v)))[0].split(',')[0]);
  const vs = now => { const ev = evaluator(mock.ss, () => now); return re => ev.cellValue(rowOf(re), 6); };
  return { h, mock, dash, vs, rowOf };
}

test('the month running: 20% past its usual month; nothing under it, nor for a change that rounds to 0%', () => {
  const at = build().vs(new Date(2026, 11, 14, 12));
  assert.equal(at(/Restaurants & cafés$/), 0.2);
  assert.equal(at(/Groceries$/), '', '900 of 1,000 on day 14 (it said ▲99%)');
  assert.equal(at(/Gym$/), '');
  assert.equal(at(/^FOOD$/), '', '1,020 of 1,100');
  assert.equal(at(/^TOTAL spent$/), '');
});

test('a past month: above and below its usual month', () => {
  const { mock, vs } = build();
  mock.ss.getRangeByName('DASH_MONTH').setValue('December'); mock.ss.getRangeByName('DASH_YEAR').setValue(2026);
  const at = vs(new Date(2027, 0, 10, 12));
  assert.equal(at(/Restaurants & cafés$/), 0.2);
  assert.equal(at(/Groceries$/), -0.1);
  assert.equal(at(/Gym$/), 0);
});

test('anything past it is red in the month running', () => {
  const { dash, rowOf } = build();
  const first = rowOf(/^HOUSING$/);
  assert.ok(dash.cfRules.some(r => String(r.whenFormulaSatisfied).includes('ISNUMBER($F' + first + '),$F' + first + '>0,TEXT($D$3') && r.setFontColor === '#C00000'));
});

test('the month table: titles aligned as their figures; wide, the last column reaches the panel\'s end', () => {
  for (const [size, c1] of [['WIDE', 19], ['FHD', 2]]) {
    const { dash } = build(size);
    const head = Number([...dash.cells.entries()].find(([, v]) => v === '% of income')[0].split(',')[0]);
    assert.ok(dash.styles.some(s => s.m === 'setHorizontalAlignment' && s.v === 'right' && s.rect.r1 === head && s.rect.c1 === c1 + 2 && s.rect.c2 >= c1 + 4), size);
    assert.equal(dash.merges.some(m => m.r1 === head && m.r2 === head && m.c1 === c1 + 4 && m.c2 === c1 + 5), size === 'WIDE', size);
  }
});

const CARD = { bank: 'POPULAR', product: 'POPULAR_MILEAGEPLUS', name: 'MileagePlus', rate: 0 }, QIK = { bank: 'QIK', product: 'QIK_MASTERCARD', name: 'Q', rate: 0.01 };
const cash = { day: '2026-12-05', bank: 'POPULAR', merchant: 'Código Cash (cash withdrawal)', category: 'Cash', amount: 3000, type: 'Transaction' };
const shop = Object.assign({}, cash, { merchant: 'TIENDA', category: 'Shopping & home', amount: 6000 });

test('a cash withdrawal earns no miles, is no missed cashback and gives no tip, also moved to another category', () => {
  const { ctx } = load();
  const moved = Object.assign({}, cash, { category: 'Leisure & going out' });
  for (const c of [cash, moved, Object.assign({}, cash, { merchant: 'CAJERO EJEMPLO' })]) {
    assert.equal(ctx.cardMonthEarned(CARD, [CARD], [c], [], '2026-12-18', 60), '');
    assert.equal(ctx.cardMonthEarned(CARD, [CARD], [c, shop], [], '2026-12-18', 60), '≈ 100 miles this month');
    assert.equal(ctx.missedCashback([c], [CARD, QIK], []).total, 0);
    assert.equal(ctx.dailyCardTips([c], [CARD, QIK], [c], [], '2026-12-05').length, 0);
    assert.equal(ctx.promoCovers({ merchants: [], categories: [c.category] }, c), false);
  }
  assert.equal(ctx.missedCashback([shop], [CARD, QIK], []).total, 60, 'a purchase still is');
  assert.equal(ctx.dailyCardTips([shop], [CARD, QIK], [shop], [], '2026-12-05').length, 1);
});

test('Performance: "Since" over its dates, at both sizes', () => {
  for (const size of ['FHD', 'WIDE']) {
    const mock = makeServices({ ui: true }), h = load({ services: mock.services });
    h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', '']]);
    h.ctx.refreshHoldings();
    const sheet = mock.ss.getSheetByName('Holdings');
    const [r, c] = [...sheet.cells.entries()].find(([, v]) => v === 'Since')[0].split(',').map(Number);
    assert.ok(sheet.styles.some(s => s.m === 'setHorizontalAlignment' && s.v === 'right' && s.rect.r1 === r && s.rect.r2 === r && s.rect.c1 === c), size);
  }
});
