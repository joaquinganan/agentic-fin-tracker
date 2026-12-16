'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');

// v1.1.150 (requested, from a real sample; the fixture's data is invented): BHD's credit card statement, a PDF locked with
// the cédula. Its first page has no labels in the text and each row one amount, so everything must agree to be taken.
const text = fixture('bhd_estado_tarjeta_pdf');
const read = t => { const h = load(); return h.plain(h.ctx.parseBHDCardStatement(t)); };
const PAY = '20/12 20/12 PAGO DEBITO A CUENTA MBP 2,500.00';
const SUBJECT = 'Estado de cuenta de tu cuenta tarjeta de credito BHD', FROM = 'Banco BHD <servicios@bhd.com.do>';

test('purchases, the payment and "Ahorro Mi País" as cashback; December rows of a January statement are last year\'s', () => {
  const r = read(text);
  assert.deepEqual(r.problems, []);
  assert.equal(r.cut, '2027-01-05');
  assert.deepEqual(r.entries.map(e => [e.day, e.type, e.currency, e.amount, e.merchant]), [
    ['2026-12-11', 'Transaction', 'DOP', 120, 'FARMACIA EJEMPLO NORTE SANTO DOMINGO'],
    ['2026-12-20', 'Card Payment', 'DOP', 2500, 'PAGO DEBITO A CUENTA MBP'],
    ['2026-12-28', 'Transaction', 'DOP', 900.5, 'RESTAURANTE EJEMPLO SANTO DOMINGO'],
    ['2027-01-02', 'Transaction', 'DOP', 479.5, 'SUPERMERCADO EJEMPLO SANTIAGO'],
    ['2027-01-05', 'Cashback', 'DOP', 75, 'BHD cashback (statement)']]);
  assert.deepEqual(r.due, { cut: '2027-01-05', due: '2027-01-30', closing: 1425, minimum: null });
});

test('anything that does not add up, or is not known, takes nothing', () => {
  const none = (t, re) => { const r = read(t); assert.match(r.problems.join('; '), re); assert.deepEqual(r.entries, []); };
  none(text.replace('DOMINGO-DO 120.00', 'DOMINGO-DO 102.00'), /rows add up to 1482\.00/);
  none(text.replace(PAY, PAY.replace('PAGO DEBITO A CUENTA MBP', 'CONCEPTO NUEVO')), /unknown kind: "CONCEPTO NUEVO"/);
  none(text.replace(/\*\* TOTAL.*\n/, ''), /without a total/);
  none(text.replace('PESOS ** 1,500.00', 'PESOS ** 1,700.00'), /the statement says 1,700\.00/);
  none(text.replace('\n1,500.00 0.00', '\n1,600.00 0.00'), /the first page says 1600\.00/);
  none(text.replace('\n1,425.00 0.00', '\n1,452.00 0.00'), /balances do not follow/);
  none(text.replace('\n1,500.00 0.00', '\n1,500.00 30.00').replace('\n1,425.00 0.00', '\n1,425.00 30.00'), /USD rows add up to 0\.00/);
  none(text.replace(/05\/01\/2027 30\/01\/2027/g, ''), /cut date was not found/);
  none(text.replace('\n2,575.00 0.00', ''), /the summary/);
});

test('rows in dollars, interest and a month without movements', () => {
  const dollars = read(text.replace('* INFORMACION ESTRELLAS *', '03/01 04/01 0000 TIENDA EJEMPLO SEATTLE-US 30.00\n** TOTAL TRANSACCIONES EN US$ DOLARES ** 30.00 0.00')
    .replace('\n1,500.00 0.00', '\n1,500.00 30.00').replace('\n1,425.00 0.00', '\n1,425.00 30.00'));
  assert.deepEqual(dollars.problems, []);
  assert.deepEqual(dollars.entries.filter(e => e.currency === 'USD').map(e => [e.day, e.amount]), [['2027-01-03', 30]]);
  const interest = read(text.replace('0000 SUPERMERCADO EJEMPLO SANTIAGO-DO', 'INTERESES FINANCIAMIENTO'));
  assert.deepEqual(interest.entries.filter(e => e.category).map(e => [e.amount, e.category]), [[479.5, 'Bank fees & taxes']]);
  const idle = read(text.replace(/^\d{2}\/\d{2} \d{2}\/\d{2} .*\n/gm, '').replace(/\*\* TOTAL.*\n/, '')
    .replace('2,575.00 0.00\n1,500.00 0.00\n1,425.00 0.00', '0.00 0.00\n0.00 0.00\n2,500.00 0.00'));
  assert.deepEqual([idle.problems, idle.entries], [[], []]);
});

test('the whole email: found by its address, read as BHD, and what an alert already saved is not saved again', () => {
  const h = load();
  h.ctx.statementPdfText = () => text;
  const m = h.fakeMessage({ subject: SUBJECT, from: FROM, body: 'Anexo te enviamos el estado de cuenta', date: h.date(2027, 1, 8), id: 'bhd1' });
  m.getAttachments = () => [{ getContentType: () => 'application/octet-stream', getName: () => '0000_20270105.pdf', copyBlob: () => ({}) }];
  const r = h.ctx.parseEmailMessage(m, {}, h.ctx.newParseStats());
  assert.equal(r.status, 'ok', r.reason);
  assert.equal(r.items.length, 5);
  assert.ok(r.items.every(i => i.bank === 'BHD'));
  assert.equal(r.items.find(i => i.type === 'Card Payment').category, 'Exclude');
  assert.match(h.get('BANK_PATTERNS').BHD.searchQuery, /from:servicios@bhd\.com\.do subject:/);
  const head = [new Array(15).fill('h')];
  const alert = { date: h.date(2026, 12, 29), bank: 'BHD', merchant: 'RESTAURANTE EJEMPLO', amount: 900.5, currency: 'DOP', type: 'Transaction', messageId: 'alert', txRef: '' };
  const sel = h.ctx.selectNewTransactions(r.items, h.ctx.buildExistingIndex(head.concat([h.ctx.transactionToRow(alert)])));
  assert.deepEqual(h.plain(sel.fresh.map(t => t.amount)), [120, 2500, 479.5, 75]);
  const again = h.ctx.selectNewTransactions(r.items, h.ctx.buildExistingIndex(head.concat(r.items.map(i => h.ctx.transactionToRow(i)))));
  assert.equal(again.fresh.length, 0);
});
