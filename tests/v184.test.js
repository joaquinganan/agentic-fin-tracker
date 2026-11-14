'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');

// v1.1.84: LAFISE "Voucher Digital por Consumo" with a whole amount ("Monto: DOP 875", no decimals). The v1.1.83 extractor
// required ".dd", missed it, and the generic guess saved "cia: <reference> Tipo de Transacción: Compra Mont" as the merchant.
// Same fixture as v1.1.83 (real structure, invented values).

const SUBJECT = 'Voucher Digital por Consumo';
const FROM = 'Notificaciones Banco Lafise <notificaciones@bancolafise.com>';
const MERCHANT = 'CLARO P REC 8090000000 SANTO DOMINGO DOM';
const parse = (h, html, plain) => h.plain(h.ctx.parseEmailMessage({ getSubject: () => SUBJECT, getFrom: () => FROM,
  getPlainBody: () => plain || '', getBody: () => html, getDate: () => h.date(2026, 11, 11, 17), getId: () => 'm-whole' },
{}, h.ctx.newParseStats()));
const row = r => r.items.map(t => [t.merchant, t.amount, t.currency, t.txRef]);

test('reported: a voucher with a whole amount ("DOP 875") is read with its Comercio, not the generic guess', () => {
  const h = load();
  const r = parse(h, fixture('lafise_voucher_consumo_html').replace('DOP 2345.67', 'DOP 875'));
  assert.equal(r.status, 'ok', r.reason || '');
  assert.deepEqual(row(r), [[MERCHANT, 875, 'DOP', 'LAFISE:CARD:990000112233']]);
  assert.doesNotMatch(r.items[0].merchant, /cia:|Tipo de Transacci|Mont/);
});

test('whole amounts with thousands separators, one decimal, dollars, and as Gmail text with bold marks', () => {
  const h = load();
  const html = fixture('lafise_voucher_consumo_html');
  const cases = [['DOP 12,345', 12345, 'DOP'], ['DOP 1,234,567', 1234567, 'DOP'], ['USD 25', 25, 'USD'], ['DOP 875.5', 875.5, 'DOP'],
    ['USD 12.49', 12.49, 'USD']];
  for (const [amount, value, currency] of cases) {
    assert.deepEqual(row(parse(h, html.replace('DOP 2345.67', amount))), [[MERCHANT, value, currency, 'LAFISE:CARD:990000112233']], amount);
  }
  const text = h.ctx.htmlToPlainText(html.replace('DOP 2345.67', 'DOP 875')).replace('DOP 875', '*DOP 875*');
  assert.deepEqual(row(parse(h, '', text)), [[MERCHANT, 875, 'DOP', 'LAFISE:CARD:990000112233']]);
});

test('the amount is never taken from the text after it (a phone number in the footer)', () => {
  const h = load();
  const r = parse(h, fixture('lafise_voucher_consumo_html').replace('DOP 2345.67', 'DOP 875'));
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].amount, 875);
});
