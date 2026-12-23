'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.184 (real email, in Unrecognized): BDI notifies a refund with the same table as a purchase and the status DEVOLUCION, a
// few minutes after the charge and with its own time. The fixture keeps the structure; merchants and amounts are invented.
const MAIL = { subject: 'Notificacion de Consumos', from: 'BDI Informa <BDIinforma@bdi.com.do>' };
const REFUND = fixture('bdi_consumo_devolucion');
const ROW = '15/08/26 01:18\nRD$\n25.00\nTIENDA*EJEMPLO.COM\nDEVOLUCION\n';
const PURCHASE = '15/08/26 01:12\nRD$\n25.00\nTIENDA*EJEMPLO.COM\nAPROBADA\n';
const withRows = rows => { assert.ok(REFUND.includes(ROW)); return REFUND.replace(ROW, () => rows); };
const parse = (h, body, id, rules) => h.plain(h.ctx.parseEmailMessage(h.fakeMessage(Object.assign({ body, date: h.date(2026, 8, 15, 10), id: id || 'm' }, MAIL)),
  rules || {}, h.ctx.newParseStats()));
const row = t => [t.type, t.currency, t.amount, t.merchant];

test('a refund is a negative purchase at its own merchant, never a cashback', () => {
  const h = load(), r = parse(h, REFUND);
  assert.equal(r.status, 'ok', 'reported: "Format not known yet"');
  assert.deepEqual(r.items.map(row), [['Transaction', 'DOP', -25, 'TIENDA*EJEMPLO.COM']]);
  assert.deepEqual([r.items[0].isCredit, r.items[0].isCashback], [true, false]);
  const accent = parse(h, REFUND.replace('DEVOLUCION', 'DEVOLUCIÓN'));
  assert.deepEqual(accent.items.map(row), r.items.map(row));
});

test('it gets the category its purchase gets, and recategorizing keeps it', () => {
  const h = load();
  const at = (rows, rules) => parse(h, withRows(rows), 'm', rules).items[0];
  const named = s => s.replace('TIENDA*EJEMPLO.COM', 'FARMACIA EJEMPLO');
  assert.equal(at(named(ROW)).category, 'Health & pharmacy');
  assert.equal(at(named(ROW)).category, at(named(PURCHASE)).category);
  const saved = h.ctx.transactionToRow(at(named(ROW)));
  const again = h.plain(h.ctx.computeRecategorization(saved, {}, []));
  assert.deepEqual([again.type, again.category, again.amount, again.isCashback], ['Transaction', 'Health & pharmacy', -25, 'NO']);
});

test('a purchase in the same email as a refund is still a purchase', () => {
  const h = load();
  const other = '15/08/26 01:20\nRD$\n300.00\nFARMACIA EJEMPLO\nAPROBADA\n';
  const expected = [['Transaction', 'DOP', -25, 'TIENDA*EJEMPLO.COM'], ['Transaction', 'DOP', 300, 'FARMACIA EJEMPLO']];
  assert.deepEqual(parse(h, withRows(ROW + other)).items.map(row), expected);
  assert.deepEqual(parse(h, withRows(other + ROW)).items.map(row), expected.slice().reverse());
});

test('a status not seen yet goes to Unrecognized: never joined to the next row, nor left out in silence', () => {
  const h = load();
  const odd = ROW.replace('DEVOLUCION', 'EN PROCESO');
  for (const rows of [odd, odd + PURCHASE, PURCHASE + odd]) {
    const r = parse(h, withRows(rows));
    assert.equal(r.status, 'failed', rows);
    assert.match(r.reason, /status/i);
  }
  const declined = ROW.replace('DEVOLUCION', 'RECHAZADA');
  assert.deepEqual(parse(h, withRows(declined + PURCHASE)).items.map(row), [['Transaction', 'DOP', 25, 'TIENDA*EJEMPLO.COM']], 'a known one is not');
});

test('saved: the charge and its refund net to zero, once', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const items = () => [['a', withRows(PURCHASE)], ['b', REFUND]].flatMap(([id, body]) =>
    h.ctx.parseEmailMessage(h.fakeMessage(Object.assign({ body, date: h.date(2026, 8, 15, 10), id }, MAIL)), {}, h.ctx.newParseStats()).items);
  assert.equal(h.ctx.saveTransactions(items()).success, 2);
  const again = h.ctx.saveTransactions(items());
  assert.deepEqual([again.success, again.duplicates], [0, 2]);
  const rows = mock.ss.getSheetByName('Transactions').getDataRange().getValues().slice(1);
  assert.equal(rows.reduce((s, r) => s + r[3], 0), 0);
  assert.ok(rows.every(r => r[2] === 'TIENDA*EJEMPLO.COM'), 'no "original purchase not found"');
});

test('a refunded ride is not a ride: the trip receipt leaves it as it is', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const message = (id, from, subject, minute, body, html) => ({ getId: () => id, getFrom: () => from, getSubject: () => subject,
    getDate: () => h.date(2026, 10, 8, 18, minute), getPlainBody: () => body, getBody: () => html || '', getThread: () => null });
  const refund = message('m-ref', MAIL.from, MAIL.subject, 41, withRows('08/10/26 18:41\nRD$\n245.60\nUBER*RIDES\nDEVOLUCION\n'));
  h.ctx.saveTransactions(h.ctx.parseEmailMessage(refund, {}, h.ctx.newParseStats()).items);
  mock.gmail.threads.push(fakeThread('t-bank', [refund]), fakeThread('t-uber', [message('r1', 'Uber Receipts <noreply@uber.com>',
    'Your Tuesday evening trip with Uber', 41, '', fixture('uber_trip_receipt_html').replace(/LAFISE/g, 'BDI'))]));
  const tx = () => h.plain(mock.ss.getSheetByName('Transactions').getDataRange().getValues().slice(1));
  const before = tx();
  assert.equal(before[0][3], -245.6);
  h.ctx.reconcileRideReceipts(h.date(2026, 10, 9, 6, 0));
  assert.deepEqual(tx(), before);
});

test('a row the bank declined is counted as declined', () => {
  const h = load();
  assert.equal(parse(h, withRows(ROW.replace('DEVOLUCION', 'RECHAZADA'))).status, 'filtered');
  assert.equal(parse(h, withRows(ROW.replace('DEVOLUCION', 'REVERSADA'))).status, 'failed', 'no sample yet: looked at, not guessed');
});
