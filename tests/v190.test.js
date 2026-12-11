'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.90: the 7:47 AM daily summary of Nov 20 was stopped at Apps Script's 6-minute limit (360 s, no email; sent by hand
// the same morning it took 24 s). Its log held only "Exceeded maximum execution time": the summary logged nothing before
// sending, so there was no telling which step took the time. A cut-off runs no catch or finally, so each step is recorded
// before it starts; the next summary and Start here say the last one wasn't sent. Prices and data invented.

const PROP = 'FT_SUMMARY_RUN';
const candleUrl = (pair, iso, isoEnd) => 'https://api.exchange.coinbase.com/products/' + pair +
  '/candles?granularity=3600&start=' + iso + '&end=' + isoEnd;

function setup(opts) {
  opts = opts || {};
  const mock = makeServices({ ui: true });
  const seen = { fetch: [], send: [] };
  // what a cut-off at that moment would leave: the record as it stands when the step is running
  const fetchAll = mock.services.UrlFetchApp.fetchAll;
  mock.services.UrlFetchApp.fetchAll = function (requests) { seen.fetch.push(mock.props[PROP]); return fetchAll.call(this, requests); };
  const sendEmail = mock.services.GmailApp.sendEmail;
  mock.services.GmailApp.sendEmail = function () {
    seen.send.push(mock.props[PROP]);
    if (opts.sendFails) throw new Error('Service invoked too many times for one day: email.');
    return sendEmail.apply(this, arguments);
  };
  const h = load({ services: mock.services });
  h.ctx.saveSetupConfig({ email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'manual',
    deductions: { ARS: 0, AFP: 0, ISR: 0, taxRate: 0 }, banksToTrack: { BHD: true },
    notify: { enabled: true, email: '', hour: 7, sections: { totals: true } }, timestamp: '2026-11-01T12:00:00Z' });
  if (opts.crypto) {
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 11, 1), 'HAPI', 'Buy', 'GOOGL', 2, 150, 300, '', 'USD', 'manual', '', '']]);
    h.ctx.recordPortfolioHistory([{ account: 'HAPI', ticker: 'GOOGL', qty: 2, price: 150, value: 300 },
      { account: 'Wallet', ticker: 'BTCUSD', qty: 0.01, price: 80000, value: 800 }], '2026-11-18');
    h.ctx.recordPortfolioHistory([{ account: 'HAPI', ticker: 'GOOGL', qty: 2, price: 160, value: 320 },
      { account: 'Wallet', ticker: 'BTCUSD', qty: 0.01, price: 90000, value: 900 }], '2026-11-19');
  }
  return { h, mock, seen };
}
const record = mock => JSON.parse(mock.props[PROP]);
const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();

test('each step is recorded before it starts and timed in the log; a sent summary is recorded as sent', () => {
  const { h, mock, seen } = setup({ crypto: true });
  h.ctx.sendDailySummary();
  assert.equal(mock.gmail.sent.length, 1);
  assert.equal(JSON.parse(seen.fetch[0]).step, 'investments: crypto prices', 'cut off while Coinbase answers: that step is said');
  const atSend = JSON.parse(seen.send[0]);
  assert.equal(atSend.step, 'send');
  assert.equal(atSend.sent, undefined, 'not sent yet while sending');
  const done = record(mock);
  assert.ok(done.sent && done.started, 'sent, with when it started');
  assert.equal(done.error, undefined);
  const laps = h.logs.filter(l => l.indexOf('⏱ summary › ') === 0).map(l => l.replace(/: \d+ s$/, '').slice('⏱ summary › '.length));
  assert.deepEqual(laps, ['settings', 'transactions', 'investments', 'investments: crypto prices', 'investments: brief', 'build', 'send']);
});

test('without crypto: no Coinbase step', () => {
  const { h } = setup();
  h.ctx.sendDailySummary();
  const laps = h.logs.filter(l => l.indexOf('⏱ summary › ') === 0).map(l => l.replace(/: \d+ s$/, '').slice('⏱ summary › '.length));
  assert.deepEqual(laps, ['settings', 'transactions', 'investments', 'build', 'send']);
});

test('a summary cut off at the limit: the next one says so, once', () => {
  const { h, mock } = setup();
  mock.props[PROP] = JSON.stringify({ started: ago(24 * 60), step: 'investments: crypto prices' });
  h.ctx.sendDailySummary();
  const first = mock.gmail.sent[0];
  assert.match(first.body, /The daily summary of .+ at .+ was not sent: Apps Script stopped it at its 6-minute limit during "investments: crypto prices"\./);
  assert.match(first.body, /"⏱ summary" lines/);
  assert.ok(first.options.htmlBody.includes('was not sent'), 'in the HTML too');
  h.ctx.sendDailySummary();
  assert.doesNotMatch(mock.gmail.sent[1].body, /was not sent/, 'the one after a sent summary says nothing');
});

test('one that started under 6 minutes ago is still being sent: no notice', () => {
  const { h, mock } = setup();
  mock.props[PROP] = JSON.stringify({ started: ago(2), step: 'send' });
  h.ctx.sendDailySummary();
  assert.doesNotMatch(mock.gmail.sent[0].body, /was not sent/);
});

test('a summary that failed records the step and the error; the next one (sent by hand) says so', () => {
  const failing = setup({ sendFails: true });
  failing.h.ctx.sendDailySummary();   // the trigger handler logs the error, never throws
  const r = record(failing.mock);
  assert.equal(r.step, 'send');
  assert.match(r.error, /too many times/);
  assert.equal(r.sent, undefined);
  assert.ok(failing.h.logs.some(l => /❌ Daily summary failed/.test(l)));

  const { h, mock } = setup();
  mock.props[PROP] = JSON.stringify(r);
  h.ctx.sendDailySummaryNow();
  assert.match(mock.gmail.sent[0].body, /was not sent: it failed during "send": Service invoked too many times/);
});

test('summaryNotSentNotice: nothing for a sent, missing or unreadable record', () => {
  const h = load();
  const now = new Date();
  // v1.1.105: measured from `now` — ago() reads the clock again, a millisecond later, and 6 minutes became 5.99 (flaky)
  const before = minutes => new Date(now.getTime() - minutes * 60000).toISOString();
  assert.equal(h.ctx.summaryNotSentNotice(null, now), null);
  assert.equal(h.ctx.summaryNotSentNotice({ started: before(600), sent: before(599) }, now), null);
  assert.equal(h.ctx.summaryNotSentNotice({ started: 'not a date' }, now), null);
  assert.equal(h.ctx.summaryNotSentNotice({ started: before(5.9) }, now), null);
  assert.equal(h.plain(h.ctx.summaryNotSentNotice({ started: before(6) }, now)).tone, 'warn');
});

test('Start here: the daily email step warns, with a button to send it now; back to done once one is sent', () => {
  const { h, mock } = setup();
  h.ctx.createTrigger();
  mock.props[PROP] = JSON.stringify({ started: ago(30), step: 'investments' });
  const step = () => h.plain(h.ctx.startHereStatus()).steps.find(s => s.id === 'dailyEmail');
  const warned = step();
  assert.equal(warned.status, 'warn');
  assert.match(warned.title, /^The daily summary of .+ was not sent$/);
  assert.match(warned.detail, /6-minute limit during "investments"/);
  assert.equal(warned.action.fn, 'sendDailySummaryNow');
  assert.ok(h.plain(h.get('START_HERE_ACTIONS')).includes('sendDailySummaryNow'), 'the sidebar may call it');
  h.ctx.sendDailySummaryNow();
  assert.equal(step().status, 'done');
});
