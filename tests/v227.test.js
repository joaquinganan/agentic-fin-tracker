'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.127 (reported, screenshot): "Your cards" showed the daily summary's whole sentence ("Gyms: RD$… of RD$… this
// cycle. RD$… more by Dec 1…") beside the cycle's bar, cut by it. The card shows a short line now — spent of the
// minimum · what is missing and by when — and the whole sentence stays in the cell's note.
const LAFISE = { bank: 'LAFISE', name: 'Clásica Mastercard', rate: 0.1, product: 'LAFISE_CLASICA', closeDay: 20, dueDay: null };

test('the card\'s line is short; the whole sentence is the fifth value, for the note', () => {
  const { ctx, plain } = load();
  const rows = [{ day: '2026-12-22', bank: 'LAFISE', merchant: 'GAS EJEMPLO', category: 'Fuel & vehicle', amount: 3200, type: 'Transaction' }];
  const [r] = plain(ctx.dashboardCardSummary([LAFISE], rows, {}, [], [], '2026-12-23'));
  assert.equal(r[2], 'Gas stations: RD$3,200 of RD$5,000 · RD$1,800 more by Dec 31');   // v1.1.128: the calendar month, not the cycle
  assert.ok(r[2].length <= 60);
  assert.match(r[4], /^Gas stations: RD\$3,200 of RD\$5,000 this month\. RD\$1,800 more by Dec 31 and it all earns/);
  assert.equal(r[3], 0.64);
});

test('a cap reached, short too', () => {
  const { ctx, plain } = load();
  const rows = [{ day: '2026-12-22', bank: 'LAFISE', merchant: 'GAS EJEMPLO', category: 'Fuel & vehicle', amount: 90000, type: 'Transaction' }];
  const [r] = plain(ctx.dashboardCardSummary([LAFISE], rows, {}, [], [], '2026-12-23'));
  assert.match(r[2], /^Gas stations: cap reached \(RD\$[\d,]+ back\) · until Dec 31$/);
  assert.match(r[4], /another card earns more there/);
});

test('the Dashboard: the short line in the card, the whole sentence in its note', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', JSON.stringify([{ bank: 'LAFISE', product: 'LAFISE_CLASICA', closeDay: 20 }])]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const now = new Date();
  mock.ss.getSheetByName('Transactions').appendRow(h.ctx.transactionToRow({ date: h.date(now.getFullYear(), now.getMonth() + 1, now.getDate()),
    bank: 'LAFISE', merchant: 'GAS EJEMPLO', amount: 100, currency: 'DOP', category: 'Fuel & vehicle', description: 'GAS EJEMPLO',
    subject: 's', timestamp: '', type: 'Transaction', messageId: 'm1' }));
  h.ctx.buildOrRefreshDashboard();
  const sheet = mock.ss.getSheetByName('Dashboard'), first = mock.ss.getRangeByName('DASH_CARDSUM').getRow();
  assert.match(String(sheet.getRange(first + 1, 8).getValue()), /^Gas stations: RD\$100 of RD\$5,000 · RD\$4,900 more by /);
  const note = sheet.styles.filter(s => s.m === 'setNote' && s.rect.r1 === first + 1 && s.rect.c1 === 8).pop();
  assert.match(String(note.v), /this month\. RD\$4,900 more by .* and it all earns/);
});
