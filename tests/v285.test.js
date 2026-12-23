'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { holdingRow } = require('./holdings_rows');

// v1.1.185 (reported; figures invented): crypto's Day counted from 12:00 AM in Santo Domingo, TradingView's from 00:00 UTC
// (8:00 PM the day before). The two could have opposite signs.
const DAY = 86400;
const candle = (start, open, close) => [start, 1, 9999, open, close, 10];

test('the last daily close: yesterday\'s candle in UTC, at any hour; never today\'s nor an older one\'s', () => {
  const { ctx } = load();
  const today = Date.UTC(2026, 11, 23) / 1000;
  const candles = [candle(today - 2 * DAY, 2300, 2350), candle(today - DAY, 2350, 2500), candle(today, 2501, 2400)];
  assert.equal(ctx.cryptoPrevClose(candles, Date.UTC(2026, 11, 23, 12, 6)), 2500);
  assert.equal(ctx.cryptoPrevClose(candles, Date.UTC(2026, 11, 23, 0, 0)), 2500, 'at 8:00 PM the day turns');
  assert.equal(ctx.cryptoPrevClose(candles, Date.UTC(2026, 11, 22, 23, 59)), 2350, 'a minute before, still the 22nd');
  assert.equal(ctx.cryptoPrevClose(candles.filter(c => c[0] !== today - DAY), Date.UTC(2026, 11, 23, 12)), '', 'a day missing: no change of two days');
});

test('Holdings: a crypto down since 00:00 UTC and up since 12:00 AM shows the fall, as TradingView', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'ETHUSD', 0.5, 2600, 1100, '', 'USD', 'manual', '', '']]);
  const today = Math.floor(Date.now() / 86400000) * DAY, asked = [];
  mock.services.UrlFetchApp.fetchAll = requests => requests.map(({ url }) => {
    asked.push(url);
    const body = /\/spot$/.test(url) ? { data: { amount: '2425' } }
      : /granularity=86400/.test(url) ? [candle(today, 2501, 2425), candle(today - DAY, 2350, 2500), candle(today - 2 * DAY, 2300, 2350)]
      : [candle(new Date(/start=([^&]+)/.exec(url)[1]).getTime() / 1000, 2420, 2425)];   // 12:00 AM's hourly candle
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
  });
  h.ctx.UrlFetchApp.fetchAll = mock.services.UrlFetchApp.fetchAll;
  h.ctx.refreshHoldings();
  const sheet = mock.ss.getSheetByName('Holdings'), eth = holdingRow(h, sheet, 'ETHUSD');
  const day = sheet.getRange(eth.row, h.get('DAY_CHANGE_COL')).getValue();
  assert.ok(Math.abs(day - (2425 / 2500 - 1)) < 1e-9, 'day: ' + day);
  assert.match(String(eth.spark), /\{2350,2500,2425\}/);
  assert.ok(!asked.some(u => /granularity=3600/.test(u)), 'the daily candles are enough');
});
