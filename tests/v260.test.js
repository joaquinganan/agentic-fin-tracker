'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.160 (requested): the Dashboard's cards centered, every line of them, as the cards of Holdings (v1.1.157).
test('every card of the Dashboard: its four lines centered, and nothing aligns one of them apart, at both sizes', () => {
  [['WIDE', [2, 3, 4, 8, 9, 19, 22]], ['FHD', [2, 3, 4, 8, 9]]].forEach(([size, cards]) => {
    const mock = makeServices({ ui: true }), h = load({ services: mock.services });
    h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
    const cfg = mock.ss.insertSheet('Configuration');
    [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
      ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', '[]']].forEach(r => cfg.appendRow(r));
    mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
    mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
    h.ctx.buildOrRefreshDashboard();
    const sheet = mock.ss.getSheetByName('Dashboard');
    const aligned = sheet.styles.filter(s => s.m === 'setHorizontalAlignment');
    cards.forEach(c => {
      assert.notEqual(String(sheet.getRange(7, c).getValue()), '', size + ': a card starts at C' + c);
      [7, 8, 9, 10].forEach(r => {
        const last = aligned.filter(s => s.rect.r1 <= r && s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c).pop();
        assert.equal(last && last.args[0], 'center', size + ' R' + r + 'C' + c);
      });
    });
  });
});
