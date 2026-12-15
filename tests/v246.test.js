'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.146 (requested, screenshots of the Dashboard and the Cards tab; amounts invented):
//  1. the pace was linear (the month so far ÷ days × days in the month): a rent paid on day 2 counted as if paid every
//     day — "pace RD$90K" while the daily email said RD$70K. Now the daily email's: fixed costs once (and a usual
//     month's not paid yet), only the rest extrapolated (L3; N3 the usual fixed costs without the month running);
//  2. the month running was compared with whole months ("Groceries ▼63%" with the month 45% gone): a variable category
//     against its usual month × the month gone, a fixed one against its whole usual month, the TOTAL by its pace; the
//     month table says "In progress" and compares by the pace with the other months' average (M3);
//  3. the chart's labels overlapped ("RD$101,250RD$104,800"): in thousands;
//  4. "gross 3,400" without a currency;
//  5. "Your cards" said "—" for three cards: what each earned this month (cashback, or about the miles);
//  6. "Which card for what": a column that says the same on every row (BDI, POPULAR) says it once.

function build() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 2000], ['incomeCurrency', 'USD'], ['deductionMode', 'manual'],
   ['banksToTrack', JSON.stringify({ LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const sheet = mock.ss.getSheetByName('Transactions');
  const add = (m, d, amount, category, type) => sheet.appendRow(h.ctx.transactionToRow({ date: h.date(2026, m, d), bank: 'LAFISE', merchant: 'M',
    amount, currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: type || 'Transaction', messageId: 'id' + Math.random() }));
  [9, 10, 11].forEach(m => { add(m, 2, 20000, 'Rent & housing', 'Transfer'); add(m, 10, 10000, 'Groceries'); });
  add(12, 2, 20000, 'Rent & housing', 'Transfer');   // December so far: the rent, and RD$4,000 of groceries
  add(12, 5, 4000, 'Groceries');
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const ev = evaluator(mock.ss, () => new Date(2026, 11, 14, 12));   // December 14: 14 of 31 days
  const rowOf = test => { for (const [k, v] of dash.cells.entries()) if (typeof v === 'string' && test(v)) return +k.split(',')[0]; return null; };
  return { h, mock, dash, ev, rowOf };
}

test('the pace counts fixed costs once and extrapolates the rest (as the daily email)', () => {
  const { ev, dash } = build();
  assert.equal(ev.cellValue(3, 14), 20000, 'N3: the usual fixed costs, December left out');
  const pace = 20000 + 4000 / 14 * 31;
  assert.equal(Math.round(ev.cellValue(3, 12)), Math.round(pace), 'L3: rent once + groceries × 31/14 (linear said 24,000 / 14 × 31 = 53,143)');
  const spentNote = [...dash.cells.values()].find(v => typeof v === 'string' && v.includes('pace RD$'));
  assert.ok(spentNote.includes('TEXT($L$3,"#,##0")'), spentNote);
  assert.ok(!spentNote.includes('/DAY(TODAY())*DAY(EOMONTH'), 'no linear pace left');
});

test('while the month runs, a variable category against its usual month by this day; a fixed one, the whole month', () => {
  const { ev, rowOf } = build();
  const groceries = rowOf(v => /Groceries$/.test(v)), rent = rowOf(v => /Rent & housing$/.test(v)), total = rowOf(v => v === 'TOTAL spent');
  const usualGroceries = 10000;   // M: the other months with spending (v1.1.147: December left out)
  assert.equal(Math.round(ev.cellValue(groceries, 6) * 1000), Math.round((4000 / (usualGroceries * 14 / 31) - 1) * 1000),
    'Groceries against its usual month by this day (it said ▼53% against the whole month)');
  assert.equal(ev.cellValue(rent, 6), 0, 'the rent, paid: = its usual month');
  const usualTotal = 30000;   // v1.1.147: December left out
  assert.equal(Math.round(ev.cellValue(total, 6) * 1000), Math.round(((20000 + 4000 / 14 * 31) / usualTotal - 1) * 1000), 'the TOTAL by its pace');
});

test('the month table: December "In progress", compared by its pace with the other months\' average', () => {
  const { ev, dash, rowOf } = build();
  const dec = rowOf(v => v.includes('12=MONTH(TODAY())),"In progress"'));
  assert.ok(dec, 'December\'s status formula');
  const col = [...dash.cells.entries()].find(([k, v]) => typeof v === 'string' && v.includes('12=MONTH(TODAY())),"In progress"'))[0].split(',')[1];
  assert.equal(ev.cellValue(dec, +col), 'In progress');
  assert.equal(ev.cellValue(3, 13), 30000, 'M3: September–November, December left out');
  assert.equal(Math.round(ev.cellValue(dec, +col + 3) * 1000), Math.round(((20000 + 4000 / 14 * 31) / 30000 - 1) * 1000));
  const nov = dec - 1;
  assert.equal(ev.cellValue(nov, +col), 'Logged');
  assert.equal(ev.cellValue(nov, +col + 3), 0, 'November = the average of the complete months');
});

test('the chart\'s labels in thousands; the gross income with its currency', () => {
  const { dash } = build();
  const series = dash.styles.find(x => x.m === 'setNumberFormat' && x.rect.c1 === 15 && x.rect.c2 === 16 && x.rect.r2 - x.rect.r1 === 11);
  assert.equal(series.v, '"RD$"#,##0,"K";-"RD$"#,##0,"K";"RD$0"', 'the chart\'s two series (hidden O:P); v1.1.147: zero "RD$0"');
  const gross = [...dash.cells.values()].filter(v => typeof v === 'string' && /gross "\s*&/.test(v));   // the amount after "gross "
  assert.ok(gross.length >= 1 && gross.every(v => v.includes('"US$"')), gross.join('\n'));   // FHD: the panel's title (wide: its card too)
});

test('"Your cards": what a card earned this month, or about its miles; a card with a promotion today keeps it', () => {
  const { ctx } = load();
  const rows = [{ day: '2026-12-03', bank: 'BANESCO', merchant: 'SUPERMERCADO EJEMPLO', category: 'Groceries', amount: 2000, type: 'Transaction' },
    { day: '2026-12-04', bank: 'POPULAR', merchant: 'TIENDA', category: 'Shopping & home', amount: 6200, type: 'Transaction' },
    { day: '2026-11-28', bank: 'BANESCO', merchant: 'SUPERMERCADO EJEMPLO', category: 'Groceries', amount: 5000, type: 'Transaction' }];
  const cards = [{ bank: 'BANESCO', product: 'BANESCO_SUPERCASHBACK', name: 'Super Cashback' }, { bank: 'POPULAR', product: 'POPULAR_MILEAGEPLUS', name: 'MileagePlus' },
    { bank: 'BHD', product: 'BHD_MI_PAIS', name: 'Mi País' }];
  const out = JSON.parse(JSON.stringify(ctx.dashboardCardSummary(cards, rows, {}, [], [], '2026-12-14', 62)));
  assert.equal(out[0][2], 'RD$140 back this month', 'BANESCO: 7% of December\'s RD$2,000 (not November\'s)');
  assert.equal(out[1][2], '≈ 100 miles this month', 'POPULAR: RD$6,200 at 62 per US$');
  assert.equal(out[2][2], '—', 'BHD: nothing this month');
  const two = [cards[0], { bank: 'BANESCO', product: 'BANESCO_SUPERCASHBACK', name: 'Other' }];
  assert.equal(JSON.parse(JSON.stringify(ctx.dashboardCardSummary(two, rows, {}, [], [], '2026-12-14', 62)))[0][2], '—',
    'two cards of one bank: which one was used is not saved');
});

test('"Which card for what": a card paying the same on every row says it once, in one cell down its column', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
   ['banksToTrack', JSON.stringify({ LAFISE: true, BDI: true })],
   ['cards', JSON.stringify([{ bank: 'LAFISE', product: 'LAFISE_CLASICA' }, { bank: 'BDI', product: 'BDI_VISA_CLASICA' }])]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  const sheet = mock.ss.getSheetByName('Cards');
  const mx = h.ctx.cardMatrix(h.ctx.getConfig());
  assert.deepEqual(JSON.parse(JSON.stringify(mx.columns.map(c => c.promotionsOnly))), [false, true]);
  let head = null;
  for (const [k, v] of sheet.cells.entries()) if (v === 'BDI Visa Clásica') head = k.split(',').map(Number);
  assert.ok(head, 'BDI\'s column header');
  const [hr, hc] = head;
  const merge = sheet.merges.find(m => m.r1 === hr + 1 && m.c1 === hc);
  assert.ok(merge, 'one merged cell');
  assert.deepEqual([merge.r2 - merge.r1 + 1, merge.c2 - merge.c1 + 1], [mx.rows.length, 2], 'all its rows, its two columns');
  assert.match(String(sheet.getRange(hr + 1, hc).getValue()), /^15–20% on set days and merchants\n\n— which ones, when: this month's promotions$/);
  assert.ok(!sheet.merges.some(m => m.r1 === hr + 1 && m.c1 === hc - 2 && m.r2 > m.r1), 'LAFISE (different per row) is not merged down');
});
