'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.167 (requested): the daily email says which statements arrived since the last one sent — its cut, what is due or the
// balance, what it added — and, once, the one that should have come and didn't. Figures invented.
const DAY = 86400000;
function book() {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.getOrCreateSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const log = () => JSON.parse(mock.props.STATEMENT_LOG || '{}');
  return { mock, h, log };
}
const note = (h, entries, now, since, opts) => h.plain(h.ctx.statementNotices(entries, since, now, Object.assign({ usdRate: 60, minimums: {} }, opts)));
const entry = (name, over) => ({ [name]: Object.assign({ name, kind: 'account', id: 'm-' + name, cut: '2026-11-30', arrived: '2026-12-05T10:00:00.000Z',
  read: '2026-12-05T10:05:00.000Z', added: 0, purchases: 0, review: 0 }, over) });
const NOW = new Date('2026-12-06T11:00:00.000Z'), SINCE = '2026-12-05T09:00:00.000Z';

test('reading a statement email notes it, with the rows it really added; read again, nothing changes', () => {
  const { h, log } = book();
  h.ctx.statementPdfText = () => fixture('bdi_estado_cuenta_pdf');
  const message = { getSubject: () => 'Estado de Cuenta Digital BDI DOP - Marzo 2026.', getId: () => 'mail1', getDate: () => h.date(2026, 4, 5, 9),
    getAttachments: () => [{ getContentType: () => 'application/pdf', getName: () => 'e.pdf', copyBlob: () => null }] };
  const read = () => {
    const stats = h.ctx.newParseStats();
    const items = h.ctx.parseStatementEmail(message, 'BDI', h.get('BANK_PATTERNS').BDI.statement, {}, stats).items;
    const saved = h.ctx.saveTransactions(items);
    h.ctx.noteStatements(stats.statements, saved.rows);
    return items.length;
  };
  // one of its rows was already saved from its alert
  h.ctx.saveTransactions([{ date: h.date(2026, 3, 12), bank: 'BDI', merchant: 'x', amount: 1500, currency: 'DOP', category: 'Exclude', type: 'Transfer', messageId: 'alert_0', txRef: '' }]);
  const n = read(), first = log()['BDI Savings DOP'];
  assert.equal(n, 6);
  assert.deepEqual([first.name, first.kind, first.cut, first.balance, first.currency, first.added, first.review], ['BDI Savings DOP', 'account', '2026-03-31', 2218, 'DOP', 5, 3]);
  read();
  assert.deepEqual(log()['BDI Savings DOP'], first, 'the second read adds nothing and is no news');
});

test('a card: what is due and when, and the purchases the alerts missed; one whose PDF gives no amount still shows', () => {
  const h = load();
  const r = note(h, Object.assign(entry('BHD card', { kind: 'card', cut: '2026-12-04', closing: 18400, due: '2026-12-28', added: 4, purchases: 3 }),
    entry('QIK card', { kind: 'card', cut: '2026-12-01' })), NOW, SINCE);
  assert.deepEqual(r.received, [{ title: 'BHD card', meta: 'cut Dec 4 · due Dec 28 · 3 purchases the alerts missed', right: 'RD$18,400' },
    { title: 'QIK card', meta: 'cut Dec 1 · nothing new', right: '' }]);
});

test('a savings account: its balance in its currency, and against the minimum; movements without a category', () => {
  const h = load();
  const r = note(h, Object.assign(entry('BDI Savings USD', { balance: 940, currency: 'USD', added: 1, review: 1 }), entry('BDI Savings DOP', { balance: 72000, currency: 'DOP' })),
    NOW, SINCE, { minimums: { 'bdi savings usd': 1000, 'bdi savings dop': 1000 } });
  assert.deepEqual(r.received, [{ title: 'BDI Savings DOP', meta: 'cut Nov 30 · above your minimum · nothing new', right: 'RD$72,000' },
    { title: 'BDI Savings USD', meta: 'cut Nov 30 · ⚠ US$60 under your minimum · 1 new movement, 1 needs a category', right: 'US$940' }]);
});

test('only news: not one read before the last summary, nor an old email read by date range', () => {
  const h = load();
  assert.deepEqual(note(h, entry('A', { read: '2026-12-05T08:00:00.000Z' }), NOW, SINCE).received, []);
  assert.deepEqual(note(h, entry('A', { arrived: '2026-11-04T10:00:00.000Z', read: '2026-12-06T10:00:00.000Z', lateSaid: '2026-11-04T10:00:00.000Z' }), NOW, SINCE).received, []);
});

test('one that did not come: a month and ten days after the last, said once, and not for an account gone quiet long ago', () => {
  const h = load(), at = (arrived, now, over) => note(h, entry('BDI Savings USD', Object.assign({ arrived, read: arrived, cut: '2026-10-31' }, over)), new Date(now), now).late;
  const last = '2026-11-04T12:00:00.000Z';
  assert.deepEqual(at(last, '2026-12-13T12:00:00.000Z'), []);
  const late = at(last, '2026-12-16T12:00:00.000Z');
  assert.equal(late.length, 1);
  assert.match(late[0].text, /^No statement from BDI Savings USD since the one of Oct 31, which arrived on Nov 4/);
  assert.deepEqual(at(last, '2026-12-16T12:00:00.000Z', { lateSaid: last }), []);
  assert.deepEqual(at('2026-07-04T12:00:00.000Z', '2026-12-16T12:00:00.000Z'), []);
});

test('an older statement read later does not replace the newer one; two of a run keep the newest', () => {
  const { h, log } = book(), s = (id, cut, day) => ({ id, name: 'BHD card', kind: 'card', cut, arrived: new Date(2026, 10, day).toISOString() });
  h.ctx.noteStatements([s('a', '2026-11-04', 5), s('b', '2026-12-04', 35)], []);
  h.ctx.noteStatements([s('c', '2026-10-04', -20)], []);
  assert.equal(log()['BHD card'].id, 'b');
});

test('sent for real: the statement once, the late one once, also when the first sending fails', () => {
  const mock = makeServices({ ui: true });
  let fails = true;
  const sendEmail = mock.services.GmailApp.sendEmail;
  mock.services.GmailApp.sendEmail = function () { if (fails) throw new Error('no quota'); return sendEmail.apply(this, arguments); };
  const h = load({ services: mock.services }), ago = d => new Date(Date.now() - d * DAY).toISOString();
  h.ctx.saveSetupConfig({ email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'manual', deductions: { ARS: 0, AFP: 0, ISR: 0, taxRate: 0 },
    banksToTrack: { BHD: true }, notify: { enabled: true, email: '', hour: 7, sections: { totals: true } }, timestamp: '2026-11-01T12:00:00Z' });
  mock.props.FT_SUMMARY_RUN = JSON.stringify({ started: ago(1), sent: ago(1), cashback: true });
  mock.props.STATEMENT_LOG = JSON.stringify(Object.assign(entry('BHD card', { kind: 'card', closing: 18400, due: '2026-12-28', arrived: ago(0.2), read: ago(0.1) }),
    entry('BDI Savings USD', { arrived: ago(50), read: ago(50) })));
  h.ctx.sendDailySummary();
  fails = false;
  h.ctx.sendDailySummary(); h.ctx.sendDailySummary();
  const [one, two] = mock.gmail.sent.map(x => x.body);
  assert.match(one, /Statements received:\n {2}• BHD card — RD\$18,400 — cut Nov 30/);
  assert.match(one, /No statement from BDI Savings USD/);
  assert.match(mock.gmail.sent[0].options.htmlBody, />Statements received<\/div>/);
  assert.doesNotMatch(two, /Statements received|No statement from/);
});

test('a pension or fund statement is noted too, with its balance', () => {
  const { h, log } = book();
  h.ctx.noteStatements(h.ctx.fundStatementNotes({ getId: () => 'f1', getDate: () => h.date(2026, 12, 3) }, [{ type: 'Deposit', account: 'My fund', amount: 5, currency: 'DOP', date: h.date(2026, 11, 30) },
    { type: 'Valuation', account: 'My fund', qty: 10, price: 200, amount: '', currency: 'DOP', date: h.date(2026, 11, 30) }]), []);
  const x = log()['My fund'];
  assert.deepEqual([x.kind, x.cut, x.balance, x.currency], ['fund', '2026-11-30', 2000, 'DOP']);
  assert.deepEqual(note(h, { 'My fund': Object.assign(x, { read: '2026-12-05T10:00:00.000Z' }) }, NOW, SINCE).received, [{ title: 'My fund', meta: 'cut Nov 30', right: 'RD$2,000' }]);
});

test('a whole run notes the statement it read', () => {
  const { mock, h, log } = book();
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'], ['banksToTrack', JSON.stringify({ BDI: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.statementPdfText = () => fixture('bdi_estado_cuenta_pdf');
  const m = h.fakeMessage({ subject: 'Estado de Cuenta Digital BDI DOP - Marzo 2026.', from: 'estados@bdi.com.do', body: 'Anexo', date: h.date(2026, 4, 5, 9), id: 'st1' });
  m.getAttachments = () => [{ getContentType: () => 'application/pdf', getName: () => 'e.pdf', copyBlob: () => null }];
  mock.gmail.threads.push(fakeThread('t1', [m]));
  h.ctx.runGmailMonitorForDateRange('2026-04-01', '2026-04-10');
  assert.deepEqual([log()['BDI Savings DOP'].id, log()['BDI Savings DOP'].added], ['st1', 6]);
});
