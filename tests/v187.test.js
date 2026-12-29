'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.87: the 6 AM run of Nov 16 was cut off at 6 minutes (its log, shared by the user). Its window starts on the 1st,
// so by mid-month it re-read three statements (PDF) every day and checked 114 rows already saved — 0 new rows, ~90 s.
// Investments took 182 s (70 s on Nov 4) and the log could not say where; recategorize started at ~5 min and was cut.

const FROM = 'Banesco <estadodecuenta@banesco.com.do>';
const SUBJECT = 'Estado de Cuenta Tarjeta Banesco';

function book() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 95000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
   ['banksToTrack', JSON.stringify({ BANESCO: true, BHD: true })], ['setupDate', '2026-09-01']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  return { h, mock };
}

// the card statement email of v1.1.85 (invented data); each reading of its PDF is counted
function statementSetup() {
  const { h, mock } = book();
  const reads = { count: 0 };
  h.ctx.statementPdfText = () => { reads.count++; return fixture('statements/banesco_card'); };
  const statement = (id, day) => ({ getId: () => id, getFrom: () => FROM, getSubject: () => SUBJECT,
    getDate: () => h.date(2026, 10, day, 10), getPlainBody: () => 'Queremos compartir contigo el estado de Tus Finanzas', getBody: () => '',
    getAttachments: () => [{ getContentType: () => 'application/pdf', getName: () => 'Octubre_2026_0000.pdf', copyBlob: () => ({}) }],
    getThread: () => null, isUnread: () => true, markRead: () => {} });
  // the daily window, fixed on October (it follows today's date otherwise)
  h.ctx.computeDailyWindow = () => ({ startStr: '2026-10-01', endStr: '2026-10-31' });
  return { h, mock, reads, statement };
}
const txRows = mock => mock.ss.getSheetByName('Transactions')._rows(15).length;

test('reported: the daily run read the same statements every day — now once per version; its rows are still saved', () => {
  const { h, mock, reads, statement } = statementSetup();
  mock.gmail.threads.push(fakeThread('t1', [statement('st-oct', 13)]));
  h.ctx.runGmailMonitor();
  assert.equal(reads.count, 1, 'read the first time');
  const saved = txRows(mock);
  assert.equal(saved, 9, 'its rows are saved');
  assert.ok(h.plain(mock.ss.getSheetByName('Read Emails')._rows(2)).some(r => r[0] === 'st-oct' && r[1] === h.get('SCRIPT_VERSION')));
  h.ctx.runGmailMonitor();
  h.ctx.runGmailMonitor();
  assert.equal(reads.count, 1, 'not read again by the daily run');
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Read before, skipped: 1 email/);
  assert.equal(txRows(mock), saved);
});

test('asked: a new statement (next month) is another email, read when it arrives, with the same version', () => {
  const { h, mock, reads, statement } = statementSetup();
  mock.gmail.threads.push(fakeThread('t1', [statement('st-oct', 13)]));
  h.ctx.runGmailMonitor();
  mock.gmail.threads.push(fakeThread('t2', [statement('st-nov', 20)]));
  h.ctx.runGmailMonitor();
  assert.equal(reads.count, 2, 'only the new one is read');
});

test('after an update, and by date range, a statement is read again (a newer version may take more rows)', () => {
  const { h, mock, reads, statement } = statementSetup();
  mock.gmail.threads.push(fakeThread('t1', [statement('st-oct', 13)]));
  h.ctx.runGmailMonitor();
  h.ctx.runGmailMonitorForDateRange('2026-10-01', '2026-10-31');
  assert.equal(reads.count, 2, 'Monitor by Date Range reads it again');
  const log = mock.ss.getSheetByName('Read Emails');
  log.getRange(2, 2, 1, 1).setValues([['1.1.0']]);
  h.ctx.runGmailMonitor();
  assert.equal(reads.count, 3, 'read once more after an update');
  h.ctx.runGmailMonitor();
  assert.equal(reads.count, 3);
  assert.equal(txRows(mock), 9, 'never saved twice');
});

test('a statement whose rows failed to save is read again the next day; one that could not be read is retried', () => {
  const { h, mock, reads, statement } = statementSetup();
  mock.gmail.threads.push(fakeThread('t1', [statement('st-oct', 13)]));
  const save = h.ctx.saveTransactions;
  h.ctx.saveTransactions = list => Object.assign(save(list.slice(1)), { failed: 1 });
  h.ctx.runGmailMonitor();
  h.ctx.saveTransactions = save;
  h.ctx.runGmailMonitor();
  assert.equal(reads.count, 2, 'read again: one of its rows was not saved');
  assert.equal(txRows(mock), 9);
  // a statement that doesn't add up (Unrecognized) is not logged as read
  const { h: h2, mock: mock2, reads: reads2, statement: statement2 } = statementSetup();
  h2.ctx.statementPdfText = () => { reads2.count++; return fixture('statements/banesco_card').replace(/Total transacciones/, 'Total x'); };
  mock2.gmail.threads.push(fakeThread('t1', [statement2('st-bad', 13)]));
  h2.ctx.runGmailMonitor();
  h2.ctx.runGmailMonitor();
  assert.equal(reads2.count, 2);
});

test('other emails already saved are still skipped as before (the statement rule did not change them)', () => {
  const { h, mock } = book();
  const m = h.fakeMessage({ subject: 'BHD Notificación de Transacciones', from: 'Alertas@bhd.com.do', body: fixture('bhd_consumo_cacharepa'),
    date: h.date(2026, 10, 3, 10), id: 'bhd1' });
  const read = m.getPlainBody; let n = 0; m.getPlainBody = () => { n++; return read.call(m); };
  mock.gmail.threads.push(fakeThread('t1', [m]));
  h.ctx.computeDailyWindow = () => ({ startStr: '2026-10-01', endStr: '2026-10-31' });
  h.ctx.runGmailMonitor();
  const first = n;
  h.ctx.runGmailMonitor();
  h.ctx.runGmailMonitorForDateRange('2026-10-01', '2026-10-31');
  assert.ok(first > 0);
  assert.equal(n, first, 'a saved email is not read again, daily or by range');
});

// ---------- recategorize is not started without the time it needs
function timedRun(investmentsEndsAtMs) {
  const { h, mock } = book();
  // the clock starts at 1 s (a start at 0 reads as "no start time"); investments ends at the given time
  h.get('var __now = 1000; runClock = () => __now;');
  h.ctx.runInvestmentsStep = () => { h.get('__now = ' + (1000 + investmentsEndsAtMs)); return null; };
  h.ctx.runGmailMonitorForDateRange('2026-10-01', '2026-10-31');
  return { h, summary: mock.ui.alerts[mock.ui.alerts.length - 1] };
}

test('reported: recategorize started at ~5 min and was cut at 6 — now left for the next run with less than 2 minutes left', () => {
  const late = timedRun(250 * 1000);
  assert.match(late.summary, /⏭ Left for the next run: recategorize —/);
  assert.ok(!late.h.logs.some(l => /Auto-recategorize/.test(l)), 'not started');
  assert.ok(late.h.logs.some(l => /⏭ recategorize left for the next run: 110 s left, it needs about 120 s/.test(l)));
  assert.ok(late.h.logs.some(l => /⏱ unrecognized:/.test(l)), 'the short steps after it still run');
  const inTime = timedRun(230 * 1000);
  assert.ok(inTime.h.logs.some(l => /Auto-recategorize/.test(l)), 'with 130 s left it runs');
  assert.doesNotMatch(inTime.summary, /Left for the next run/);
});

// ---------- where investments' time goes
test('investments logs the time of each part (182 s on Nov 16 and the log could not say where)', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'AAA', 2, 50, 100, '', 'USD', 'manual', '', '']]);
  h.ctx.runInvestmentsStep(null);
  const parts = h.logs.filter(l => /^⏱ investments › /.test(l)).map(l => l.replace(/^⏱ investments › (.*): \d+ s$/, '$1'));
  assert.deepEqual(parts, ['broker emails', 'bank deposits', 'ledger save', 'holdings and crypto prices', 'holdings table', 'flush',
    'live prices', 'order by weight', 'portfolio history', 'investment years', 'performance', 'deposit notices']);   // v1.1.193: the years
  // a refresh from the menu (no timer given) logs nothing of this
  h.logs.length = 0;
  h.ctx.refreshHoldings();
  assert.ok(!h.logs.some(l => /⏱ investments/.test(l)));
});
