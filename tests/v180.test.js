'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.80 — Interactive Brokers through its Flex Web Service. IBKR's "Deposit Activity Update" email hides the amount
// ("A USD ****** … deposit"), so the report is the only source. The fixtures are INVENTED data with the structure of the
// first real report (Nov 2026, a deposit): rows without accountId, a date without a time, the sections in IBKR's order,
// empty sections as <Trades>\n</Trades>. ibkr_flex_deposit_only.xml has exactly that structure; ibkr_flex_statement.xml
// adds a trade, a dividend and its tax with the attribute names of IBKR's documentation (not seen real yet).
const XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'investments', 'ibkr_flex_statement.xml'), 'utf8');
const BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';
const TOKEN = 'abc123TOKEN456def789ghi012';
const SEND = BASE + 'SendRequest?t=' + TOKEN + '&q=1234567&v=3';
const GET = BASE + 'GetStatement?t=' + TOKEN + '&q=REF42&v=3';
const reference = (url) => '<FlexStatementResponse timestamp="03 November, 2026 06:15 AM EST">\n<Status>Success</Status>\n' +
  '<ReferenceCode>REF42</ReferenceCode>\n<Url>' + (url || BASE + 'GetStatement') + '</Url>\n</FlexStatementResponse>';
const failure = (code, message) => '<FlexStatementResponse timestamp="03 November, 2026 06:15 AM EST">\n<Status>Warn</Status>\n' +
  '<ErrorCode>' + code + '</ErrorCode>\n<ErrorMessage>' + message + '</ErrorMessage>\n</FlexStatementResponse>';

function book() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  return { h, mock };
}

test('flexElements: one object per element, attributes unescaped; Trade is not Trades, FlexStatement is not FlexStatements', () => {
  const h = load();
  const trades = h.plain(h.ctx.flexElements(XML, 'Trade'));
  assert.equal(trades.length, 1);
  assert.equal(trades[0].symbol, 'VTI');
  assert.equal(trades[0].netCash, '-203.35');
  assert.equal(trades[0].dateTime, '20261005;093512');
  assert.equal(h.ctx.flexElements(XML, 'FlexStatement').length, 1);
  assert.equal(h.ctx.flexElements(XML, 'CashTransaction').length, 3);
  const odd = h.plain(h.ctx.flexElements('<Trades><Trade description="A &amp; B &gt; C" note=\'x > y\' symbol="Z&#39;s" /></Trades>', 'Trade'));
  assert.deepEqual(odd, [{ description: 'A & B > C', note: 'x > y', symbol: "Z's" }], 'entities, and ">" inside a quoted value');
  assert.deepEqual(h.plain(h.ctx.flexElements('<OpenPositions />', 'OpenPosition')), [], 'an empty section has no rows');
});

test('parseFlexServiceResponse: reference, still in progress, an error, the report itself, and something else', () => {
  const h = load();
  assert.deepEqual(h.plain(h.ctx.parseFlexServiceResponse(reference())), { kind: 'reference', reference: 'REF42', url: BASE + 'GetStatement' });
  assert.equal(h.ctx.parseFlexServiceResponse(failure('1019', 'Statement generation in progress. Please try again shortly.')).kind, 'wait');
  const expired = h.plain(h.ctx.parseFlexServiceResponse(failure('1012', 'Token has expired.')));
  assert.deepEqual(expired, { kind: 'error', code: '1012', message: 'Token has expired.' });
  assert.match(h.ctx.describeFlexError(expired), /error 1012: the token has expired .*Connect IBKR/);
  assert.equal(h.ctx.parseFlexServiceResponse(XML).kind, 'statement');
  assert.equal(h.ctx.parseFlexServiceResponse('<html>Service unavailable</html>').kind, 'error');
});

test('fetchIbkrFlexStatement: asks, waits while IBKR builds the report, then returns it', () => {
  const { h, mock } = book();
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = [{ code: 200, body: failure('1019', 'Statement generation in progress.') },
    { code: 200, body: failure('1019', 'Statement generation in progress.') }, { code: 200, body: XML }];
  const r = h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN });
  assert.equal(r.ok, true);
  assert.equal(r.xml, XML);
  assert.deepEqual(mock.http.requests, [SEND, GET, GET, GET]);
  assert.equal(h.ctx.__slept, 5000 + 5000, 'waited between attempts, not before the first');
  assert.equal(mock.props.IBKR_FLEX_PENDING, undefined, 'a collected report is not requested any more');
  assert.ok(h.logs.every(l => l.indexOf(TOKEN) === -1), 'the token is never logged');
});

test('fetchIbkrFlexStatement: gives up after a few attempts, says why, and never throws', () => {
  const { h, mock } = book();
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = [{ code: 200, body: failure('1019', 'Statement generation in progress.') }];
  const r = h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN });
  assert.equal(r.ok, false);
  assert.equal(r.pending, true);
  assert.match(r.error, /still preparing the report .*next attempt collects this same report/);
  assert.equal(mock.http.requests.length, 1 + 1 + 8, 'SendRequest, then GetStatement now and after each of 8 waits');
  assert.equal(h.ctx.__slept, 100000, 'up to 100 s (reported: 30 s was not enough for IBKR)');

  const bad = book();
  bad.mock.http.responses[SEND] = { code: 200, body: failure('1015', 'Token is invalid.') };
  const invalid = bad.h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN });
  assert.match(invalid.error, /error 1015: the token is not valid/);
  assert.deepEqual(bad.mock.http.requests, [SEND], 'no GetStatement without a reference');

  const lost = book();   // an error while collecting is final: no more attempts
  lost.mock.http.responses[SEND] = { code: 200, body: reference() };
  lost.mock.http.responses[GET] = [{ code: 200, body: failure('1017', 'Reference code is invalid.') }, { code: 200, body: XML }];
  const collected = lost.h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN });
  assert.equal(collected.ok, false);
  assert.match(collected.error, /error 1017: Reference code is invalid/);
  assert.deepEqual(lost.mock.http.requests, [SEND, GET]);

  const down = book();
  down.mock.http.responses[SEND] = { code: 503, body: 'Service Unavailable' };
  assert.match(down.h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN }).error, /HTTP 503/);

  const broken = book();   // an exception that quotes the URL must not carry the token to the window or the log
  broken.mock.http.responses[SEND] = new Error('Address unavailable: ' + SEND);
  const thrown = broken.h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN });
  assert.match(thrown.error, /Could not reach IBKR/);
  assert.equal(thrown.error.indexOf(TOKEN), -1);

  const none = book();
  assert.match(none.h.ctx.fetchIbkrFlexStatement().error, /not connected/);
  assert.deepEqual(none.mock.http.requests, []);
});

test('fetchIbkrFlexStatement: a report IBKR had not finished is collected by the next attempt, without asking again (reported)', () => {
  // Reported on the first test in Apps Script: SendRequest worked, then "in progress" (1019) for the whole 30 s
  const { h, mock } = book();
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = [{ code: 200, body: failure('1019', 'Statement generation in progress.') }];
  let waits = 0;
  const first = h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN }, { onWait: () => waits++ });
  assert.equal(first.pending, true);
  assert.equal(waits, 1, 'one progress message, before the first wait');
  const kept = JSON.parse(mock.props.IBKR_FLEX_PENDING);
  assert.equal(kept.reference, 'REF42');
  assert.equal(kept.queryId, '1234567');
  assert.equal(JSON.stringify(kept).indexOf(TOKEN), -1, 'the token is not kept with it');

  mock.http.requests.length = 0;
  mock.http.responses[GET] = { code: 200, body: XML };
  const second = h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN });
  assert.equal(second.ok, true);
  assert.deepEqual(mock.http.requests, [GET], 'no new SendRequest');
  assert.equal(mock.props.IBKR_FLEX_PENDING, undefined);
});

test('fetchIbkrFlexStatement: a saved report IBKR no longer has, of another query, or too old → a new request', () => {
  const ref = (o) => JSON.stringify(Object.assign({ queryId: '1234567', reference: 'OLD9', base: BASE + 'GetStatement', at: Date.now() }, o));
  const OLD = BASE + 'GetStatement?t=' + TOKEN + '&q=OLD9&v=3';

  let { h, mock } = book();
  mock.props.IBKR_FLEX_PENDING = ref();
  mock.http.responses[OLD] = { code: 200, body: failure('1017', 'Reference code is invalid.') };
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = { code: 200, body: XML };
  assert.equal(h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN }).ok, true);
  assert.deepEqual(mock.http.requests, [OLD, SEND, GET]);

  ({ h, mock } = book());
  mock.props.IBKR_FLEX_PENDING = ref({ queryId: '7654321' });
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = { code: 200, body: XML };
  h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN });
  assert.deepEqual(mock.http.requests, [SEND, GET], 'another query: its report is not this one');

  ({ h, mock } = book());
  mock.props.IBKR_FLEX_PENDING = ref({ at: Date.now() - 7 * 60 * 60 * 1000 });
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = { code: 200, body: XML };
  h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN });
  assert.deepEqual(mock.http.requests, [SEND, GET], 'older than 6 hours');

  ({ h, mock } = book());   // a fresh request answered 1017 is an error, not a loop
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = { code: 200, body: failure('1017', 'Reference code is invalid.') };
  assert.match(h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN }).error, /1017/);
  assert.deepEqual(mock.http.requests, [SEND, GET]);
});

test('Connect IBKR: when IBKR is still preparing the report, it says the connection works and shows progress', () => {
  const { h, mock } = book();
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = [{ code: 200, body: failure('1019', 'Statement generation in progress.') }];
  assert.equal(h.ctx.saveIbkrConnection({ queryId: '1234567', token: TOKEN }), false);
  assert.match(mock.ui.alerts[0], /^⏳ IBKR connection saved: the token and the Query ID work\.[\s\S]*Try again in a few minutes/);
  assert.ok(mock.ss.toasts.some(t => /Waiting for IBKR to prepare the report/.test(t)), 'a message while it waits');
  h.ctx.removeIbkrConnection();
  assert.equal(mock.props.IBKR_FLEX_PENDING, undefined, 'disconnect forgets the pending report');
});

test('fetchIbkrFlexStatement: the token only goes to an interactivebrokers.com address', () => {
  const { h, mock } = book();
  mock.http.responses[SEND] = { code: 200, body: reference('https://example.com/collect') };
  mock.http.responses[GET] = { code: 200, body: XML };
  assert.equal(h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: TOKEN }).ok, true);
  assert.deepEqual(mock.http.requests, [SEND, GET], 'the default GetStatement address, not the one named in the answer');
});

test('Connect IBKR: saves to the script properties, tests, and reports what the report holds — never the whole account number', () => {
  const { h, mock } = book();
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = { code: 200, body: XML };
  assert.equal(h.ctx.saveIbkrConnection({ queryId: ' 1234567 ', token: TOKEN }), true);
  assert.equal(mock.props.IBKR_FLEX_TOKEN, TOKEN);
  assert.equal(mock.props.IBKR_FLEX_QUERY_ID, '1234567');
  const said = mock.ui.alerts[mock.ui.alerts.length - 1];
  assert.match(said, /✅ IBKR connected/);
  assert.match(said, /account …6543, 20261004 to 20261102/);
  assert.match(said, /3 cash transaction\(s\)[\s\S]*1 trade\(s\)[\s\S]*1 open position\(s\)[\s\S]*1 cash balance row\(s\)/);
  assert.equal(said.indexOf('U9876543'), -1);
  assert.ok(h.logs.every(l => l.indexOf(TOKEN) === -1));
  assert.ok(!mock.ss.getSheetByName('Configuration'), 'nothing is written to a sheet');

  // the window opened again: the Query ID is there, the token is not
  h.ctx.openIbkrDialog();
  const html = mock.ui.dialogs[0].html;
  assert.match(html, /value="1234567"/);
  assert.equal(html.indexOf(TOKEN), -1);
  assert.match(html, /A token is saved/);
  assert.match(html, /Disconnect IBKR/);

  // a new Query ID with the token field empty keeps the saved token
  mock.http.requests.length = 0;
  mock.http.responses[BASE + 'SendRequest?t=' + TOKEN + '&q=7654321&v=3'] = { code: 200, body: reference() };
  assert.equal(h.ctx.saveIbkrConnection({ queryId: '7654321', token: '' }), true);
  assert.equal(mock.props.IBKR_FLEX_TOKEN, TOKEN);
  assert.equal(mock.props.IBKR_FLEX_QUERY_ID, '7654321');

  h.ctx.removeIbkrConnection();
  assert.equal(mock.props.IBKR_FLEX_TOKEN, undefined);
  assert.equal(mock.props.IBKR_FLEX_QUERY_ID, undefined);
  assert.equal(h.ctx.isIbkrConnected(), false);
});

test('Connect IBKR: a failed test keeps the connection and says why; bad input saves nothing', () => {
  const { h, mock } = book();
  mock.http.responses[SEND] = { code: 200, body: failure('1014', 'Query is invalid.') };
  assert.equal(h.ctx.saveIbkrConnection({ queryId: '1234567', token: TOKEN }), false);
  assert.match(mock.ui.alerts[0], /connection saved, but the test failed[\s\S]*Query ID is not valid/);
  assert.equal(mock.props.IBKR_FLEX_TOKEN, TOKEN);

  const fresh = book();
  assert.equal(fresh.h.ctx.saveIbkrConnection({ queryId: 'U1234567', token: TOKEN }), false);
  assert.equal(fresh.h.ctx.saveIbkrConnection({ queryId: '1234567', token: '' }), false, 'no token saved yet');
  assert.equal(fresh.h.ctx.saveIbkrConnection({ queryId: '1234567', token: 'has spaces in it' }), false);
  assert.deepEqual(fresh.mock.props, {});
  assert.deepEqual(fresh.mock.http.requests, []);
  assert.match(fresh.mock.ui.alerts[1], /Paste the token/);
});

test('the menu offers Connect IBKR', () => {
  const { h, mock } = book();
  h.ctx.onOpen();
  assert.ok(mock.ui.menus[0].items.some(i => i.fn === 'openIbkrDialog'));
});

// ---- v1.1.80, also: BANESCO's new transfer emails (reported: transfers sent from the user's account stopped showing up).
// They come from canalesdigitales@banesco.com.do — not searched before — with the subject "Hola <name> - Transferencia
// enviada" and the currency AFTER the amount ("Monto: 12,345.67DOP"). The fixture keeps the real .eml's structure with
// invented data. The old template (notificaciones@, "Notificación de Transferencia Realizada") is still read.
const { fixture } = require('./harness');
const BANESCO_V2 = { subject: 'Hola  - Transferencia enviada', from: 'Banesco <canalesdigitales@banesco.com.do>' };
const parseBanesco = (h, body, subject, from) => h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject: subject || BANESCO_V2.subject,
  from: from || BANESCO_V2.from, body: body, date: h.date(2026, 11, 2, 11, 25), id: 'b2' }), [], h.ctx.newParseStats()));

test('BANESCO new template: the transfer sent is read with its beneficiary, amount, currency and reference', () => {
  const h = load();
  const r = parseBanesco(h, fixture('banesco_transferencia_enviada_v2'));
  assert.equal(r.items.length, 1);
  const t = r.items[0];
  assert.deepEqual([t.bank, t.type, t.currency, t.amount, t.merchant, t.txRef],
    ['BANESCO', 'Transfer', 'DOP', 12345.67, 'ANA PRUEBA MARTINEZ', 'BANESCO:E000000.A2000002']);
});

test('BANESCO new template: the currency written after the amount decides it ("250.00USD" is dollars, not pesos)', () => {
  const h = load();
  const body = fixture('banesco_transferencia_enviada_v2').replace('12,345.67DOP', '250.00USD');
  const t = parseBanesco(h, body).items[0];
  assert.deepEqual([t.currency, t.amount], ['USD', 250]);
  const old = parseBanesco(h, fixture('banesco_transfer_ref'), 'Notificación de Transferencia Realizada',
    'Notificaciones Banesco <notificaciones@banesco.com.do>').items[0];
  assert.deepEqual([old.type, old.currency, old.amount, old.merchant], ['Transfer', 'DOP', 1000, 'MARIA PRUEBA GOMEZ'], 'the old template, as before');
  const oldUsd = parseBanesco(h, fixture('banesco_transfer_ref').replace('DOP1,000.00', 'USD75.50'), 'Notificación de Transferencia Realizada',
    'Notificaciones Banesco <notificaciones@banesco.com.do>').items[0];
  assert.deepEqual([oldUsd.currency, oldUsd.amount], ['USD', 75.5], 'the currency before the amount, as before');
});

test('BANESCO new template: an empty beneficiary does not take the next line as the name', () => {
  const h = load();
  const body = fixture('banesco_transferencia_enviada_v2').replace('Nombre del beneficiario: ANA PRUEBA MARTINEZ', 'Nombre del beneficiario:');
  const t = parseBanesco(h, body).items[0];
  assert.equal(t.type, 'Transfer');
  assert.equal(t.amount, 12345.67);
  assert.equal(t.merchant, 'ANA PRUEBA MARTINEZ', 'the name from "Concepto: LBTR <name>"');
  const noName = parseBanesco(h, body.replace('Concepto: LBTR ANA PRUEBA MARTINEZ', 'Concepto:')).items[0];
  assert.ok(!/Banco destino|Concepto/i.test(noName.merchant), 'not another field: ' + noName.merchant);
  assert.equal(noName.amount, 12345.67);
});

test('BANESCO: the new subjects decide the type — sent is Transfer, received is Incoming (its body says "transferencia")', () => {
  const h = load();
  assert.equal(h.ctx.detectTypeFromSubject('Hola  - Transferencia enviada'), 'Transfer');
  assert.equal(h.ctx.detectTypeFromSubject('Hola Ana - Transferencia enviada'), 'Transfer');
  assert.equal(h.ctx.detectTypeFromSubject('Hola Ana - Transferencia recibida'), 'Incoming');
  assert.equal(h.ctx.detectTypeFromSubject('Notificación de Transferencia Realizada'), 'Transfer', 'the old subjects, as before');
  assert.equal(h.ctx.detectTypeFromSubject('Notificación de Transferencia Recibida'), 'Incoming');
  // No sample of the new received email yet: built from the old received fixture, as the new template would send it.
  // Without the subject keyword, its body ("Transferencia recibida" is a Transfer keyword) made it a transfer SENT.
  const body = fixture('banesco_transferencia_recibida').replace('Monto: DOP15,000.00', 'Monto: 15,000.00DOP')
    .replace('recibiste una transacción', 'recibiste una Transferencia recibida');
  const t = parseBanesco(h, body, 'Hola  - Transferencia recibida').items[0];
  assert.deepEqual([t.type, t.currency, t.amount, t.merchant], ['Incoming', 'DOP', -15000, 'MARIA ELENA GOMEZ']);
  const usd = parseBanesco(h, body.replace('15,000.00DOP', '80.00USD'), 'Hola  - Transferencia recibida').items[0];
  assert.deepEqual([usd.currency, usd.amount], ['USD', -80], 'the currency after the amount');
});

test('BANESCO: the search includes canalesdigitales@, only for its transfer emails (it also advertises), and keeps the old senders', () => {
  const h = load();
  const q = h.get('BANK_PATTERNS').BANESCO.searchQuery;
  assert.match(q, /\(from:canalesdigitales@banesco\.com\.do subject:transferencia\)/);
  assert.match(q, /from:notificaciones@banesco\.com\.do/);
  assert.match(q, /from:estadodecuenta@banesco\.com\.do/);
});

test('BANESCO: the same transfer notified by the old and the new sender has the same reference (saved once)', () => {
  const h = load();
  const nu = parseBanesco(h, fixture('banesco_transferencia_enviada_v2')).items[0];
  const old = parseBanesco(h, fixture('banesco_transfer_ref').replace('E000000.A0000001', 'E000000.A2000002'),
    'Notificación de Transferencia Realizada', 'Notificaciones Banesco <notificaciones@banesco.com.do>').items[0];
  assert.equal(nu.txRef, old.txRef);
});

// ---- v1.1.80, also: the BANESCO savings statement takes the DEBITS too (reported: in October 2026 Banesco emailed only 3
// of ~15 transfers sent, and the statement reader took only credits — the rest could only be typed by hand). Each debit
// pairs with its notice (an email, or a row typed in Bank Transfers) like the credits since v1.1.66; the 0.15% tax
// (Ley 288-04) is one row per statement, at the cut date. Statement text made up, in the flat layout of the real one.
function statementText(rows, opts) {
  const o = opts || {};
  const fmt = n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let bal = o.opening || 50000, cr = 0, db = 0;
  const lines = rows.map(([day, desc, amount, dir]) => {
    if (dir === 'C') { bal += amount; cr += amount; } else { bal -= amount; db += amount; }
    bal = Math.round(bal * 100) / 100;
    return day + ' ' + desc + ' ' + fmt(amount) + ' ' + fmt(bal);
  });
  return 'Tus Finanzas Estado de Cuenta de Ahorros Octubre 2026 ANA MARIA PEREZ SOTO Cuenta regulatoria: DO00BANS00000000000000000000 ' +
    'Tipo de cuenta: Cuenta De Ahorros Estado: ACTIVA Fecha de apertura: 15/JUN/2026 Moneda: DOP N° de cuenta: 00000000000 ' +
    'Fecha al corte: ' + (o.cut || '31/OCT/2026') + ' Resumen de tu cuenta RD$ RD$ Balance mes anterior: ' + fmt(o.opening || 50000) +
    ' Débitos del mes: ' + fmt(Math.round(db * 100) / 100) + ' Balance al corte: ' + fmt(bal) + ' Créditos del mes: ' + fmt(cr) +
    ' Impuestos del mes: 0.00 Detalle de tus transacciones ANA MARIA PEREZ SOTO Transacciones en RD$ Pesos Dominicanos ' +
    'Fecha Transacción Descripción de Movimientos Débito Crédito Balance ' + lines.join(' ') + ' Página 1 de 1';
}
const OCT = [
  ['01/10/2026', 'Ach Ibanking', 18000, 'C'],
  ['01/10/2026', 'Pago Renta Apartamento 5', 41250, 'D'], ['01/10/2026', 'Imp. Art. 12 Ley 288-04', 69.88, 'D'],
  ['05/10/2026', 'Pago Tdc 4000000000001234', 1834.25, 'D'], ['05/10/2026', 'Imp. Art. 12 Ley 288-04', 3.41, 'D'],
  ['07/10/2026', 'Lbtr Pedro Gomez Ramirez', 725, 'D'], ['07/10/2026', 'Imp. Art. 12 Ley 288-04', 0.98, 'D'],
  ['21/10/2026', 'Lbtr Ana Maria Perez Sot', 18000, 'D'], ['21/10/2026', 'Imp. Art. 12 Ley 288-04', 22.5, 'D'],
  ['31/10/2026', 'Retencion De Intereses', 1.5, 'D']];

test('BANESCO statement: debits are read — transfers, your own (Exclude), the card payment, fees, and the tax in one row', () => {
  const h = load();
  const r = h.plain(h.ctx.parseBanescoSavingsStatement(statementText(OCT)));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.outgoing.map(x => [x.day, x.type, x.merchant, x.amount, x.category, x.own]), [
    ['2026-10-01', 'Transfer', 'Pago Renta Apartamento 5', 41250, '', false],
    ['2026-10-05', 'Card Payment', 'Pago TDC ****1234', 1834.25, 'Exclude', false],
    ['2026-10-07', 'Transfer', 'Pedro Gomez Ramirez', 725, '', false],
    ['2026-10-21', 'Transfer', 'Ana Maria Perez Sot', 18000, 'Exclude', true],
    ['2026-10-31', 'Transfer', 'Retencion De Intereses', 1.5, 'Bank fees & taxes', false],
    ['2026-10-31', 'Transfer', 'Impuesto 0.15% (Ley 288-04)', 96.77, 'Bank fees & taxes', false]]);
  assert.ok(!JSON.stringify(r.outgoing).includes('4000000000001234'), 'the card number is never kept whole');
  assert.deepEqual(r.incoming.map(x => x.amount), [18000], 'the credits, as before');
  // the cut date gives the tax its day; without one, the last row's day
  const noCut = h.plain(h.ctx.parseBanescoSavingsStatement(statementText(OCT).replace('Fecha al corte: 31/OCT/2026 ', '')));
  assert.deepEqual(noCut.problems, []);
  assert.equal(noCut.outgoing.find(x => /Impuesto/.test(x.merchant)).day, '2026-10-31');
  const sepCut = h.plain(h.ctx.parseBanescoSavingsStatement(statementText(OCT.slice(0, 5), { cut: '30/SEP/2026' })));
  assert.equal(sepCut.outgoing.find(x => /Impuesto/.test(x.merchant)).day, '2026-09-30');
  // the real September 2026 statement says "Fecha de Corte:" (the August layout, "Fecha al corte:")
  const deCorte = h.plain(h.ctx.parseBanescoSavingsStatement(statementText(OCT.slice(0, 5), { cut: '30/SEP/2026' })
    .replace('Fecha al corte:', 'Fecha de Corte:')));
  assert.equal(deCorte.outgoing.find(x => /Impuesto/.test(x.merchant)).day, '2026-09-30');
  // the August fixture of v1.1.55 (its own layout): 4 debit rows and the tax
  const aug = h.plain(h.ctx.parseBanescoSavingsStatement(fixture('statements/banesco_savings_flat')));
  assert.deepEqual(aug.outgoing.map(x => [x.merchant, x.amount]), [['Pedro Gomez Ramirez', 1000], ['Ana Maria Perez Sot', 5000],
    ['Pago Renta Apartamento 5', 20000], ['Retencion De Intereses', 15.03], ['Impuesto 0.15% (Ley 288-04)', 2]]);
});

test('BANESCO statement email: the debits are saved as transfers (a Custom Rule decides a category), with their own references', () => {
  const h = load();
  h.ctx.statementPdfText = () => statementText(OCT);
  const message = h.fakeMessage({ subject: 'Estado de Cuenta de Ahorros Banesco', from: 'Banesco <estadodecuenta@banesco.com.do>',
    body: 'Adjunto su estado de cuenta.', date: h.date(2026, 11, 9, 8), id: 'stmt-oct' });
  message.getAttachments = () => [{ getContentType: () => 'application/pdf', getName: () => 'Octubre_2026.pdf', copyBlob: () => ({}) }];
  const rules = { 'Rent & housing': ['RENTA'] };   // the Custom Rules, as getCustomRules() gives them
  const r = h.plain(h.ctx.parseStatementEmail(message, 'BANESCO', h.get('BANK_PATTERNS').BANESCO.statement, rules, h.ctx.newParseStats()));
  assert.equal(r.status, 'ok', r.reason);
  const out = r.items.filter(x => x.type !== 'Incoming');
  assert.deepEqual(out.map(x => [x.type, x.amount, x.category]), [['Transfer', 41250, 'Rent & housing'], ['Card Payment', 1834.25, 'Exclude'],
    ['Transfer', 725, ''], ['Transfer', 18000, 'Exclude'], ['Transfer', 1.5, 'Bank fees & taxes'], ['Transfer', 96.77, 'Bank fees & taxes']]);
  assert.ok(out.every(x => /^BANESCO:STMT:OUT:/.test(x.txRef)), 'a statement debit is known by its reference');
  assert.equal(new Set(r.items.map(x => x.messageId)).size, r.items.length, 'one id per row');
  assert.equal(h.ctx.normalizeDateForCompare(out[0].date), '2026-10-01');
});

// a debit notified by email, typed by hand, or read from the statement
const sentEmail = (h, d, amount, ref) => ({ date: h.date(2026, 10, d), bank: 'BANESCO', merchant: 'PEDRO GOMEZ', amount: amount, currency: 'DOP',
  type: 'Transfer', category: '', messageId: 'mail-' + ref + '_0', txRef: 'BANESCO:' + ref });
const sentTyped = (h, d, amount, i) => ({ date: h.date(2026, 10, d), bank: 'BANESCO', merchant: 'TYPED', amount: amount, currency: 'DOP',
  type: 'Transfer', category: '', messageId: 'manual:1:out:' + i, txRef: '' });
const sentStmt = (h, d, amount, balance, type) => ({ date: h.date(2026, 10, d), bank: 'BANESCO', merchant: 'Pedro Gomez', amount: amount,
  currency: 'DOP', type: type || 'Transfer', category: '', messageId: 'stmt_o' + d + '-' + Math.round(amount * 100) + '-' + balance,
  txRef: 'BANESCO:STMT:OUT:2026-10-' + String(d).padStart(2, '0') + ':' + amount.toFixed(2) + ':' + balance.toFixed(2) });
const saved = (h, items) => [new Array(15).fill('h')].concat(items.map(t => h.ctx.transactionToRow(Object.assign({ description: t.merchant, subject: 's', timestamp: 't' }, t))));

test('BANESCO statement debits pair with their email or a row typed by hand (±5 days); the rest are saved', () => {
  const h = load();
  // the email of Saturday the 31st; the bank posts it on Monday the 2nd (here: the 26th and the 28th) — and one never notified
  let sel = h.ctx.selectNewTransactions([sentStmt(h, 28, 480, 100), sentStmt(h, 7, 725, 50)],
    h.ctx.buildExistingIndex(saved(h, [sentEmail(h, 26, 480, 'E1')])));
  assert.deepEqual(h.plain(sel.fresh.map(t => t.amount)), [725]);
  // the October rows typed in Bank Transfers, the tax total among them (dated the 31st)
  sel = h.ctx.selectNewTransactions([sentStmt(h, 7, 725, 50), sentStmt(h, 31, 96.77, 40)],
    h.ctx.buildExistingIndex(saved(h, [sentTyped(h, 7, 725, 1), sentTyped(h, 31, 96.77, 2)])));
  assert.equal(sel.fresh.length, 0);
  assert.equal(sel.duplicates, 2);
  // read again on the next run: the paired row still pairs, nothing is saved
  sel = h.ctx.selectNewTransactions([sentStmt(h, 7, 725, 50)], h.ctx.buildExistingIndex(saved(h, [sentTyped(h, 7, 725, 1)])));
  assert.equal(sel.fresh.length, 0);
  // the email read after the statement was saved: the email is the copy
  sel = h.ctx.selectNewTransactions([sentEmail(h, 6, 725, 'E2')], h.ctx.buildExistingIndex(saved(h, [sentStmt(h, 7, 725, 50)])));
  assert.equal(sel.fresh.length, 0);
});

test('BANESCO statement debits: not a match — another amount, bank or currency, too far apart, or money received; one notice per debit', () => {
  const h = load();
  const idx = () => h.ctx.buildExistingIndex(saved(h, [sentEmail(h, 10, 725, 'E1')]));
  const no = [sentStmt(h, 10, 725.01, 1), Object.assign(sentStmt(h, 10, 725, 2), { bank: 'BHD', txRef: 'BHD:STMT:OUT:x', messageId: 'b' }),
    Object.assign(sentStmt(h, 10, 725, 3), { currency: 'USD', txRef: 'BANESCO:STMT:OUT:usd', messageId: 'u' }), sentStmt(h, 16, 725, 4),
    sentStmt(h, 4, 725, 5)];
  assert.equal(h.ctx.selectNewTransactions(no, idx()).fresh.length, 5);
  // a credit of the same amount is not the copy of a debit
  const credit = { date: h.date(2026, 10, 11), bank: 'BANESCO', merchant: 'X', amount: -725, currency: 'DOP', type: 'Incoming', category: '',
    messageId: 'in-1', txRef: 'BANESCO:STMT:2026-10-11:725.00:9.00' };
  assert.equal(h.ctx.selectNewTransactions([credit], idx()).fresh.length, 1);
  // two equal debits in the statement, one email: one more is saved
  assert.equal(h.ctx.selectNewTransactions([sentStmt(h, 10, 725, 6), sentStmt(h, 11, 725, 7)], idx()).fresh.length, 1);
  // two emails of the same amount are two transfers
  const empty = h.ctx.buildExistingIndex([new Array(15).fill('h')]);
  assert.equal(h.ctx.selectNewTransactions([sentEmail(h, 10, 725, 'E1'), sentEmail(h, 11, 725, 'E2')], empty).fresh.length, 2);
  // a card payment from the statement pairs with one typed in Bank Transfers (a Transfer typed by hand)
  assert.equal(h.ctx.selectNewTransactions([sentStmt(h, 5, 1834.25, 8, 'Card Payment')],
    h.ctx.buildExistingIndex(saved(h, [sentTyped(h, 5, 1834.25, 3)]))).fresh.length, 0);
  // a transfer saved negative (a reversal) is not the notice of a debit
  const reversal = Object.assign(sentEmail(h, 10, -725, 'R1'), { merchant: 'REVERSO' });
  assert.equal(h.ctx.selectNewTransactions([sentStmt(h, 10, 725, 9)], h.ctx.buildExistingIndex(saved(h, [reversal]))).fresh.length, 1);
});

test('BANESCO statement debits: a debit and its notice both already saved are a pair — a later notice of the same amount is a new transfer', () => {
  const h = load();
  // the statement debit of the 12th and its email of the 10th are both in the sheet (e.g. a run that saved both)
  const both = h.ctx.buildExistingIndex(saved(h, [sentEmail(h, 10, 725, 'E1'), sentStmt(h, 12, 725, 50)]));
  assert.equal(h.ctx.selectNewTransactions([sentEmail(h, 13, 725, 'E2')], both).fresh.length, 1, 'not taken as the copy of the 12th');
});

// The reported case end to end: October typed in Bank Transfers now (no statement yet); the statement arrives later.
const { fakeThread } = require('./sheets_mock');
function closingBook() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BANESCO":true}'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP']]
    .forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.recategorizeAllTransactions('user@example.com');   // builds Bank Transfers
  h.ctx.statementPdfText = () => statementText(OCT);
  const statement = h.fakeMessage({ subject: 'Estado de Cuenta de Ahorros Banesco', from: 'Banesco <estadodecuenta@banesco.com.do>',
    body: 'Adjunto su estado de cuenta.', date: h.date(2026, 11, 9, 8), id: 'stmt-oct' });
  statement.getAttachments = () => [{ getContentType: () => 'application/pdf', getName: () => 'Octubre_2026.pdf', copyBlob: () => ({}) }];
  const typeRow = cells => { const bt = mock.ss.getSheetByName('Bank Transfers'); bt.getRange(bt.getLastRow() + 1, 1, 1, 6).setValues([cells]); };
  const sent = () => h.plain(mock.ss.getSheetByName('Transactions')._rows(15)).filter(r => r[1] === 'BANESCO' && r[11] !== 'Incoming')
    .map(r => [r[11], r[3], r[5]]).sort((a, b) => a[1] - b[1]);
  return { h, mock, statement, typeRow, sent };
}
const TYPED = [['2026-10-01', 'BANESCO', 'PAGO RENTA APARTAMENTO 5', 'Rent & housing', '41,250.00', 'DOP'],
  ['2026-10-07', 'BANESCO', 'LBTR PEDRO GOMEZ RAMIREZ', '', '725.00', 'DOP'],
  ['2026-10-31', 'BANESCO', 'IMP. ART. 12 LEY 288-04 (octubre)', 'Bank fees & taxes', '96.77', 'DOP']];
const AFTER = [['Transfer', 1.5, 'Bank fees & taxes'], ['Transfer', 96.77, 'Bank fees & taxes'], ['Transfer', 725, ''],
  ['Card Payment', 1834.25, 'Exclude'], ['Transfer', 18000, 'Exclude'], ['Transfer', 41250, 'Rent & housing']];

test('closing a month by hand: rows typed in Bank Transfers now, the statement later — each debit once, the typed ones kept', () => {
  const { h, mock, statement, typeRow, sent } = closingBook();
  TYPED.forEach(typeRow);
  h.ctx.recategorizeAllTransactions('user@example.com');
  assert.equal(sent().length, 3, 'the typed rows are saved');
  mock.gmail.threads.push(fakeThread('t-stmt', [statement]));
  h.ctx.runGmailMonitorForDateRange('2026-11-01', '2026-11-30');
  assert.deepEqual(sent(), AFTER, 'the statement adds what was not typed; the tax total and the rest pair with the typed rows');
  h.ctx.runGmailMonitorForDateRange('2026-11-01', '2026-11-30');
  assert.deepEqual(sent(), AFTER, 'read again: nothing twice');
});

test('typed and the statement in the same run: still once each', () => {
  const { h, mock, statement, typeRow, sent } = closingBook();
  TYPED.forEach(typeRow);
  mock.gmail.threads.push(fakeThread('t-stmt', [statement]));
  h.ctx.runGmailMonitorForDateRange('2026-11-01', '2026-11-30');
  h.ctx.recategorizeAllTransactions('user@example.com');
  assert.equal(sent().length, AFTER.length, JSON.stringify(sent()));
  assert.deepEqual(sent().map(r => [r[0], r[1]]), AFTER.map(r => [r[0], r[1]]));
});

// ---- v1.1.80, also: ✂️ Split Transaction (requested: a roommate's transfer paid back several October expenses). The row
// stays, as the reserved category Split, and pairs with its statement row or email; its parts carry the categories.
function splitBook() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BANESCO":true}'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP']]
    .forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const rows = [
    { date: h.date(2026, 10, 31), bank: 'BANESCO', merchant: 'ACH IBANKING', amount: -18500, currency: 'DOP', category: '', autoCategory: h.get('AUTO_NONE'),
      description: 'ACH IBANKING', subject: 'Added by hand in Incoming Transfers', timestamp: 't', isCredit: true, isCashback: false,
      type: 'Incoming', messageId: 'manual:1:in:2', txRef: '' },
    { date: h.date(2026, 10, 20), bank: 'BANESCO', merchant: 'SUPERMERCADO EJEMPLO', amount: 4200, currency: 'DOP', category: 'Groceries',
      description: 'SUPERMERCADO EJEMPLO', subject: 'Alerta de Consumo Banesco RD', timestamp: 't', isCredit: false, isCashback: false,
      type: 'Transaction', messageId: 'mail-c1_0', txRef: '' },
    { date: h.date(2026, 10, 5), bank: 'BANESCO', merchant: 'Pago TDC ****1234', amount: 1834.25, currency: 'DOP', category: 'Exclude',
      description: 'Pago TDC ****1234', subject: 's', timestamp: 't', isCredit: true, isCashback: false, type: 'Card Payment', messageId: 'cp1', txRef: '' }];
  mock.ss.getSheetByName('Transactions').getRange(2, 1, rows.length, 15).setValues(rows.map(t => h.ctx.transactionToRow(t)));
  h.ctx.recategorizeAllTransactions('user@example.com');   // builds Incoming Transfers and Bank Transfers
  const tx = () => h.plain(mock.ss.getSheetByName('Transactions')._rows(15));
  const select = (sheet, row) => { const s = mock.ss.getSheetByName(sheet); mock.ss.setActiveSheet(s); s.activeRow = row; };
  return { h, mock, tx, select };
}
const PARTS = [{ category: 'Rent & housing', amount: 12000 }, { category: 'Utilities', amount: 4250.5 }, { category: 'Groceries', amount: 2249.5 }];

test('Split: the row stays as Split, its parts carry the categories and add up to it; Recategorize keeps them', () => {
  const { h, mock, tx, select } = splitBook();
  select('Incoming Transfers', 2);   // the selection can be in Incoming Transfers (its hidden Id)
  h.ctx.openSplitDialog();
  assert.equal(mock.ui.dialogs.length, 1, JSON.stringify(mock.ui.alerts));
  assert.equal(mock.ui.dialogs[0].title, '✂️ Split transaction');
  assert.match(mock.ui.dialogs[0].html, /18,500\.00/);
  const r = h.plain(h.ctx.saveSplit('manual:1:in:2', PARTS));
  assert.equal(r.ok, true, r.message);
  const parent = tx().find(x => x[12] === 'manual:1:in:2');
  assert.equal(parent[5], 'Split');
  const parts = tx().filter(x => /^split:manual:1:in:2:/.test(x[12]));
  assert.deepEqual(parts.map(x => [x[11], x[1], x[2], x[3], x[5], x[13]]), [
    ['Incoming', 'BANESCO', '↳ ACH IBANKING', -12000, 'Rent & housing', ''], ['Incoming', 'BANESCO', '↳ ACH IBANKING', -4250.5, 'Utilities', ''],
    ['Incoming', 'BANESCO', '↳ ACH IBANKING', -2249.5, 'Groceries', '']]);
  assert.ok(parts.every(x => h.ctx.normalizeDateForCompare(x[0]) === '2026-10-31'), 'the row\'s date');
  h.ctx.recategorizeAllTransactions('user@example.com');
  assert.equal(tx().find(x => x[12] === 'manual:1:in:2')[5], 'Split', 'kept by Recategorize');
  assert.deepEqual(tx().filter(x => /^split:/.test(x[12])).map(x => x[5]), ['Rent & housing', 'Utilities', 'Groceries']);
  const incoming = h.plain(mock.ss.getSheetByName('Incoming Transfers')._rows(8));
  assert.equal(incoming.filter(x => /ACH IBANKING/.test(x[2])).length, 4, 'Incoming Transfers shows the row and its parts');
  assert.deepEqual(h.plain(h.ctx.splitProblems(mock.ss.getSheetByName('Transactions').getDataRange().getValues().slice(1))), []);
});

test('Split: spending and money received count the parts, never the row too', () => {
  const { h, mock } = splitBook();
  h.ctx.saveSplit('manual:1:in:2', PARTS);
  h.ctx.saveSplit('mail-c1_0', [{ category: 'Groceries', amount: 3000 }, { category: 'Shopping & home', amount: 1200 }]);
  const values = mock.ss.getSheetByName('Transactions').getDataRange().getValues();
  const m = h.plain(h.ctx.computeMonthlySummary(values, { today: h.date(2026, 11, 1, 9), rates: { USD: 60, EUR: 64, COP: 0.015 },
    netIncomeDop: 80000, cards: [] }));
  const cat = c => (m.categories.find(x => x.cat === c) || { amount: 0 }).amount;
  assert.equal(cat('Groceries'), 3000 - 2249.5, 'the purchase\'s part, less the roommate\'s part');
  assert.equal(cat('Shopping & home'), 1200);
  assert.equal(cat('Rent & housing'), -12000);
  assert.ok(!m.categories.some(x => x.cat === 'Split'), 'Split is never a category of spending');
  // the Dashboard's sums leave the row out: money received, and by bank
  const moves = h.plain(h.get('DASH_MOVEMENTS'));
  assert.match(moves.find(x => /Money received/.test(x[0]))[1], /"<>Split"/);
  assert.equal(h.ctx.isSpendingCategory('Split'), false);
  assert.equal(h.ctx.isReservedCategory(' split '), true);
});

test('Split: the parts are never a notice — the row still pairs with its statement credit, a part pairs with nothing', () => {
  const { h, mock } = splitBook();
  h.ctx.saveSplit('manual:1:in:2', PARTS);
  const index = h.ctx.buildExistingIndex(mock.ss.getSheetByName('Transactions').getDataRange().getValues());
  const credit = (d, amount, bal) => ({ date: h.date(2026, 11, d), bank: 'BANESCO', merchant: 'ACH transfer (sender not in the statement)',
    amount: -amount, currency: 'DOP', type: 'Incoming', category: '', messageId: 'st_' + amount, txRef: 'BANESCO:STMT:2026-11-0' + d + ':' + amount.toFixed(2) + ':' + bal });
  const sel = h.ctx.selectNewTransactions([credit(2, 18500, '1.00'), credit(2, 12000, '2.00')], index);
  assert.deepEqual(h.plain(sel.fresh.map(t => -t.amount)), [12000], 'the 18,500 is the split row; the 12,000 is a new credit, not a part');
});

test('Split: splitting again replaces the parts; undoing deletes them and gives the row back its category', () => {
  const { h, tx } = splitBook();
  h.ctx.saveSplit('mail-c1_0', [{ category: 'Groceries', amount: 3000 }, { category: 'Shopping & home', amount: 1200 }]);
  const again = h.plain(h.ctx.saveSplit('split:mail-c1_0:2', [{ category: 'Groceries', amount: 2000 }, { category: 'Health & pharmacy', amount: 2200 }]));
  assert.equal(again.ok, true, 'a part selected opens its row');
  assert.deepEqual(tx().filter(x => /^split:mail-c1_0:/.test(x[12])).map(x => [x[5], x[3]]), [['Groceries', 2000], ['Health & pharmacy', 2200]]);
  const undone = h.plain(h.ctx.removeSplit('mail-c1_0'));
  assert.equal(undone.ok, true);
  assert.equal(tx().filter(x => /^split:/.test(x[12])).length, 0);
  assert.equal(tx().find(x => x[12] === 'mail-c1_0')[5], h.ctx.categorizeTransaction('SUPERMERCADO EJEMPLO'), 'the category the tracker gives it');
  assert.equal(tx().length, 3, 'nothing else touched');
});

test('Split: what cannot be split or saved says why', () => {
  const { h, mock, select } = splitBook();
  const v = (parts, total) => h.plain(h.ctx.validateSplitParts(parts, total)).error || 'ok';
  assert.equal(v([{ category: 'Groceries', amount: 100 }], 10000), 'A split needs at least 2 parts.');
  assert.match(v([{ category: 'Groceries', amount: 50 }, { category: '', amount: 50 }], 10000), /category/);
  assert.match(v([{ category: 'Groceries', amount: 50 }, { category: 'split', amount: 50 }], 10000), /cannot be "Split"/);
  assert.match(v([{ category: 'Groceries', amount: 100 }, { category: 'Health & pharmacy', amount: 0 }], 10000), /above 0/);
  assert.match(v([{ category: 'Groceries', amount: 60 }, { category: 'Health & pharmacy', amount: 40.01 }], 10000), /add up to 100\.01/);
  assert.equal(v([{ category: 'Groceries', amount: 60.1 }, { category: 'Health & pharmacy', amount: 39.9 }], 10000), 'ok', 'cents, not floats');
  const bad = h.plain(h.ctx.saveSplit('manual:1:in:2', [{ category: 'Groceries', amount: 1 }, { category: 'Health & pharmacy', amount: 1 }]));
  assert.equal(bad.ok, false);
  assert.equal(mock.ss.getSheetByName('Transactions').getLastRow(), 4, 'nothing written');
  select('Transactions', 4);   // the card payment
  h.ctx.openSplitDialog();
  assert.match(mock.ui.alerts.pop(), /Card Payment is not split/);
  select('Transactions', 1);
  h.ctx.openSplitDialog();
  assert.match(mock.ui.alerts.pop(), /not the header/);
  select('Custom Rules', 2);
  h.ctx.openSplitDialog();
  assert.match(mock.ui.alerts.pop(), /Select the row to split in Transactions/);
  assert.equal(mock.ui.dialogs.length, 0);
});

test('Split: Start here warns when a split no longer holds', () => {
  const { h, mock } = splitBook();
  h.ctx.saveSplit('manual:1:in:2', PARTS);
  const steps = () => Object.fromEntries(h.plain(h.ctx.startHereStatus(h.date(2026, 11, 2, 9))).steps.map(s => [s.id, s]));
  assert.equal(steps().splits, undefined);
  const sheet = mock.ss.getSheetByName('Transactions');
  const ids = sheet.getDataRange().getValues().map(r => r[12]);
  sheet.getRange(ids.indexOf('split:manual:1:in:2:2') + 1, 4).setValue(-4000);   // a part edited by hand
  assert.match(steps().splits.detail, /no longer add up/);
  sheet.getRange(ids.indexOf('mail-c1_0') + 1, 6).setValue('Split');                // "Split" typed by hand
  assert.match(steps().splits.detail, /without parts/);
  sheet.getRange(ids.indexOf('manual:1:in:2') + 1, 6).setValue('Groceries');        // the row's Split replaced by hand
  assert.match(steps().splits.detail, /counted twice/);
  sheet.deleteRow(ids.indexOf('manual:1:in:2') + 1);                                 // the row deleted
  assert.match(steps().splits.detail, /parts left without their row/);
  assert.equal(steps().splits.status, 'warn');
});

test('the menu offers Split Transaction', () => {
  const { h, mock } = splitBook();
  h.ctx.onOpen();
  assert.ok(mock.ui.menus[0].items.some(i => i.fn === 'openSplitDialog'));
});

test('Split: a part is never the original of a reversal (the split row can be)', () => {
  const h = load();
  const COL = h.get('TX_COL');
  const saved = (id, merchant, amount) => { const r = new Array(15).fill(''); r[COL.DATE] = h.date(2026, 10, 20); r[COL.BANK] = 'BHD';
    r[COL.AMOUNT] = amount; r[COL.MERCHANT] = merchant; r[COL.CATEGORY] = 'Groceries'; r[COL.MESSAGE_ID] = id; return r; };
  const reversal = () => [{ bank: 'BHD', currency: 'DOP', type: 'Transaction', date: h.date(2026, 10, 20), merchant: h.get('REVERSAL_UNMATCHED'),
    category: '', amount: -300, reversal: true, timeKey: '' }];
  const one = reversal();
  assert.equal(h.ctx.resolveReversals(one, [new Array(15).fill('h'), saved('split:m1:1', '↳ SUPER', 300)]), 1, 'a part: no match');
  const two = reversal();
  assert.equal(h.ctx.resolveReversals(two, [new Array(15).fill('h'), saved('m2', 'SUPER', 300)]), 0, 'a whole row: matched, as before');
});

test('Split: a transfer between your own accounts can be split; its parts keep their categories (not forced to Exclude)', () => {
  const { h, mock, tx } = splitBook();
  const sheet = mock.ss.getSheetByName('Transactions');
  const ids = sheet.getDataRange().getValues().map(r => r[12]);
  sheet.getRange(ids.indexOf('manual:1:in:2') + 1, 7).setValue('ACH IBANKING' + h.get('OWN_ACCOUNT_SUFFIX'));
  h.ctx.saveSplit('manual:1:in:2', PARTS);
  h.ctx.recategorizeAllTransactions('user@example.com');
  assert.deepEqual(tx().filter(x => /^split:/.test(x[12])).map(x => x[5]), ['Rent & housing', 'Utilities', 'Groceries']);
  assert.ok(tx().filter(x => /^split:/.test(x[12])).every(x => x[6] === '↳ ACH IBANKING'), 'a part does not say "own account"');
});

test('Split: amounts are kept in cents — what is typed with more decimals is saved rounded', () => {
  const { h, tx } = splitBook();
  const r = h.plain(h.ctx.saveSplit('mail-c1_0', [{ category: 'Groceries', amount: 3000.004 }, { category: 'Shopping & home', amount: 1199.996 }]));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(tx().filter(x => /^split:/.test(x[12])).map(x => x[3]), [3000, 1200]);
});

test('Split: the Dashboard leaves the split row out of "by bank" and never lists Split as a category', () => {
  const { h, mock } = splitBook();
  h.ctx.saveSplit('mail-c1_0', [{ category: 'Groceries', amount: 3000 }, { category: 'Shopping & home', amount: 1200 }]);
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  const formulas = [];
  for (const [, v] of dash.cells) if (typeof v === 'string' && v.startsWith('=')) formulas.push(v);
  const byBank = formulas.filter(f => /Transactions!\$B:\$B,"BANESCO"/.test(f));
  assert.ok(byBank.length > 0, 'a by-bank formula');
  assert.ok(byBank.every(f => f.includes('"<>Split"')), byBank[0]);
  const texts = [...dash.cells.values()].filter(v => typeof v === 'string' && !v.startsWith('='));
  assert.ok(!texts.some(v => v.trim().toUpperCase() === 'SPLIT'), 'no "Split" row');
  assert.deepEqual(h.plain(h.ctx.categoriesOnlyInTransactions(h.plain(h.ctx.getCategories()))), []);
});

test('Split window: amounts with thousands separators, in the header and in the page script (a template literal eats "\B")', () => {
  const { h, mock, select } = splitBook();
  select('Transactions', 2);
  h.ctx.openSplitDialog();
  const html = mock.ui.dialogs[0].html;
  assert.match(html, /DOP 18,500\.00/);
  const fn = html.match(/function money\(c\) \{[^\n]*\}/)[0];
  const money = new (require('vm').Script)('(' + fn + ')').runInNewContext();
  assert.equal(money(1850000), '18,500.00');
  assert.equal(money(224950), '2,249.50');
});

// ---- requested: a date per part — a roommate's payment for October can include November's rent
test('Split: each part has its own date (the row\'s by default); it is kept when the split is saved again', () => {
  const { h, tx } = splitBook();
  const r = h.plain(h.ctx.saveSplit('manual:1:in:2', [{ category: 'Rent & housing', amount: 12000, date: '2026-11-01' },
    { category: 'Utilities', amount: 4250.5, date: '' }, { category: 'Groceries', amount: 2249.5 }]));
  assert.equal(r.ok, true, r.message);
  const day = x => h.ctx.normalizeDateForCompare(x[0]);
  const parts = () => tx().filter(x => /^split:/.test(x[12]));
  assert.deepEqual(parts().map(x => [x[5], day(x)]), [['Rent & housing', '2026-11-01'], ['Utilities', '2026-10-31'], ['Groceries', '2026-10-31']]);
  assert.equal(day(tx().find(x => x[12] === 'manual:1:in:2')), '2026-10-31', 'the row keeps its date (it pairs with the statement)');
  const ctx = h.plain(h.ctx.splitContext('manual:1:in:2'));
  assert.deepEqual(ctx.parts.map(p => p.date), ['2026-11-01', '2026-10-31', '2026-10-31'], 'the window opens with each part\'s date');
  h.ctx.saveSplit('manual:1:in:2', ctx.parts.map(p => Object.assign({}, p, p.category === 'Utilities' ? { amount: 4000 } : {},
    p.category === 'Groceries' ? { amount: 2500 } : {})));
  assert.deepEqual(parts().map(x => [x[5], x[3], day(x)]), [['Rent & housing', -12000, '2026-11-01'], ['Utilities', -4000, '2026-10-31'],
    ['Groceries', -2500, '2026-10-31']], 'saved again: dates kept');
  h.ctx.recategorizeAllTransactions('user@example.com');
  assert.equal(day(parts().find(x => x[5] === 'Rent & housing')), '2026-11-01', 'kept by Recategorize');
});

test('Split: a part dated in another month counts in that month', () => {
  const { h, mock } = splitBook();
  h.ctx.saveSplit('mail-c1_0', [{ category: 'Groceries', amount: 3000, date: '2026-10-20' }, { category: 'Shopping & home', amount: 1200, date: '2026-11-03' }]);
  const values = mock.ss.getSheetByName('Transactions').getDataRange().getValues();
  const month = today => h.plain(h.ctx.computeMonthlySummary(values, { today: today, rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 80000, cards: [] }));
  const cat = (m, c) => (m.categories.find(x => x.cat === c) || { amount: 0 }).amount;
  assert.equal(cat(month(h.date(2026, 11, 1, 9)), 'Shopping & home'), 0, 'not in October');
  assert.equal(cat(month(h.date(2026, 12, 1, 9)), 'Shopping & home'), 1200, 'in November');
});

test('Split: a part\'s date must be a real day, at most a year from the row\'s', () => {
  const { h } = splitBook();
  const v = parts => h.plain(h.ctx.validateSplitParts(parts, 10000, '2026-10-31')).error || 'ok';
  const two = d => [{ category: 'Groceries', amount: 50, date: d }, { category: 'Utilities', amount: 50 }];
  assert.equal(v(two('2026-11-01')), 'ok');
  assert.equal(v(two('')), 'ok', 'empty: the row\'s date');
  assert.match(v(two('2026-02-30')), /not a date/);
  assert.match(v(two('31/10/2026')), /not a date/);
  assert.match(v(two('2062-10-31')), /more than a year/);
  assert.match(v(two('2025-10-30')), /more than a year/);
  assert.equal(v(two('2025-10-31')), 'ok', 'exactly a year');
});

// reported: after a split and a Recategorize from the menu, Incoming Transfers was not in date order — only the daily run
// sorted (sortAllDataSheets), so the parts and the rows typed by hand stayed at the end
test('Split and Recategorize leave Transactions and the transfer sheets newest first', () => {
  const { h, mock } = splitBook();
  const days = name => h.plain(mock.ss.getSheetByName(name).getDataRange().getValues().slice(1))
    .filter(r => r[0]).map(r => h.ctx.normalizeDateForCompare(r[0]));
  const newestFirst = list => list.every((d, i) => i === 0 || list[i - 1] >= d);
  h.ctx.saveSplit('manual:1:in:2', [{ category: 'Rent & housing', amount: 12000, date: '2026-11-03' },
    { category: 'Utilities', amount: 4250.5, date: '2026-10-02' }, { category: 'Groceries', amount: 2249.5 }]);
  assert.ok(newestFirst(days('Transactions')), days('Transactions').join(' '));
  assert.ok(newestFirst(days('Incoming Transfers')), days('Incoming Transfers').join(' '));
  // a row typed by hand with an older date, then Recategorize from the menu
  const inc = mock.ss.getSheetByName('Incoming Transfers');
  inc.getRange(inc.getLastRow() + 1, 1, 1, 6).setValues([['2026-09-15', 'BANESCO', 'ACH IBANKING', '', '700', 'DOP']]);
  inc.getRange(inc.getLastRow() + 1, 1, 1, 6).setValues([['2026-10-25', 'BANESCO', 'ACH IBANKING', '', '800', 'DOP']]);
  h.ctx.recategorizeAllTransactions('user@example.com');
  assert.ok(newestFirst(days('Transactions')), days('Transactions').join(' '));
  assert.ok(newestFirst(days('Incoming Transfers')), days('Incoming Transfers').join(' '));
  assert.equal(days('Incoming Transfers').length, 6, 'the row, its 3 parts and the 2 typed');
});

// requested: the Split rows had no chip (no colour) — a chip of their own, in the data sheets only
test('Split has its own chip in the data sheets (distinct, readable) — and is not offered in Custom Rules', () => {
  const { h, mock } = splitBook();
  h.ctx.saveSplit('manual:1:in:2', PARTS);
  h.ctx.styleTrackerSheets();
  const [bg, fg] = h.plain(h.get('SPLIT_COLOR'));
  const chipOf = (sheet, col) => mock.ss.getSheetByName(sheet).cfRules
    .find(r => r.whenTextEqualTo === 'Split' && r.ranges[0].getColumn() === col);
  for (const [sheet, col] of [['Transactions', 6], ['Incoming Transfers', 4], ['Bank Transfers', 4]]) {
    const chip = chipOf(sheet, col);
    assert.ok(chip, sheet + ': a Split chip on the Category column');
    assert.deepEqual([chip.setBackground, chip.setFontColor], [bg, fg]);
  }
  // not in the palette: the Custom Rules dropdown and its chips come from it, and a rule can't split
  const palette = h.plain(h.ctx.categoryPalette(['Kids', 'Toys', 'A', 'B', 'C', 'D']));
  assert.ok(!palette.some(p => p.name === 'Split'));
  const taken = palette.map(p => p.bg).concat(Object.values(h.plain(h.get('TYPE_COLORS'))).map(c => c[0]));
  assert.ok(!taken.includes(bg), 'a background no category or type has');
  const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const [x, y] = [lum(fg), lum(bg)].sort((p, q) => q - p);
  assert.ok((x + 0.05) / (y + 0.05) >= 4.5, 'WCAG AA');
});

// ---------------------------------------------------------------------------------------------------------------------
// IBKR → Investment Ledger
// ---------------------------------------------------------------------------------------------------------------------
const DEPOSIT_ONLY = fs.readFileSync(path.join(__dirname, 'fixtures', 'investments', 'ibkr_flex_deposit_only.xml'), 'utf8');
const LEDGER_HEADER = ['Date', 'Account', 'Type', 'Ticker', 'Quantity', 'Price', 'Amount', 'Fee', 'Currency', 'Source', 'Notes', 'Id'];

function connected(xml, options) {
  const mock = makeServices(Object.assign({ ui: true }, options || {}));
  const h = load({ services: mock.services });
  mock.props.IBKR_FLEX_TOKEN = TOKEN;
  mock.props.IBKR_FLEX_QUERY_ID = '1234567';
  mock.http.responses[SEND] = { code: 200, body: reference() };
  mock.http.responses[GET] = { code: 200, body: xml };
  return { h, mock };
}
const ledgerOf = mock => mock.ss.getSheetByName('Investment Ledger').getDataRange().getValues();
const dayOf = (h, d) => h.ctx.normalizeDateForCompare(d);
// the full fixture with other rows in Cash Transactions and Trades
const withRows = (cash, trades) => XML.replace(/<CashTransactions>[\s\S]*<\/CashTransactions>/, '<CashTransactions>\n' + cash.join('\n') + '\n</CashTransactions>')
  .replace(/<Trades>[\s\S]*<\/Trades>/, '<Trades>\n' + (trades || []).join('\n') + '\n</Trades>');
const cashRow = a => '<CashTransaction currency="' + (a.currency || 'USD') + '" symbol="' + (a.symbol || '') + '" description="' + (a.description || 'X') +
  '" dateTime="' + (a.dateTime || '20261020') + '" amount="' + a.amount + '" type="' + a.type + '"' +
  (a.id === null ? '' : ' transactionID="' + (a.id || '4100000001') + '"') + ' />';
const tradeRow = a => '<Trade currency="' + (a.currency || 'USD') + '" assetCategory="' + (a.assetCategory || 'STK') + '" symbol="' + (a.symbol || 'VTI') +
  '" tradeID="' + (a.id || '5100000001') + '" tradeDate="' + (a.tradeDate || '20261021') + '" quantity="' + a.quantity + '" tradePrice="' + a.price +
  '" proceeds="' + a.proceeds + '" ibCommission="' + (a.commission || '-1') + '" ibCommissionCurrency="' + (a.commissionCurrency || 'USD') +
  '" buySell="' + a.side + '"' + (a.level ? ' levelOfDetail="' + a.level + '"' : '') + ' />';

test('IBKR report: the deposit, the trade, the dividend and its tax become Ledger rows with IBKR ids; cash and positions are read', () => {
  const h = load();
  const r = h.plain(h.ctx.readIbkrReport(XML));
  assert.equal(r.from, '2026-10-04');
  assert.equal(r.to, '2026-11-02');
  const rows = r.events.map(e => [dayOf(h, new Date(e.date)), e.type, e.ticker, e.qty, e.price, e.amount, e.fee, e.currency, e.source, e.id]);
  assert.deepEqual(rows, [
    ['2026-10-04', 'Deposit', '', '', '', 750, '', 'USD', 'ibkr', 'ibkr:4000000001'],
    ['2026-10-28', 'Dividend', 'VTI', '', '', 0.95, '', 'USD', 'ibkr', 'ibkr:4000000002'],
    ['2026-10-28', 'Dividend', 'VTI', '', '', -0.29, '', 'USD', 'ibkr', 'ibkr:4000000003'],
    ['2026-10-05', 'Buy', 'VTI', 1, 202.35, 202.35, 1, 'USD', 'ibkr', 'ibkr:trade:5000000001']
  ]);
  assert.match(r.events[2].notes, /tax withheld/i, 'the tax is a negative dividend: dividends count net, as in HAPI');
  assert.deepEqual(r.cash, { starting: 0, ending: 547.31 });
  assert.deepEqual(r.positions, [{ ticker: 'VTI', category: 'STK', qty: 1, price: 330.12, cost: 203.35 }]);
  assert.deepEqual(r.unread, []);
  assert.deepEqual(r.readIds.sort(), ['ibkr:4000000001', 'ibkr:4000000002', 'ibkr:4000000003', 'ibkr:trade:5000000001']);
  assert.equal(new Date(r.events[0].date).getHours(), 12, 'noon: never the day before in any time zone');
});

test('IBKR report with the structure of the real one: a deposit, empty sections, a date without a time', () => {
  const h = load();
  const r = h.plain(h.ctx.readIbkrReport(DEPOSIT_ONLY));
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].type, 'Deposit');
  assert.equal(r.events[0].amount, 320);
  assert.equal(dayOf(h, new Date(r.events[0].date)), '2026-11-02');
  assert.deepEqual(r.positions, [], 'the section is there and empty: no positions (not "unknown")');
  assert.deepEqual(r.cash, { starting: 0, ending: 320 });
  assert.deepEqual(h.plain(h.ctx.ibkrStartSnapshot(h.ctx.readIbkrReport(DEPOSIT_ONLY))), [], 'an account opened within the 30 days needs no Snapshot');
  assert.equal(h.ctx.readIbkrReport(DEPOSIT_ONLY.replace(/<OpenPositions>\s*<\/OpenPositions>/, '')).positions, null, 'section left out of the query: unknown');
});

test('IBKR report: withdrawals, interest, fees and a fee refund', () => {
  const h = load();
  const r = h.plain(h.ctx.readIbkrReport(withRows([
    cashRow({ type: 'Deposits/Withdrawals', amount: '-100', id: '1' }),
    cashRow({ type: 'Broker Interest Received', amount: '0.42', id: '2' }),
    cashRow({ type: 'Other Fees', amount: '-10', description: 'MARKET DATA FEE', id: '3' }),
    cashRow({ type: 'Commission Adjustments', amount: '0.35', id: '4' }),
    cashRow({ type: 'Payment In Lieu Of Dividends', symbol: 'VTI', amount: '0.50', id: '5' }),
    cashRow({ type: 'Deposits/Withdrawals', amount: '0', id: '6' })
  ])));
  assert.deepEqual(r.events.map(e => [e.type, e.ticker, e.amount, e.notes]), [
    ['Withdrawal', '', 100, 'Withdrawal (IBKR)'],
    ['Dividend', '', 0.42, 'Interest (IBKR)'],
    ['Fee', '', 10, 'MARKET DATA FEE'],
    ['Fee', '', -0.35, 'X'],
    ['Dividend', 'VTI', 0.5, 'Dividend (IBKR), before tax']
  ]);
  assert.ok(r.readIds.indexOf('ibkr:6') !== -1, 'a zero row is read (nothing to save)');
});

test('IBKR report: what it cannot read with certainty goes to Unrecognized with the reason — never a guess', () => {
  const h = load();
  const r = h.plain(h.ctx.readIbkrReport(withRows([
    cashRow({ type: 'Price Adjustments', amount: '-3', id: '11' }),
    cashRow({ type: 'Dividends', symbol: 'SAP', currency: 'EUR', amount: '2', id: '12' }),
    cashRow({ type: 'Dividends', symbol: 'VTI', amount: '1', id: null })
  ], [
    tradeRow({ id: '21', assetCategory: 'OPT', quantity: '1', price: '2.5', proceeds: '-250', side: 'BUY' }),
    tradeRow({ id: '22', quantity: '-1', price: '200', proceeds: '200', side: 'SELL (Ca.)' }),
    tradeRow({ id: '23', quantity: '2', price: '100', proceeds: '-150', side: 'BUY' }),
    tradeRow({ id: '24', quantity: '-2', price: '100', proceeds: '200', side: 'BUY' }),
    tradeRow({ id: '25', quantity: '1', price: '100', proceeds: '-100', side: 'BUY', commissionCurrency: 'EUR' }),
    tradeRow({ id: '26', quantity: '1', price: '100', proceeds: '-100', side: 'BUY', level: 'ORDER' })
  ])));
  assert.deepEqual(r.events, [], 'nothing read');
  const why = Object.fromEntries(r.unread.map(u => [u.id, u.reason]));
  assert.match(why['ibkr:11'], /type "Price Adjustments" is not one the tracker knows/);
  assert.match(why['ibkr:12'], /in EUR/);
  assert.match(why['ibkr:cash:2026-10-20:Dividends:1'], /leaves out transactionID/);
  assert.match(why['ibkr:trade:21'], /not a stock or ETF \(OPT\)/);
  assert.match(why['ibkr:trade:22'], /side "SELL \(Ca\.\)"/);
  assert.match(why['ibkr:trade:23'], /does not match the proceeds/);
  assert.match(why['ibkr:trade:24'], /do not make a buy/);
  assert.match(why['ibkr:trade:25'], /commission in EUR/);
  assert.equal(why['ibkr:trade:26'], undefined, 'an Order row repeats its executions: skipped, not unread');
  assert.equal(r.unread.length, 8);
  assert.ok(r.unread.every(u => u.bank === 'IBKR' && /^IBKR report — /.test(u.subject)));
  const noPrice = tradeRow({ id: '27', quantity: '1', price: '100', side: 'BUY', proceeds: '-100' }).replace(/ tradePrice="100"/, '');
  assert.match(h.ctx.readIbkrReport(withRows([], [noPrice])).unread[0].reason, /leaves out tradePrice/);
});

test('IBKR report: a sale, and a ticker with a space (BRK B) as GOOGLEFINANCE writes it', () => {
  const h = load();
  const r = h.plain(h.ctx.readIbkrReport(withRows([], [
    tradeRow({ id: '31', symbol: 'BRK B', quantity: '-0.5', price: '480', proceeds: '240', commission: '-0.35', side: 'SELL' })])));
  assert.deepEqual(r.events.map(e => [e.type, e.ticker, e.qty, e.price, e.amount, e.fee]), [['Sell', 'BRK.B', 0.5, 480, 240, 0.35]]);
});

test('IBKR report: more than one account in the report is refused, not mixed', () => {
  const h = load();
  const two = XML.replace('</FlexStatements>',
    '<FlexStatement accountId="U5555555" fromDate="20261004" toDate="20261102"></FlexStatement>\n</FlexStatements>');
  assert.match(h.ctx.readIbkrReport(two).error, /2 statements/);
});

test('the investments step saves the report once, adds IBKR to Investment Accounts, and Holdings agree with IBKR', () => {
  const { h, mock } = connected(XML);
  const first = h.plain(h.ctx.runInvestmentsStep(null));
  assert.equal(first.saved, 4);
  assert.deepEqual(first.ibkr, { ok: true, pending: false, error: '', saved: 4, unread: 0 });
  assert.deepEqual(first.warnings, [], 'cash and positions agree with the Cash Report and Open Positions');
  const again = h.plain(h.ctx.runInvestmentsStep(null));
  assert.equal(again.saved, 0, 'the 30 days come again every day: saved once (by IBKR id)');
  assert.equal(again.duplicates, 4);
  assert.equal(again.ibkr.saved, 0);
  const ledger = ledgerOf(mock);
  assert.equal(ledger.length - 1, 4);
  assert.ok(ledger.slice(1).every(r => r[1] === 'IBKR' && r[9] === 'ibkr'));
  const held = h.plain(h.ctx.computeHoldings(ledger, { year: 2026 }));
  assert.deepEqual(held.positions.map(p => [p.account, p.ticker, p.qty, p.cost]), [['IBKR', 'VTI', 1, 202.35]]);
  assert.deepEqual(held.cash, [{ account: 'IBKR', amount: 547.31, estimated: false }]);
  const ibkr = mock.ss.getSheetByName('Investment Accounts').getDataRange().getValues().filter(r => r[0] === 'IBKR');
  assert.equal(ibkr.length, 1);
  assert.deepEqual([ibkr[0][1], ibkr[0][2]], ['Broker', ''], 'no deposit keyword: a bank transfer must not add the deposit again');
  assert.equal(JSON.parse(mock.props.IBKR_LAST_READ).ok, true);
  assert.equal(JSON.parse(mock.props.IBKR_LAST_READ).to, '2026-11-02');
});

test('the Ledger is checked against IBKR: a missing or doubled movement is said, with the figures', () => {
  const h = load();
  const report = h.ctx.readIbkrReport(XML);
  const rows = report.events.map(e => h.ctx.ledgerRow(e));
  assert.deepEqual(h.plain(h.ctx.checkIbkrLedger([LEDGER_HEADER].concat(rows), report)), []);
  const noTax = rows.filter(r => r[11] !== 'ibkr:4000000003');
  const said = h.plain(h.ctx.checkIbkrLedger([LEDGER_HEADER].concat(noTax), report));
  assert.equal(said.length, 1);
  assert.match(said[0], /cash on 2026-11-02 is US\$ 547\.60 in the Investment Ledger but US\$ 547\.31 in IBKR's report/);
  const typedTwice = rows.concat([[new Date(2026, 9, 6, 12), 'IBKR', 'Buy', 'VTI', 1, 202.35, 202.35, 1, 'USD', 'manual', '', '']]);
  const both = h.plain(h.ctx.checkIbkrLedger([LEDGER_HEADER].concat(typedTwice), report)).join(' / ');
  assert.match(both, /VTI is 2 share\(s\) in the Investment Ledger but 1 in IBKR's report/);
  assert.match(both, /cash on 2026-11-02/);
  const later = rows.concat([[new Date(2026, 10, 3, 12), 'IBKR', 'Deposit', '', '', '', 100, '', 'USD', 'manual', '', '']]);
  assert.deepEqual(h.plain(h.ctx.checkIbkrLedger([LEDGER_HEADER].concat(later), report)), [], 'a row after the report day is not in its figures');
  const other = rows.concat([[new Date(2026, 9, 6, 12), 'HAPI', 'Deposit', '', '', '', 100, '', 'USD', 'email', '', '']]);
  assert.deepEqual(h.plain(h.ctx.checkIbkrLedger([LEDGER_HEADER].concat(other), report)), [], 'other accounts are not IBKR');
  const hapiOnly = [[new Date(2026, 9, 6, 12), 'HAPI', 'Deposit', '', '', '', 100, '', 'USD', 'email', '', '']];
  assert.deepEqual(h.plain(h.ctx.checkIbkrLedger([LEDGER_HEADER].concat(hapiOnly), report)), [], 'no IBKR rows yet: nothing to compare');
});

test('a report that does not reach the account\'s beginning: the first read writes a Snapshot from IBKR\'s figures, once', () => {
  // the account had US$ 900 and 3 VTI before the 30 days; in them, a dividend. No history → positions start from the report
  const older = withRows([cashRow({ type: 'Dividends', symbol: 'VTI', amount: '2.85', dateTime: '20261028', id: '4200000001' })])
    .replace(/startingCash="0"/, 'startingCash="900"').replace(/endingCash="547.31" endingSettledCash="547.31"/, 'endingCash="902.85" endingSettledCash="902.85"')
    .replace(/position="1"/, 'position="3"').replace(/costBasisMoney="203.35"/, 'costBasisMoney="610.05"');
  const { h, mock } = connected(older);
  const r = h.plain(h.ctx.runInvestmentsStep(null));
  assert.deepEqual(r.warnings, []);
  const ledger = ledgerOf(mock);
  const snap = ledger.slice(1).filter(x => x[2] === 'Snapshot').map(x => [dayOf(h, x[0]), x[3], x[4], x[5], x[6], x[11]]);
  assert.deepEqual(snap.sort(), [
    ['2026-11-02', 'CASH', '', '', 902.85, 'ibkr:snapshot:2026-11-02:CASH'],
    ['2026-11-02', 'VTI', 3, 330.12, 610.05, 'ibkr:snapshot:2026-11-02:VTI']
  ]);
  const held = h.plain(h.ctx.computeHoldings(ledger, { year: 2026 }));
  assert.deepEqual(held.positions.map(p => [p.ticker, p.qty]), [['VTI', 3]]);
  assert.equal(held.cash[0].amount, 902.85);
  assert.equal(held.totals.dividendsYtd, 2.85, 'the movements of the 30 days stay as history');
  // cash only, no shares: the starting cash alone says the 30 days don't reach the beginning
  const cashOnly = h.plain(h.ctx.ibkrStartSnapshot(h.ctx.readIbkrReport(DEPOSIT_ONLY.replace(/startingCash="0"/, 'startingCash="100"')
    .replace(/endingCash="320" endingSettledCash="320"/, 'endingCash="420" endingSettledCash="420"'))));
  assert.deepEqual(cashOnly.map(e => [e.ticker, e.amount]), [['CASH', 420]]);
  // the next day's report reaches a day later: no new Snapshot (the account is already in the ledger)
  mock.http.responses[GET] = { code: 200, body: older.replace(/toDate="20261102"/, 'toDate="20261103"') };
  h.ctx.runInvestmentsStep(null);
  assert.equal(ledgerOf(mock).slice(1).filter(x => x[2] === 'Snapshot').length, 2);
});

test('the investments step: rows not read go to Unrecognized (no Gmail link) and leave it once read; a failed read is a warning', () => {
  const bad = withRows([cashRow({ type: 'Price Adjustments', amount: '-3', id: '11' })].concat(XML.match(/<CashTransaction [^>]*>/g)));
  const { h, mock } = configuredRun(bad);
  h.ctx.refreshInvestmentsNow();
  const sheet = mock.ss.getSheetByName('Unrecognized');
  assert.ok(sheet, 'Refresh Investments records them too');
  let rows = sheet.getDataRange().getValues().slice(1).filter(r => r[9]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0][1], 'IBKR');
  assert.equal(rows[0][5], '', 'not an email: no "Open" link');
  assert.equal(rows[0][9], 'ibkr:11');
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /🔎 IBKR: 1 row\(s\) of its report not read/);
  h.ctx.recordUnrecognized([], ['ibkr:11'], new Date());   // read cleanly later (a tracker update): it drops off
  rows = sheet.getDataRange().getValues().slice(1).filter(r => r[9]);
  assert.equal(rows.length, 0);

  const expired = connected(XML);
  expired.mock.http.responses[GET] = { code: 200, body: failure('1012', 'Token has expired.') };
  const r = expired.h.plain(expired.h.ctx.runInvestmentsStep(null));
  assert.equal(r.ibkr.ok, false);
  assert.match(r.warnings[0], /error 1012: the token has expired/);
  assert.equal(JSON.parse(expired.mock.props.IBKR_LAST_READ).ok, false);
});

test('not connected: the investments step does not ask IBKR', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const r = h.plain(h.ctx.runInvestmentsStep(null));
  assert.equal(r.ibkr, null);
  assert.deepEqual(mock.http.requests.filter(u => /interactivebrokers/.test(u)), []);
  assert.equal(mock.props.IBKR_LAST_READ, undefined);
});

function configuredRun(xml) {
  const { h, mock } = connected(xml);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 95000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
   ['banksToTrack', JSON.stringify({ BHD: true })], ['setupDate', '2026-09-01']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions');
  h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  return { h, mock };
}

test('daily run: the report is requested as the run starts and collected in the investments step; the summary says it', () => {
  const { h, mock } = configuredRun(XML);
  const search = mock.services.GmailApp.search;
  mock.services.GmailApp.search = function () { mock.http.requests.push('(Gmail read)'); return search.apply(this, arguments); };
  h.ctx.runGmailMonitor();
  const order = mock.http.requests.filter(u => /interactivebrokers|Gmail read/.test(u)).filter((u, i, all) => all.indexOf(u) === i);
  assert.deepEqual(order, [SEND, '(Gmail read)', GET], 'asked before reading the emails, collected after: IBKR builds it meanwhile');
  assert.equal(mock.http.requests.filter(u => u === SEND).length, 1, 'asked once');
  assert.equal(ledgerOf(mock).length - 1, 4);
  const summary = mock.ui.alerts[mock.ui.alerts.length - 1];
  assert.match(summary, /📈 Investments: 4 new ledger row\(s\) \(0 from broker emails, 0 deposit\(s\) from bank transfers, 4 from IBKR\)/);
  assert.ok(h.logs.every(l => l.indexOf(TOKEN) === -1), 'the token is never logged');

  const range = configuredRun(XML);   // Monitor by Date Range: the same
  const rangeSearch = range.mock.services.GmailApp.search;
  range.mock.services.GmailApp.search = function () { range.mock.http.requests.push('(Gmail read)'); return rangeSearch.apply(this, arguments); };
  range.h.ctx.runGmailMonitorForDateRange('2026-10-01', '2026-10-31');
  assert.deepEqual(range.mock.http.requests.filter(u => /interactivebrokers|Gmail read/.test(u)).filter((u, i, all) => all.indexOf(u) === i),
    [SEND, '(Gmail read)', GET]);
});

test('daily run: a report not ready waits 30 s at most, stays pending, and the next run collects it without asking again', () => {
  const { h, mock } = configuredRun(XML);
  mock.http.responses[GET] = { code: 200, body: failure('1019', 'Statement generation in progress.') };
  h.ctx.runGmailMonitor();
  assert.equal(h.ctx.__slept, 30000, 'the daily run does not wait the 100 s of Connect / Refresh');
  const summary = mock.ui.alerts[mock.ui.alerts.length - 1];
  assert.match(summary, /⏳ IBKR: its report was not ready yet/);
  assert.doesNotMatch(summary, /⚠️ Holdings: .*IBKR/, 'not ready is not an error');
  assert.ok(mock.props.IBKR_FLEX_PENDING, 'kept for the next run');
  mock.http.responses[GET] = { code: 200, body: XML };
  mock.http.requests.length = 0;
  h.ctx.runGmailMonitor();
  assert.deepEqual(mock.http.requests.filter(u => /interactivebrokers/.test(u)), [GET], 'collected, not asked again');
  assert.equal(ledgerOf(mock).length - 1, 4);
});

test('daily run: IBKR unreachable never stops the run, and the token is never shown', () => {
  const { h, mock } = configuredRun(XML);
  mock.http.responses[SEND] = new Error('DNS error for t=' + TOKEN);
  h.ctx.runGmailMonitor();
  const summary = mock.ui.alerts[mock.ui.alerts.length - 1];
  assert.match(summary, /Could not reach IBKR/);
  assert.ok(summary.indexOf(TOKEN) === -1 && h.logs.every(l => l.indexOf(TOKEN) === -1), 'the token is never shown nor logged');
  assert.ok(mock.ss.getSheetByName('Holdings'), 'the rest of the investments step ran');
});

test('Start here: IBKR not read yet, read, report on its way, failed, stale — and no "paste positions" for an IBKR account', () => {
  const { h, mock } = connected(DEPOSIT_ONLY);
  const now = new Date(2026, 10, 3, 9);
  const items = () => h.plain(h.ctx.startHereStatus(now)).steps.filter(s => s.group === 'Investments (optional)');
  let ibkr = items().find(s => s.id === 'ibkr');
  assert.equal(ibkr.status, 'todo');
  assert.equal(ibkr.action.fn, 'refreshInvestmentsNow');
  h.ctx.runInvestmentsStep(null);
  const lastRead = o => { mock.props.IBKR_LAST_READ = JSON.stringify(Object.assign({ at: new Date(2026, 10, 3, 6).toISOString(), ok: true,
    pending: false, error: '', rows: 1, to: '2026-11-02', unread: 0 }, o)); return items(); };
  const steps = lastRead({});
  ibkr = steps.find(s => s.id === 'ibkr');
  assert.equal(ibkr.status, 'done');
  assert.match(ibkr.title, /read on 2026-11-03/);
  assert.match(ibkr.detail, /up to 2026-11-02 is in the Investment Ledger \(1 new row/);
  assert.equal(steps.filter(s => /snapshot/.test(s.id)).length, 0, 'a cash-only IBKR account needs no pasted positions');
  assert.equal(lastRead({ ok: false, pending: true, error: 'still preparing' }).find(s => s.id === 'ibkr').status, 'done');
  const failed = lastRead({ ok: false, error: 'IBKR error 1012: the token has expired' }).find(s => s.id === 'ibkr');
  assert.equal(failed.status, 'error');
  assert.match(failed.detail, /token has expired/);
  assert.equal(failed.action.fn, 'openIbkrDialog');
  assert.ok(h.plain(h.get('START_HERE_ACTIONS')).includes('openIbkrDialog'), 'the sidebar may call it');
  assert.match(h.ctx.startHereHtml(), /a\.fn === 'openIbkrDialog'\) run\.openIbkrDialog\(\)/);
  assert.equal(lastRead({ at: new Date(2026, 9, 28, 6).toISOString() }).find(s => s.id === 'ibkr').status, 'warn');
  // v1.1.80: a report of one day (the 6 AM run of Nov 4) — said until the query covers 30 days
  const short = lastRead({ period: "IBKR's report covers only 1 day (2026-11-02): …" }).find(s => s.id === 'ibkr');
  assert.equal(short.status, 'warn');
  assert.match(short.title, /covers too few days/);
  assert.match(short.detail, /covers only 1 day/);
  // once IBKR has a trade (a position account) and no Snapshot: still nothing to paste
  lastRead({});
  mock.ss.getSheetByName('Investment Ledger').appendRow([new Date(2026, 10, 3, 12), 'IBKR', 'Buy', 'VTI', 1, 300, 300, 1, 'USD', 'ibkr', '', 'ibkr:trade:9']);
  assert.equal(items().filter(s => /snapshot/.test(s.id)).length, 0);
});

test('Connect IBKR: the test says where the report goes, and writes nothing itself', () => {
  const { h, mock } = connected(XML);
  assert.equal(h.ctx.saveIbkrConnection({ queryId: '1234567', token: TOKEN }), true);
  assert.match(mock.ui.alerts[0], /next update \(6 AM\), or now with 📊 Tracker › 📈 Refresh Investments/);
  assert.equal(mock.ss.getSheetByName('Investment Ledger'), null);
});

// ---------- daily summary: a day with rent (or another fixed cost) and a little day-to-day spending
// Reported (Nov 2026, amounts invented): the subject read "RD$38,000 spent (−50% vs. typical day)" — the total included
// the rent, but the percentage compares only day-to-day spending (fixed costs are left out since v1.1.26/v1.1.64).
// When the day has fixed costs, the subject and the line now say which amount is compared; without them, as before.
{
  const D = 'Restaurants & cafés';
  const rowsFor = list => [new Array(14).fill('h')].concat(list.map(o => {
    const r = new Array(14).fill('');
    r[0] = o.date; r[1] = 'LAFISE'; r[2] = o.merchant || 'X'; r[3] = o.amount; r[4] = 'DOP';
    r[5] = o.category || D; r[11] = 'Transaction';
    return r;
  }));
  const email = (h, list) => {
    const s = h.ctx.computeDailySummary(rowsFor(list),
      { today: h.date(2026, 10, 5, 8), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 60000, cards: [] });
    const mail = h.plain(h.ctx.buildDailySummaryEmail(s, { sheetUrl: 'https://x', sheetName: 'Tracker' }));
    mail.decoded = mail.html.replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)));
    return mail;
  };
  const days = h => new Array(60).fill(0).map((x, i) => ({ date: h.date(2026, 10, 4 - (i + 1)), amount: 1000 }));

  test('daily summary: with rent the same day, the subject and the line name the day-to-day amount they compare', () => {
    const h = load();
    const list = days(h).concat([
      { date: h.date(2026, 10, 4), amount: 37500, merchant: 'LANDLORD EJEMPLO', category: 'Rent & housing' },
      { date: h.date(2026, 10, 4), amount: 500 }]);
    const mail = email(h, list);
    assert.equal(mail.subject, 'Sun 4 Oct 2026: RD$38,000 spent (day-to-day RD$500, −50% vs. typical day)');
    assert.ok(mail.decoded.includes('Day-to-day RD$500 −50% vs. a typical day (RD$1,000) · bills and fixed costs (RD$37,500) not compared'),
      mail.text);
  });

  test('daily summary: with rent and a one-off purchase, the line says the fixed costs are not compared', () => {
    const h = load();
    const list = days(h).concat([
      { date: h.date(2026, 10, 4), amount: 37500, merchant: 'LANDLORD EJEMPLO', category: 'Rent & housing' },
      { date: h.date(2026, 10, 4), amount: 5000, merchant: 'SHELL EJEMPLO', category: 'Fuel' },
      { date: h.date(2026, 10, 4), amount: 500 }]);
    const mail = email(h, list);
    assert.equal(mail.subject, 'Sun 4 Oct 2026: RD$43,000 spent (incl. SHELL EJEMPLO RD$5,000)');
    assert.ok(mail.decoded.includes('the rest of the day (RD$500) −50% vs. a typical day (RD$1,000) · bills and fixed costs (RD$37,500) not compared'),
      mail.text);
  });

  test('daily summary: without fixed costs, the subject and the line stay as before', () => {
    const h = load();
    const mail = email(h, days(h).concat([{ date: h.date(2026, 10, 4), amount: 500 }]));
    assert.equal(mail.subject, 'Sun 4 Oct 2026: RD$500 spent (−50% vs. typical day)');
    assert.ok(mail.decoded.includes('−50% vs. a typical day (RD$1,000)'));
    assert.ok(!/not compared|Day-to-day RD/.test(mail.decoded + mail.text));
  });
}

// ---------- daily summary: money received toward a category (a roommate's share of the rent, a split part) the day before
// Reported (Nov 4, amounts invented): two parts of a roommate's transfer, dated by hand on the 3rd (Rent & housing,
// −RD$9,000 each), made the email of the 4th say "−RD$16,000 spent" and "No spending logged" — the day's purchases
// (RD$2,000 above a typical day) were netted against the rent received and the comparison was lost. Money received
// reduces its category in the month (v1.1.51, v1.1.80 Split), but it is not a purchase of the day: "spent yesterday",
// the typical day and the last 7 days count what went out; what came in is said apart.
{
  const rowsFor = list => [new Array(14).fill('h')].concat(list.map(o => {
    const r = new Array(14).fill('');
    r[0] = o.date; r[1] = o.bank || 'LAFISE'; r[2] = o.merchant || 'X'; r[3] = o.amount; r[4] = 'DOP';
    r[5] = o.category || 'Restaurants & cafés'; r[11] = o.type || 'Transaction';
    return r;
  }));
  const opts = h => ({ today: h.date(2026, 10, 5, 8), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 100000, cards: [] });
  const run = (h, list) => {
    const s = h.ctx.computeDailySummary(rowsFor(list), opts(h));
    const mail = h.plain(h.ctx.buildDailySummaryEmail(s, { sheetUrl: 'https://x', sheetName: 'Tracker' }));
    mail.decoded = mail.html.replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)));
    return { s: h.plain(s), mail: mail };
  };
  const days = h => new Array(60).fill(0).map((x, i) => ({ date: h.date(2026, 10, 4 - (i + 1)), amount: 1000 }));
  const share = (h, n, amount, category) => ({ date: h.date(2026, 10, 4), amount: -amount, category: category || 'Rent & housing',
    type: 'Incoming', bank: 'BANESCO', merchant: '↳ ROOMMATE EJEMPLO' });

  test('daily summary: rent received yesterday is not netted against the day\'s purchases, and is said apart', () => {
    const h = load();
    const { s, mail } = run(h, days(h).concat([
      { date: h.date(2026, 10, 4), amount: 1500 }, { date: h.date(2026, 10, 4), amount: 500 },
      share(h, 1, 9000), share(h, 2, 9000)]));
    assert.equal(s.spent, 2000);
    assert.equal(s.spentDayToDay, 2000);
    assert.equal(s.received, 18000);
    assert.equal(Math.round(s.vsTypical * 100), 100, 'compared with a typical day again');
    assert.equal(mail.subject, 'Sun 4 Oct 2026: RD$2,000 spent (+100% vs. typical day)');
    assert.ok(!/No spending logged/.test(mail.decoded + mail.text));
    assert.ok(mail.text.includes('Received toward your spending yesterday: RD$18,000 (Rent & housing)'), mail.text);
    assert.ok(mail.decoded.includes('RD$18,000 received toward Rent &amp; housing (counted in the month, not as spending of the day)'));
    // the month still nets it: the rent paid less the share received (the point of the split)
    assert.equal(s.mtd, 3000 + 2000 - 18000, 'Oct 1–3 and the 4th, less the shares received: the month nets them');
  });

  test('daily summary: credits on past days do not lower the typical day or the last 7 days', () => {
    const h = load();
    // every other day a share of RD$1,500 for Groceries comes back: netted, half the days would be −RD$500
    const list = days(h).concat(days(h).filter((x, i) => i % 2 === 0).map(x => Object.assign({}, x, { amount: -1500,
      category: 'Groceries', type: 'Incoming', bank: 'BANESCO' })), [{ date: h.date(2026, 10, 4), amount: 1000 }]);
    const { s } = run(h, list);
    assert.equal(s.typicalDay, 1000);
    assert.equal(Math.round(s.vsTypical * 100), 0);
    assert.ok(s.last7.every(d => d.amount === 1000), JSON.stringify(s.last7.map(d => d.amount)));
    assert.equal(s.received, 0, 'nothing received yesterday');
  });

  test('daily summary: a day with only money received says no spending, and names what came in', () => {
    const h = load();
    const { s, mail } = run(h, days(h).concat([share(h, 1, 5000, 'Groceries')]));
    assert.equal(s.spent, 0);
    assert.equal(mail.subject, 'Sun 4 Oct 2026: RD$0 spent');
    assert.ok(mail.text.includes('Received toward your spending yesterday: RD$5,000 (Groceries)'), mail.text);
  });
}

// ---------- the 6 AM run of Nov 4 (its log, shared by the user)
// 1) It ended at 5 min 7 s and its summary said "⏭ Left for the next run: open Dashboard — run it again (same range)".
//    That step only makes the Dashboard the active sheet (instant; nothing to see in a run by trigger): every sheet
//    was up to date. It is never left for later now — only steps that do work are.
test('the 5-minute brake never leaves "open Dashboard" for later (it only selects a sheet): no false "run it again"', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 95000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
   ['banksToTrack', JSON.stringify({ BHD: true })], ['setupDate', '2026-09-01']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const dashboard = mock.ss.insertSheet('Dashboard');
  // time jumps 100 s at every check: the clock passes 5 minutes during the steps
  h.get('runClock = (() => { let t = 0; return () => (t += 100000); })()');
  h.ctx.runGmailMonitorForDateRange('2026-09-01', '2026-09-30');
  const summary = mock.ui.alerts[mock.ui.alerts.length - 1];
  assert.match(summary, /⏭ Left for the next run: /, 'heavy steps are still held back');
  assert.doesNotMatch(summary, /open Dashboard/);
  assert.equal(mock.ss.getActiveSheet(), dashboard, 'the Dashboard is opened anyway');
});

// 2) "IBKR: report 2026-11-03 to 2026-11-03": the report the script got covered ONE day, while the reports run by
//    hand from the portal covered 30. Everything is built on the 30 days coming back every day (a day missed — the
//    report not ready, a run cut off — is read the next day). With a report of a few days, a missed day is lost, so
//    it is said in the run's summary and in 📘 Start here: set the Flex Query's Period to "Last 30 Calendar Days".
test('IBKR: a report of a few days is said (a missed day would be lost); 30 days say nothing', () => {
  const h = load();
  const oneDay = XML.replace(/fromDate="\d+" toDate="\d+"/, 'fromDate="20261102" toDate="20261102"');
  assert.match(h.ctx.ibkrPeriodWarning(h.ctx.readIbkrReport(oneDay)),
    /IBKR's report covers only 1 day \(2026-11-02\).*Period.*Last 30 Calendar Days/);
  assert.equal(h.ctx.ibkrPeriodWarning(h.ctx.readIbkrReport(XML)), '');
  const week = XML.replace(/fromDate="\d+" toDate="\d+"/, 'fromDate="20261027" toDate="20261102"');
  assert.equal(h.ctx.ibkrPeriodWarning(h.ctx.readIbkrReport(week)), '', 'a week is enough to cover a missed day or two');
  const run = connected(oneDay);
  const r = h.plain(run.h.ctx.runInvestmentsStep(null));
  assert.equal(r.saved, 4, 'the report is still read');
  assert.ok(r.warnings.some(w => /covers only 1 day/.test(w)), JSON.stringify(r.warnings));
  assert.match(JSON.parse(run.mock.props.IBKR_LAST_READ).period || '', /covers only 1 day/, 'kept for 📘 Start here');
});

// ---------- protected while running (requested). Editing during a run can lose or misplace data: rows typed in Bank
// Transfers / Incoming Transfers after the run imported them are wiped when it rebuilds those sheets, a row inserted or
// deleted in Transactions shifts the rows it writes categories to by number, and a row typed at the end of the
// Investment Ledger can be overwritten by the rows the run adds. Apps Script can't stop the owner from editing (an owner
// can always edit a protected sheet), so those sheets get a WARNING-ONLY protection for the run: Sheets asks first.
// Only those four (reported: protecting every sheet one by one was slow — the Raw_ sheets, the Dashboard and Holdings
// are rebuilt by the run anyway, an edit there is lost with or without a run). Only the tracker's own protections are
// ever removed, and the run removes the ones it made without going through every sheet.
{
  const book = () => {
    const mock = makeServices({ ui: true });
    const h = load({ services: mock.services });
    const cfg = mock.ss.insertSheet('Configuration');
    [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 95000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
     ['banksToTrack', JSON.stringify({ BHD: true })], ['setupDate', '2026-09-01']].forEach(r => cfg.appendRow(r));
    mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
    mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
    ['Bank Transfers', 'Incoming Transfers', 'Investment Ledger', 'Raw_BHD', 'Dashboard', 'Holdings', 'My notes'].forEach(n => mock.ss.insertSheet(n));
    return { h, mock };
  };
  const ours = p => /^Financial Tracker/.test(p.getDescription());
  const protectedNow = mock => mock.ss.sheets.filter(s => s.getProtections('SHEET').length).map(s => s.name).sort();
  const FOUR = ['Bank Transfers', 'Incoming Transfers', 'Investment Ledger', 'Transactions'];

  test('a run protects the four sheets where an edit loses data (warning only), and removes it when it ends', () => {
    const { h, mock } = book();
    let during = null;
    h.ctx.withRunLock(() => { during = protectedNow(mock); }, { protect: true });
    assert.deepEqual(during, FOUR);
    assert.ok(mock.ss.protectionLog.every(x => x.protection.isWarningOnly() && ours(x.protection)), 'warning only, marked as ours');
    assert.deepEqual(protectedNow(mock), [], 'removed at the end');
    assert.ok(h.logs.some(l => /^⏱ protect: \d+ s$/.test(l)) && h.logs.some(l => /^⏱ unprotect: \d+ s$/.test(l)), 'timed in the log');
  });

  test('the run removes its protections without looking through every sheet', () => {
    const { h, mock } = book();
    let calls = 0;
    mock.ss.sheets.forEach(s => { const g = s.getProtections.bind(s); s.getProtections = t => { calls++; return g(t); }; });
    h.ctx.withRunLock(() => { calls = 0; }, { protect: true });
    assert.equal(calls, 0, 'the protections it made are removed directly');
  });

  test('the protection is removed even when the run fails, and short actions are not protected', () => {
    const { h, mock } = book();
    assert.throws(() => h.ctx.withRunLock(() => { throw new Error('boom'); }, { protect: true }), /boom/);
    assert.deepEqual(protectedNow(mock), []);
    h.ctx.withRunLock(() => {});
    assert.equal(mock.ss.protectionLog.length, 4, 'no protection without { protect: true } (a split, a balance)');
  });

  test('a sheet you protected yourself is left alone — never changed, never removed', () => {
    const { h, mock } = book();
    const mine = mock.ss.getSheetByName('Bank Transfers').protect().setDescription('My own lock');
    h.ctx.withRunLock(() => {}, { protect: true });
    assert.equal(mine.removed, false);
    assert.equal(mine.getDescription(), 'My own lock');
    assert.equal(mine.isWarningOnly(), false);
  });

  test('the daily run, the date-range run, Recategorize and Refresh Investments run protected', () => {
    const { h, mock } = book();
    const count = () => (mock.ss.protectionLog || []).filter(x => x.sheet === 'Transactions').length;
    h.ctx.runGmailMonitor();
    let n = count();
    assert.ok(n > 0, 'runGmailMonitor');
    h.ctx.runGmailMonitorForDateRange('2026-09-01', '2026-09-30');
    assert.ok(count() > n, 'runGmailMonitorForDateRange'); n = count();
    h.ctx.recategorizeAllTransactionsPrompt();
    assert.ok(count() > n, 'recategorizeAllTransactionsPrompt'); n = count();
    h.ctx.refreshInvestmentsNow();
    assert.ok(count() > n, 'refreshInvestmentsNow');
    assert.deepEqual(protectedNow(mock), []);
  });

  test('a run cut off at 6 minutes leaves its protection: opening the sheet and the next run remove it', () => {
    const { h, mock } = book();
    const stamp = when => 'Financial Tracker is updating this sheet · ' + when.toISOString();
    const old = mock.ss.getSheetByName('Transactions').protect().setDescription(stamp(new Date(Date.now() - 20 * 60000))).setWarningOnly(true);
    const fresh = mock.ss.getSheetByName('Bank Transfers').protect().setDescription(stamp(new Date(Date.now() - 60000))).setWarningOnly(true);
    h.ctx.onOpen();
    assert.equal(old.removed, true, 'left by a run that ended long ago (Apps Script stops a run at 6 minutes)');
    assert.equal(fresh.removed, false, 'a run may still be on: kept');
    h.ctx.withRunLock(() => {}, { protect: true });
    assert.equal(fresh.removed, true, 'a run holds the lock: any protection of ours is from a run that is over');
    assert.deepEqual(protectedNow(mock), []);
  });
}

// ---------- column widths only when the content got wider, decided without asking Sheets for each column
// Manual Recategorizes of Nov 4: "column widths" 55 s column by column, the same in one pass per sheet, and still 44 s
// when no sheet needed a fit (no "↔" line in the log) — reading every column's width and whether it is hidden (some
// 300 calls) was the cost. Now one read of each sheet's text decides; widths are read only when fitting.
// Changed on purpose (v1.1.80, same version): a width changed by hand no longer triggers a fit — it is simply kept.
const spyColumns = sheet => {
  const calls = { width: 0, hidden: 0 };
  const w = sheet.getColumnWidth.bind(sheet), hd = sheet.isColumnHiddenByUser.bind(sheet);
  sheet.getColumnWidth = c => { calls.width++; return w(c); };
  sheet.isColumnHiddenByUser = c => { calls.hidden++; return hd(c); };
  return calls;
};
test('column widths: fitted when the content gets wider, skipped without reading any column when nothing changed', () => {
  const mock = makeServices();
  const h = load({ services: mock.services });
  const sheet = mock.ss.insertSheet('Transactions');
  sheet.getRange(1, 1, 2, 6).setValues([['Date', 'Bank', 'Merchant', 'Amount', 'Currency', 'Notes'],
    ['2026-11-03', 'LAFISE', 'A MERCHANT WITH A RATHER LONG NAME, INDEED VERY LONG, LONGER THAN ANY CAP ON THE WIDTH OF A COLUMN', 100, 'DOP', 'x']]);
  sheet.setColumnWidth(2, 300);    // set by hand: never reduced
  sheet.hideColumns(4, 1);         // hidden: left alone
  sheet.setColumnWidth(4, 55);
  const calls = spyColumns(sheet);
  h.ctx.autoFitColumns(sheet);
  assert.equal(sheet.autoResizeCalls, 2, 'one fit per run of visible columns: 1–3 and 5–6');
  const widths = () => [1, 2, 3, 4, 5, 6].map(c => sheet.getColumnWidth(c));
  assert.deepEqual(widths(), [102, 300, 420, 55, 100, 100], 'as before: never narrower than the column already was');
  calls.width = 0; calls.hidden = 0;
  h.ctx.autoFitColumns(sheet);
  assert.equal(sheet.autoResizeCalls, 2, 'nothing wider: no fit');
  assert.deepEqual(calls, { width: 0, hidden: 0 }, 'and no column read (the 44 s)');
  sheet.appendRow(['2026-11-04', 'BHD', 'SHORT', 5, 'DOP', 'y']);   // every text no longer than before
  h.ctx.autoFitColumns(sheet);
  assert.equal(sheet.autoResizeCalls, 2, 'a new row with shorter texts: no fit');
  sheet.setColumnWidth(1, 140);    // widened by hand: kept, no fit
  h.ctx.autoFitColumns(sheet);
  assert.equal(sheet.autoResizeCalls, 2);
  assert.equal(sheet.getColumnWidth(1), 140);
  sheet.appendRow(['2026-11-04', 'POPULAR', 'X', 5, 'DOP', 'a note much longer than any note before it, by far']);
  h.ctx.autoFitColumns(sheet);
  assert.equal(sheet.autoResizeCalls, 4, 'a longer text: fitted again');
  assert.ok(sheet.getColumnWidth(6) > 100);
  assert.equal(sheet.getColumnWidth(1), 140, 'the width set by hand survives the fit');
  sheet.id = 4242;                 // the sheet made again (another id), with default widths
  [1, 2, 3, 5, 6].forEach(c => sheet.setColumnWidth(c, 100));
  h.ctx.autoFitColumns(sheet);
  assert.equal(sheet.autoResizeCalls, 6, 'a new sheet: fitted');
  assert.equal(sheet.getColumnWidth(1), 102);
  assert.deepEqual(h.logs.filter(l => /^↔/.test(l)), ['↔ Column widths fitted: Transactions (first fit)',
    '↔ Column widths fitted: Transactions (longer text)', '↔ Column widths fitted: Transactions (a new sheet)'], 'which sheet was fitted, and why');
});

// The Investment Ledger, Portfolio History and Investment Accounts are styled on every run, and their styling sets each
// column back to a base width before the fit (seen in the first real run: columns narrowing and widening again). With
// nothing wider they get the fitted widths back — written, nothing read, no fit.
test('column widths: a sheet whose styling resets the widths on every run gets the fitted widths back without a fit', () => {
  const mock = makeServices();
  const h = load({ services: mock.services });
  const sheet = mock.ss.insertSheet('Investment Ledger');
  // as styleLedgerSheet does; v1.1.173 (on purpose): through styleIfChanged — only a sheet styled by the run gets its widths back
  const style = () => h.ctx.styleIfChanged(sheet, () => [95, 150, 95].forEach((w, i) => sheet.setColumnWidth(i + 1, w)), { force: true });
  sheet.getRange(1, 1, 2, 3).setValues([['Date', 'Account', 'Type'], ['2026-11-03 12:00:00 a long date text', 'IBKR', 'Buy']]);
  style();
  h.ctx.autoFitDataSheets();
  assert.equal(sheet.autoResizeCalls, 1);
  const fitted = [1, 2, 3].map(c => sheet.getColumnWidth(c));
  assert.ok(fitted[0] > 95, 'the long first column grew');
  style();                                        // the next run styles the sheet again
  const calls = spyColumns(sheet);
  h.ctx.autoFitDataSheets();
  assert.equal(sheet.autoResizeCalls, 1, 'no fit-to-content');
  assert.deepEqual(calls, { width: 0, hidden: 0 }, 'nothing read');
  assert.deepEqual([1, 2, 3].map(c => sheet.getColumnWidth(c)), fitted, 'the fitted widths back');
});

test('column widths: the sheets whose styling sets widths are exactly the ones that get them back', () => {
  const mock = makeServices();
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com']].forEach(r => cfg.appendRow(r));
  ['Transactions', 'Bank Transfers', 'Incoming Transfers', 'Raw_LAFISE', 'Custom Rules', 'Investment Ledger', 'Investment Accounts',
    'Portfolio History'].forEach(n => mock.ss.insertSheet(n).appendRow(['A', 'B', 'C']));
  const set = new Set();
  mock.ss.sheets.forEach(s => { const f = s.setColumnWidth.bind(s); s.setColumnWidth = (c, w) => { set.add(s.name); return f(c, w); }; });
  h.ctx.styleTrackerSheets();
  const fittedSheets = ['Transactions', 'Bank Transfers', 'Incoming Transfers', 'Raw_LAFISE', 'Custom Rules', 'Configuration',
    'Investment Ledger', 'Investment Accounts', 'Portfolio History'];   // the sheets autoFitDataSheets fits
  assert.deepEqual([...set].filter(n => fittedSheets.indexOf(n) !== -1).sort(), h.plain(h.ctx.widthsResetByStyle()).sort());
});

// ---------- the Raw_<BANK> sheets, Investment Accounts, Configuration and Categories are hidden at the end of every recategorize (requested):
// they only keep data or settings and are rarely opened. Hidden, they are still rebuilt by every recategorize; one shown
// by hand (or opened from 📘 Start here) is hidden again by the next one. No other sheet is hidden.
test('recategorize hides the Raw_ sheets and the settings tabs, keeps rebuilding them while hidden, and hides no other sheet', () => {
  const mock = makeServices();
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"LAFISE":true,"BANESCO":true}']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions');
  h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  ['Categories', 'Investment Accounts', 'Bank Transfers', 'Dashboard', 'Portfolio History', 'Investment Ledger'].forEach(n => mock.ss.insertSheet(n));
  const tx = mock.ss.getSheetByName('Transactions');
  const row = (bank, merchant, id) => { const x = new Array(14).fill(''); x[0] = h.date(2026, 10, 3); x[1] = bank; x[2] = merchant;
    x[3] = 400; x[4] = 'DOP'; x[5] = 'Groceries'; x[6] = merchant; x[7] = 'Alerta'; x[9] = 'NO'; x[11] = 'Transaction'; x[12] = id; return x; };
  tx.getRange(2, 1, 2, 14).setValues([row('LAFISE', 'SUPERMERCADO EJEMPLO', 'm1'), row('BANESCO', 'FARMACIA EJEMPLO', 'm2')]);
  h.ctx.recategorizeAllTransactions('user@example.com');
  const raw = mock.ss.sheets.filter(s => s.name.indexOf('Raw_') === 0);
  assert.deepEqual(raw.map(s => s.name).sort(), ['Raw_BANESCO', 'Raw_LAFISE']);
  assert.ok(raw.every(s => s.isSheetHidden()), 'hidden');
  assert.deepEqual(mock.ss.sheets.filter(s => s.isSheetHidden() && s.name.indexOf('Raw_') !== 0).map(s => s.name).sort(),
    ['Categories', 'Configuration', 'Investment Accounts', 'Portfolio History'],
    'the settings tabs and Portfolio History (requested) — no other: Custom Rules (edited often, linked from the emails) and the ' +
    'Investment Ledger (edited by hand at times; Holdings sends you there; its problem rows are marked in it) stay');
  assert.ok(h.get('AUTO_HIDDEN_SHEETS').indexOf(h.get('HISTORY_SHEET')) !== -1, 'the name written in the list is the one of the sheet');
  mock.ss.getSheetByName('Configuration').showSheet();   // shown with 🙈 Show / Hide Settings Tabs
  // shown by hand, then a new purchase: rebuilt with it, and hidden again
  mock.ss.getSheetByName('Raw_LAFISE').showSheet();
  tx.getRange(4, 1, 1, 14).setValues([row('LAFISE', 'PANADERIA EJEMPLO', 'm3')]);
  h.ctx.recategorizeAllTransactions('user@example.com');
  const lafise = mock.ss.getSheetByName('Raw_LAFISE');
  assert.ok(lafise.isSheetHidden(), 'hidden again');
  assert.ok(mock.ss.getSheetByName('Configuration').isSheetHidden(), 'Configuration hidden again');
  assert.equal(h.ctx.getConfig().email, 'user@example.com', 'still read while hidden');
  assert.deepEqual(lafise._rows(3).map(r => r[2]).sort(), ['PANADERIA EJEMPLO', 'SUPERMERCADO EJEMPLO'], 'rebuilt while hidden');
});
