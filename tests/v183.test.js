'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');

// v1.1.83: LAFISE's third card-purchase template, "Voucher Digital por Consumo" (notificaciones@bancolafise.com). Its
// plain-text part is empty (read from the HTML). The fixture keeps the real email's structure; every value is invented.

const SUBJECT = 'Voucher Digital por Consumo';
const FROM = 'Notificaciones Banco Lafise <notificaciones@bancolafise.com>';
const message = (h, plain, html, subject) => ({ getSubject: () => subject || SUBJECT, getFrom: () => FROM, getPlainBody: () => plain,
  getBody: () => html, getDate: () => h.date(2026, 10, 3, 3), getId: () => 'm-voucher' });
const parse = (h, plain, html, subject) => h.plain(h.ctx.parseEmailMessage(message(h, plain, html, subject), {}, h.ctx.newParseStats()));

test('reported: the voucher was saved with a made-up merchant ("cia: <reference> Tipo de Transacción: Compra") — now its Comercio', () => {
  const h = load();
  const r = parse(h, '\n', fixture('lafise_voucher_consumo_html'));
  assert.equal(r.status, 'ok', r.reason || '');
  assert.deepEqual(r.items.map(t => [t.bank, t.type, t.merchant, t.currency, t.amount, t.category, t.txRef]),
    [['LAFISE', 'Transaction', 'CLARO P REC 8090000000 SANTO DOMINGO DOM', 'DOP', 2345.67, 'Phone & internet', 'LAFISE:CARD:990000112233']]);
  assert.doesNotMatch(r.items[0].merchant, /cia:|Tipo de Transacci|Referencia/);
});

test('the same email as Gmail would give it as text (bold as *…*) reads the same', () => {
  const h = load();
  const text = h.ctx.htmlToPlainText(fixture('lafise_voucher_consumo_html'));
  const r = parse(h, text, '');
  assert.deepEqual(r.items.map(t => [t.merchant, t.amount, t.currency]), [['CLARO P REC 8090000000 SANTO DOMINGO DOM', 2345.67, 'DOP']]);
  const bold = text.replace('Comercio:', '*Comercio:*').replace('DOP 2345.67', '*DOP 2345.67*');
  assert.deepEqual(parse(h, bold, '').items.map(t => [t.merchant, t.amount]), [['CLARO P REC 8090000000 SANTO DOMINGO DOM', 2345.67]]);
});

test('thousands separators and dollars; the authorization code and the card digits are never the amount', () => {
  const h = load();
  const html = fixture('lafise_voucher_consumo_html');
  const merchant = 'CLARO P REC 8090000000 SANTO DOMINGO DOM';
  assert.deepEqual(parse(h, '', html.replace('DOP 2345.67', 'DOP 12,345.67')).items.map(t => [t.merchant, t.amount, t.currency]), [[merchant, 12345.67, 'DOP']]);
  assert.deepEqual(parse(h, '', html.replace('DOP 2345.67', 'USD 25.10')).items.map(t => [t.merchant, t.amount, t.currency]), [[merchant, 25.1, 'USD']]);
});

test('a type other than "Compra" (not seen yet) is not guessed: Unrecognized with the reason, nothing saved', () => {
  const h = load();
  const html = fixture('lafise_voucher_consumo_html');
  for (const kind of ['Devolución', 'Reverso']) {
    const r = parse(h, '', html.replace('>Compra<', '>' + kind + '<'));
    assert.equal(r.status, 'failed', kind);
    assert.equal(r.items.length, 0);
    assert.match(r.reason, new RegExp('type "' + kind + '"'));
  }
  assert.equal(parse(h, '', html.replace('>Compra<', '>Consumo<')).status, 'ok');
  // a footer that reads like a security notice ("código de seguridad") does not hide it either: still Unrecognized
  const footer = html.replace('información confidencial', 'tu código de seguridad').replace('>Compra<', '>Devolución<');
  assert.equal(parse(h, '', footer).status, 'failed');
  assert.equal(parse(h, '', html.replace('información confidencial', 'tu código de seguridad')).status, 'ok');
});

test('the subject is a purchase; the other LAFISE purchase templates read as before', () => {
  const h = load();
  // pinned by the subject: a merchant with a transfer word ("PAGOS AL INSTANTE") never turns the purchase into a transfer
  assert.equal(h.ctx.detectTransactionType(SUBJECT, 'Comercio: PAGOS AL INSTANTE ACH'), 'Transaction');
  assert.equal(h.ctx.detectTypeFromSubject(SUBJECT), 'Transaction');
  const old = h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject: 'Servicio de Alerta - Nuevo Consumo', from: FROM,
    body: fixture('lafise_consumo_ubereats'), date: h.date(2026, 9, 2), id: 'old' }), {}, h.ctx.newParseStats())).items;
  assert.deepEqual(old.map(t => [t.merchant, t.amount, t.txRef]), [['UBER EATS-W*UBER EATS- SANTO DOMINGO DOM', 297.25, '']]);
  const detail = h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject: 'Detalle de Transaccion Tarjeta de Crédito',
    from: 'notificacioneslafisedo@lafise.com.do', body: fixture('lafise_consumo_detalle_tc'), date: h.date(2026, 9, 29), id: 'det' }),
  {}, h.ctx.newParseStats())).items;
  assert.deepEqual(detail.map(t => [t.amount, t.currency]), [[1234.56, 'DOP']]);
});
