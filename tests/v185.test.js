'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');

// v1.1.85: the BANESCO credit card statement (PDF, "Estado de Cuenta Tarjeta Banesco" from estadodecuenta@). Until now
// its subject was not the savings statement's, so "ESTADO DE CUENTA" filtered it silently. The fixture keeps the real
// statement's layout (as read by pdfToText) with invented data: a page break inside the rows, a description that goes on
// to the next line, two equal rows on one day, a refund.

const STMT = () => fixture('statements/banesco_card');
const FROM = 'Banesco <estadodecuenta@banesco.com.do>';
const SUBJECT = 'Estado de Cuenta Tarjeta Banesco';

test('the statement is read: cut date, purchases, the payment, a refund, the cashback on two lines, the footer left out', () => {
  const h = load();
  const r = h.plain(h.ctx.parseBanescoCardStatement(STMT()));
  assert.deepEqual(r.problems, []);
  assert.equal(r.cut, '2026-10-11');
  assert.deepEqual(r.entries.map(e => [e.day, e.type, e.amount, e.merchant]), [
    ['2026-09-03', 'Transaction', 1250, 'Supermercado Ejemplo Centro'],
    ['2026-09-05', 'Transaction', 480.5, 'Farmacia Ejemplo'],
    ['2026-09-05', 'Transaction', 480.5, 'Farmacia Ejemplo'],
    ['2026-09-10', 'Transaction', 1900, 'Edeeste-Ejemplo'],
    ['2026-09-12', 'Card Payment', 5000, 'Abono A Su Cuenta'],
    ['2026-09-15', 'Transaction', -300, 'Tienda Ejemplo Devolucion'],   // the page footer after it is not part of its name
    ['2026-09-20', 'Transaction', 2000, 'Gasolinera Ejemplo Norte'],
    ['2026-10-11', 'Cashback', 62.5, 'BANESCO cashback (statement)'],
    ['2026-10-11', 'Cashback', 95, 'BANESCO cashback (statement)']]);
  assert.equal(r.rows[7].description, 'Cashback Supermercado Y Licor', 'the description that goes on to the next line');
  const refs = r.entries.map(e => e.ref);
  assert.equal(new Set(refs).size, refs.length, 'two equal rows on one day are two rows');
  assert.ok(refs.includes('20261011:2026-09-05:P:48050:1') && refs.includes('20261011:2026-09-05:P:48050:2'));
});

test('the merchant is kept as written: BANESCO does not glue a region and country to it', () => {
  const h = load();
  const r = h.ctx.parseBanescoCardStatement(STMT().replace('Gasolinera Ejemplo Norte', 'Tienda Freedom'));
  assert.ok(r.entries.some(e => e.merchant === 'Tienda Freedom'), 'not cut to "Tienda Fr" as the QIK/LAFISE cleaning would');
});

test('all or nothing: a row misread, a total, the summary or the balance that differs, dollars, fees → nothing taken, it says why', () => {
  const h = load();
  const bad = [
    [STMT().replace('Edeeste-Ejemplo RD$1,900.00', 'Edeeste-Ejemplo RD$1,090.00'), /rows add up to 5301\.00 in debits .* the total line says 6111\.00/],
    [STMT().replace('Pesos Dominicanos RD$6,111.00 RD$5,457.50', 'Pesos Dominicanos RD$6,111.00 RD$5,475.50'), /the total line says 6111\.00 and 5475\.50/],
    [STMT().replace('Pagos/Créditos: 5,457.50', 'Pagos/Créditos: 5,547.50'), /the summary says 6111\.00 and 5547\.50/],
    [STMT().replace('Balance al corte: 5,653.50', 'Balance al corte: 5,635.50'), /the rows go from 5000\.00 to 5653\.50, the statement says 5635\.50/],
    [STMT().replace('Gasolinera Ejemplo Norte RD$2,000.00', 'Gasolinera Ejemplo Norte US$2,000.00'), /another currency/],
    // v1.1.120: interest and charges are rows of the list (seen in two real statements): a summary amount that no
    // row carries is what stops the statement now
    [STMT().replace('Comisiones: 0.00', 'Comisiones: 150.00'), /charge rows add up to 0\.00, less than the summary's fees/],
    [STMT().replace('Intereses del corte: 0.00', 'Intereses del corte: 85.10'), /interest rows add up to 0\.00, the summary says 85\.10/],
    [STMT().replace(/^Total transacciones[^\n]+\n/m, ''), /Total transacciones/],
    [STMT().replace(/Fecha de Corte: [^\n]+/, ''), /cut date/]];
  bad.forEach(([text, why], i) => {
    const r = h.ctx.parseBanescoCardStatement(text);
    assert.match(r.problems.join('; '), why, 'case ' + i);
    assert.equal(r.entries.length, 0, 'case ' + i);
  });
});

// ---- the statement email
const statementMessage = (h, subject) => ({ getId: () => 'm-card', getFrom: () => FROM, getSubject: () => subject || SUBJECT,
  getDate: () => h.date(2026, 10, 13, 10), getPlainBody: () => 'Queremos compartir contigo el estado de Tus Finanzas', getBody: () => '',
  getAttachments: () => [{ getContentType: () => 'application/pdf', getName: () => 'Octubre_2026_0000.pdf', copyBlob: () => ({}) }],
  getThread: () => null });

test('the email: read as the card statement (not filtered as "ESTADO DE CUENTA"); payment Exclude, cashback a credit, purchases categorized', () => {
  const h = load();
  h.ctx.statementPdfText = () => STMT();
  const r = h.plain(h.ctx.parseEmailMessage(statementMessage(h), {}, h.ctx.newParseStats()));
  assert.equal(r.status, 'ok');
  assert.equal(r.items.length, 9);
  assert.ok(r.items.every(i => i.bank === 'BANESCO' && /^BANESCO:STMT:20261011:/.test(i.txRef)));
  assert.deepEqual(r.items.filter(i => i.type === 'Card Payment').map(i => [i.amount, i.category]), [[5000, 'Exclude']]);
  assert.deepEqual(r.items.filter(i => i.type === 'Cashback').map(i => [i.amount, i.isCredit, i.isCashback]), [[62.5, true, true], [95, true, true]]);
  assert.equal(r.items.find(i => /Supermercado/.test(i.merchant)).category, 'Groceries');
  assert.ok(h.ctx.isStatementEmail(statementMessage(h)), 'read again on every run, like the other statements');
  // the savings statement keeps its own reader
  const banesco = h.get('BANK_PATTERNS').BANESCO;
  assert.equal(h.ctx.bankStatementFor(banesco, 'ESTADO DE CUENTA DE AHORROS'), banesco.statement);
  assert.equal(h.ctx.bankStatementFor(banesco, SUBJECT), banesco.cardStatement);
  assert.equal(h.ctx.bankStatementFor(banesco, 'Notificación de Consumo'), null);
});

// ---- already saved from the alerts and from the savings statement
const saved = (h, m, d, amount, extra) => Object.assign({ date: h.date(2026, m, d), bank: 'BANESCO', merchant: 'SUPERMERCADO EJEMPLO',
  amount: amount, currency: 'DOP', type: 'Transaction', category: '', messageId: 'alert-' + m + '-' + d + '-' + amount + '_0', txRef: '' }, extra || {});
const savedValues = (h, items) => [new Array(15).fill('h')].concat(items.map(t => h.ctx.transactionToRow(Object.assign({ description: t.merchant, subject: 's', timestamp: 't' }, t))));
const stmtItems = h => {
  h.ctx.statementPdfText = () => STMT();
  return h.ctx.parseEmailMessage(statementMessage(h), {}, h.ctx.newParseStats()).items;
};

test('purchases with an alert are not saved twice; the rest is, and a second reading adds nothing', () => {
  const h = load();
  const notified = [saved(h, 9, 3, 1250), saved(h, 9, 6, 480.5, { merchant: 'FARMACIA EJEMPLO' }), saved(h, 9, 10, 1900, { merchant: 'EDEESTE' })];
  const sel = h.ctx.selectNewTransactions(stmtItems(h), h.ctx.buildExistingIndex(savedValues(h, notified)));
  assert.equal(sel.duplicates, 3);
  assert.equal(sel.fresh.length, 6);
  assert.equal(sel.fresh.filter(t => t.amount === 480.5).length, 1, 'one of the two equal purchases had an alert');
  assert.ok(h.logs.some(l => /Only in the statement \(no alert saved\): BANESCO Transaction DOP 2000\.00 2026-09-20/.test(l)));
  const again = h.ctx.selectNewTransactions(stmtItems(h), h.ctx.buildExistingIndex(savedValues(h, notified.concat(sel.fresh))));
  assert.equal(again.fresh.length, 0);
});

test('the card payment already read as a debit of the savings statement ("Pago Tdc", :STMT:OUT:) is not saved again', () => {
  const h = load();
  const fromSavings = saved(h, 9, 12, 5000, { type: 'Card Payment', category: 'Exclude', merchant: 'Pago Tdc ****0000',
    messageId: 'm-savings_out-2026-09-12-5000', txRef: 'BANESCO:STMT:OUT:2026-09-12:5000.00:1' });
  const sel = h.ctx.selectNewTransactions(stmtItems(h), h.ctx.buildExistingIndex(savedValues(h, [fromSavings])));
  assert.equal(sel.fresh.filter(t => t.type === 'Card Payment').length, 0);
  // and the other way round: the card statement saved first, then the savings statement's debit
  const h2 = load();
  const card = stmtItems(h2);
  const sel2 = h2.ctx.selectNewTransactions([fromSavings], h2.ctx.buildExistingIndex(savedValues(h2, card)));
  assert.equal(sel2.fresh.length, 0);
});
