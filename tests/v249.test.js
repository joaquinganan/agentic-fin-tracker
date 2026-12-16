'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.149 (requested): the daily email says when a bank credited cashback. Banks don't send an alert: the tracker learns
// of it from the card's statement, days after the credit, so what counts as news is when the row was SAVED — since the
// last summary that was sent — not its date. The tile of the month says it is an estimate. Data invented.
const RATES = { USD: 60, EUR: 64, COP: 0.015 };
const SINCE = '2026-12-13T11:00:00.000Z', BEFORE = '2026-12-13T10:59:59.000Z', AFTER = '2026-12-14T10:05:00.000Z';
const CARD = { bank: 'LAFISE', product: 'SOME_OTHER_CARD', rate: 0.02, name: 'Test' };
const row = (date, bank, amount, type, stamp, extra) => {
  const r = new Array(15).fill('');
  Object.assign(r, { 0: date, 1: bank, 2: bank + ' cashback (statement)', 3: amount, 4: 'DOP', 8: stamp, 11: type, 13: bank + ':STMT:x' }, extra || {});
  return r;
};
function daily(rowsOf, opts, mailOpts) {
  const h = load();
  const s = h.ctx.computeDailySummary([new Array(15).fill('h')].concat(rowsOf(h)), Object.assign({ today: h.date(2026, 12, 14, 7), rates: RATES,
    netIncomeDop: 100000, cards: [CARD], promotions: [], cashbackSince: SINCE }, opts || {}));
  return { h, s, mail: h.ctx.buildDailySummaryEmail(s, mailOpts || {}) };
}

test('cashback saved since the last summary is said, with the day the bank credited it', () => {
  const { h, s, mail } = daily(h => [
    row(h.date(2026, 12, 2), 'BANESCO', 100, 'Cashback', AFTER),
    row(h.date(2026, 12, 5), 'BANESCO', 250, 'Cashback', AFTER),
    row(h.date(2026, 12, 4), 'LAFISE', 10, 'Cashback', AFTER, { 4: 'USD' }),
    row(h.date(2026, 12, 3), 'QIK', 77, 'Cashback', BEFORE),          // already in an earlier summary
    row(h.date(2026, 12, 13), 'BDI', 88, 'Card Payment', AFTER)]);
  assert.deepEqual(h.plain(s.cashbackCredits), [
    { bank: 'LAFISE', amount: 600, text: 'credited Dec 4 · from the card statement' },
    { bank: 'BANESCO', amount: 350, text: 'credited Dec 2 – Dec 5 · 2 credits · from the card statement' }]);
  assert.match(mail.html, />Cashback credited<\/div>/);
  assert.match(mail.text, /Cashback credited:\n {2}• LAFISE — RD\$600 — credited Dec 4 · from the card statement\n {2}• BANESCO — RD\$350/);
  assert.equal(s.spent, 0, 'never spending');
  assert.equal(s.mtd, 0, 'nor taken off the month');
});

test('a timestamp Sheets turned into a date counts the same; an old statement read again, or no timestamp, is not news', () => {
  const { h, s } = daily(h => [
    row(h.date(2026, 12, 5), 'BANESCO', 250, 'Cashback', h.date(2026, 12, 14, 6)),
    row(h.date(2026, 8, 5), 'LAFISE', 900, 'Cashback', AFTER),         // a date-range run over past months
    row(h.date(2026, 12, 6), 'QIK', 5, 'Cashback', '')]);
  assert.deepEqual(h.plain(s.cashbackCredits).map(c => c.bank), ['BANESCO']);
});

test('nothing credited, or the card section turned off: no section', () => {
  assert.doesNotMatch(daily(() => []).mail.html, /Cashback credited/);
  const off = daily(h => [row(h.date(2026, 12, 5), 'BANESCO', 250, 'Cashback', AFTER)], {}, { sections: { cashback: false } });
  assert.doesNotMatch(off.mail.html + off.mail.text, /Cashback credited/);
});

test('the month\'s cashback says it is an estimate', () => {
  const { mail } = daily(() => []);
  assert.match(mail.html, />Cashback \(est\.\)<\/div>/);
  assert.match(mail.text, /Cashback this month \(estimated\): /);
});

test('lastSummarySentAt: the start of the last one sent, kept through a failed one; the last week without any (v1.1.151)', () => {
  const h = load(), now = h.date(2026, 12, 14, 7), weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();
  const at = p => h.ctx.lastSummarySentAt(p, now);
  assert.equal(at({ started: SINCE, sent: AFTER, cashback: true }), SINCE);
  assert.equal(at({ started: AFTER, error: 'x', lastSent: SINCE, cashback: true }), SINCE);
  assert.equal(at({ started: AFTER, sent: AFTER }), weekAgo);
  assert.equal(at(null), weekAgo);
});

test('sent for real: said once; when the sending fails, the next summary still says it', () => {
  const mock = makeServices({ ui: true });
  let fails = true;
  const sendEmail = mock.services.GmailApp.sendEmail;
  mock.services.GmailApp.sendEmail = function () { if (fails) throw new Error('no quota'); return sendEmail.apply(this, arguments); };
  const h = load({ services: mock.services });
  h.ctx.saveSetupConfig({ email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'manual',
    deductions: { ARS: 0, AFP: 0, ISR: 0, taxRate: 0 }, banksToTrack: { BANESCO: true },
    notify: { enabled: true, email: '', hour: 7, sections: { totals: true, cashback: true } }, timestamp: '2026-11-01T12:00:00Z' });
  const ago = hours => new Date(Date.now() - hours * 3600000).toISOString();
  // the last one sent was two days ago; the statement was read 30 hours ago; yesterday's summary failed
  mock.props.FT_SUMMARY_RUN = JSON.stringify({ started: ago(48), sent: ago(48), cashback: true });
  h.ctx.initializeTransactionsSheet();
  const d = new Date(Date.now() - 5 * 86400000);
  const r = row(h.date(d.getFullYear(), d.getMonth() + 1, d.getDate()), 'BANESCO', 250, 'Cashback', ago(30));
  mock.ss.getSheetByName('Transactions').getRange(2, 1, 1, 15).setValues([r]);
  h.ctx.sendDailySummary();
  assert.equal(mock.gmail.sent.length, 0);
  fails = false;
  h.ctx.sendDailySummary();
  assert.match(mock.gmail.sent[0].body, /Cashback credited:\n {2}• BANESCO — RD\$250/);
  h.ctx.sendDailySummary();
  assert.doesNotMatch(mock.gmail.sent[1].body, /Cashback credited/);
});
