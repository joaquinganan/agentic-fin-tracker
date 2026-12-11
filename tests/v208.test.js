'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.108: AFP Popular and BHD Fondos statements (PDFs locked with the cédula) → the Investment Ledger. Invented data
// in the real statements' layout; the PDF reading itself is v1.1.97's (here the text is given).

test('AFP balance: the balance and the contributions to date', () => {
  const { ctx, plain } = load();
  assert.deepEqual(plain(ctx.parseAfpBalance(fixture('afp_balance_pdf'))), { day: '2026-11-30', balance: 600000, contributions: 400500 });
  assert.match(plain(ctx.parseAfpBalance('Nada aquí')).problem, /not found/);
});

test('BHD fund: units, the unit\'s value, the balance; the month\'s contributions and redemptions; units × value must give the balance', () => {
  const { ctx, plain } = load(), text = fixture('bhd_fondo_pdf');
  assert.deepEqual(plain(ctx.parseBhdFundStatement(text)), { fund: 'BHD LIQUIDEZ', day: '2026-05-31', units: 44.975124, unitValue: 2010,
    balance: 90400, contributions: 10000, redemptions: 0 });
  assert.match(plain(ctx.parseBhdFundStatement(text.replace('$ 90,400.00', '$ 95,400.00'))).problem, /is not the final balance/);
  assert.match(plain(ctx.parseBhdFundStatement(text.replace(/Periodo:.*\n/, ''))).problem, /not found/);
  assert.equal(ctx.fundAccountName('BHD LIQUIDEZ'), 'BHD Liquidez');
});

test('the account: the one already in Investment Accounts, or one named after the statement', () => {
  const { ctx } = load();
  const accounts = [{ account: 'AFP', kind: 'Broker' }, { account: 'Mi pensión AFP', kind: 'Pension' }, { account: 'Fondo Liquidez BHD', kind: 'Fund' }];
  assert.equal(ctx.statementAccount(accounts, 'Pension', 'AFP', 'AFP Popular'), 'Mi pensión AFP');
  assert.equal(ctx.statementAccount(accounts, 'Fund', 'LIQUIDEZ', 'BHD Liquidez'), 'Fondo Liquidez BHD');
  assert.equal(ctx.statementAccount([], 'Pension', 'AFP', 'AFP Popular'), 'AFP Popular');
});

test('AFP deposits: what the contributions grew since the previous statement — none for the first one', () => {
  const { ctx, plain } = load();
  const ev = (day, contributions) => ({ date: new Date(2026, 0, 1), account: 'AFP Popular', type: 'Valuation', id: 'afp:' + day, day, contributions });
  assert.deepEqual(plain(ctx.afpContributionDeposits([ev('2026-10-31', 390000)], [[]])), []);
  const both = plain(ctx.afpContributionDeposits([ev('2026-11-30', 400500), ev('2026-10-31', 390000)], [[]]));
  assert.deepEqual(both.map(d => [d.type, d.amount, d.id]), [['Deposit', 10500, 'afp:2026-11-30:in']]);
  const ledger = [new Array(12).fill('h'), [new Date(2026, 9, 31), 'AFP Popular', 'Valuation', '', '', '', 590000, '', 'DOP', 'statement',
    'AFP Popular statement · contributions to date 390000.00', 'afp:2026-10-31']];
  assert.deepEqual(plain(ctx.afpContributionDeposits([ev('2026-11-30', 400500)], ledger)).map(d => d.amount), [10500], 'the previous one from the ledger');
});

// ---- a run, with the emails
const msg = (h, id, from, subject, date, attachments) => ({ getId: () => id, getFrom: () => from, getSubject: () => subject, getDate: () => date,
  getPlainBody: () => 'Para visualizarla ingrese el número de su cédula', getBody: () => '', getThread: () => null,
  getAttachments: () => attachments.map(a => ({ getName: () => a.name, getContentType: () => 'application/octet-stream', copyBlob: () => ({ text: a.text }) })),
  isUnread: () => true, markRead: () => {}, addLabel: () => {} });

function book() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BHD":true}'], ['monthlyIncome', 1000], ['incomeCurrency', 'USD']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.getOrCreateLedgerSheet();
  h.ctx.statementPdfText = blob => blob.text;   // the locked PDF, already opened (v1.1.97 is tested on its own)
  return { h, mock };
}

test('a run: the AFP balance and the BHD fund become Valuations (and the fund\'s contribution a Deposit); the six-monthly AFP email and the fact sheet are left out; a second run adds nothing', () => {
  const { h, mock } = book();
  mock.gmail.threads.push(fakeThread('t-afp', [msg(h, 'm-afp', 'AFP Popular <estadodecuenta@afppopular.com.do>', 'AFP POPULAR, Notificacion de Balance. 000000000',
    h.date(2026, 12, 3, 9), [{ name: 'B-0000.pdf', text: fixture('afp_balance_pdf') }])]));
  mock.gmail.threads.push(fakeThread('t-afp6', [msg(h, 'm-afp6', 'AFP Popular <estadodecuenta@afppopular.com.do>', 'AFP POPULAR, Estado de Cuenta periodo 01/07/2026 al 31/12/2026',
    h.date(2026, 12, 4, 9), [{ name: 'EC-0000.pdf', text: 'otra cosa' }])]));
  mock.gmail.threads.push(fakeThread('t-bhd', [msg(h, 'm-bhd', 'NotificacionesBHDFONDOS <Notificacionesbhdfondos@bhd.com.do>', 'ESTADO DE CUENTA - FONDO DE INVERSIÓN',
    h.date(2026, 12, 2, 4), [{ name: 'bhd liquidez - ficha tecnica.pdf', text: 'ficha' }, { name: 'Extracto_0_2026_5.pdf', text: fixture('bhd_fondo_pdf') }])]));
  h.ctx.runGmailMonitorForDateRange('2026-12-01', '2026-12-10');
  const rows = () => h.plain(mock.ss.getSheetByName('Investment Ledger')._rows(12)).filter(r => /^(afp|bhdfondos):/.test(r[11]));
  assert.deepEqual(rows().map(r => [r[1], r[2], r[4], r[5], r[6], r[8]]).sort(), [
    ['AFP Popular', 'Valuation', '', '', 600000, 'DOP'],
    ['BHD Liquidez', 'Deposit', '', '', 10000, 'DOP'],
    ['BHD Liquidez', 'Valuation', 44.975124, 2010, '', 'DOP']]);
  const accounts = h.plain(h.ctx.readInvestmentAccounts());
  assert.ok(accounts.some(a => a.account === 'AFP Popular' && a.kind === 'Pension') && accounts.some(a => a.account === 'BHD Liquidez' && a.kind === 'Fund'));
  const un = mock.ss.getSheetByName('Unrecognized');
  assert.ok(!un || !h.plain(un._rows(10)).some(r => /^m-(afp|bhd)/.test(r[9])), 'nothing unread');
  h.ctx.runGmailMonitorForDateRange('2026-12-01', '2026-12-10');
  assert.equal(rows().length, 3);
});

test('a run: a balance you typed for that account and day stays (the statement\'s isn\'t added); an unreadable statement goes to Unrecognized', () => {
  const { h, mock } = book();
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 11, 30), 'AFP Popular', 'Valuation', '', '', '', 599000, '', 'DOP', 'manual', '', '']]);
  mock.gmail.threads.push(fakeThread('t-afp', [msg(h, 'm-afp', 'AFP Popular <estadodecuenta@afppopular.com.do>', 'AFP POPULAR, Notificacion de Balance. 000000000',
    h.date(2026, 12, 3, 9), [{ name: 'B-0000.pdf', text: fixture('afp_balance_pdf') }])]));
  mock.gmail.threads.push(fakeThread('t-bhd', [msg(h, 'm-bhd', 'NotificacionesBHDFONDOS <Notificacionesbhdfondos@bhd.com.do>', 'ESTADO DE CUENTA - FONDO DE INVERSIÓN',
    h.date(2026, 12, 2, 4), [{ name: 'Extracto_0_2026_5.pdf', text: fixture('bhd_fondo_pdf').replace('$ 90,400.00', '$ 1.00') }])]));
  h.ctx.runGmailMonitorForDateRange('2026-12-01', '2026-12-10');
  const ledger = h.plain(mock.ss.getSheetByName('Investment Ledger')._rows(12));
  assert.deepEqual(ledger.filter(r => r[1] === 'AFP Popular' && r[2] === 'Valuation').map(r => r[6]), [599000]);
  assert.ok(h.plain(mock.ss.getSheetByName('Unrecognized')._rows(10)).some(r => /is not the final balance/.test(r[3])));
});
