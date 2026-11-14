'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');

// v1.1.86: LAFISE's app deposit, "<Nombre>, ¡Nuevo depósito! 💰" (digital@notificaciones.lafise.com). Its plain-text
// part is empty (read from the HTML, no <b>/<strong>, so Gmail adds no *…* marks). The fixture keeps the real email's
// structure; every value is invented.

const SUBJECT = 'Ana, ¡Nuevo depósito! 💰';
const FROM = 'Banco LAFISE <digital@notificaciones.lafise.com>';
const message = (h, plain, html, subject) => ({ getSubject: () => subject || SUBJECT, getFrom: () => FROM, getPlainBody: () => plain,
  getBody: () => html, getDate: () => h.date(2026, 10, 14, 13), getId: () => 'm-deposit' });
const parse = (h, plain, html, subject) => h.plain(h.ctx.parseEmailMessage(message(h, plain, html, subject), {}, h.ctx.newParseStats()));

test('asked: the deposit was saved as a purchase ("tu cuenta 😃 Hola …", spending) — now money received from the sender', () => {
  const h = load();
  const r = parse(h, '', fixture('lafise_nuevo_deposito_html'));
  assert.equal(r.status, 'ok', r.reason || '');
  assert.deepEqual(r.items.map(t => [t.bank, t.type, t.merchant, t.currency, t.amount, t.category, t.txRef, t.isCredit]),
    [['LAFISE', 'Incoming', 'Pedro (Almuerzo del viernes)', 'DOP', -2450, '', 'LAFISE:IN:55501234', true]]);
  assert.doesNotMatch(r.items[0].merchant, /tu cuenta|Hola|Acabas/);
});

test('the subject alone says Incoming (Recategorize repairs a row saved as a purchase before this version)', () => {
  const h = load();
  assert.equal(h.ctx.detectTypeFromSubject(SUBJECT), 'Incoming');
  assert.equal(h.ctx.detectTypeFromSubject('Ana, ¡Nuevo deposito!'), 'Incoming');
  const row = ['2026-11-14', 'LAFISE', 'tu cuenta 😃 Hola Ana, Acabas de recibir DOP', 2450, 'DOP', 'Unclassified',
    'tu cuenta 😃 Hola Ana, Acabas de recibir DOP', SUBJECT, '', 'NO', 'NO', 'Transaction', 'm_0', '', ''];
  const fix = h.ctx.computeRecategorization(row, [], []);
  assert.deepEqual([fix.type, fix.amount, fix.category, fix.isCredit], ['Incoming', -2450, '', 'YES']);
});

test('the same email as Gmail text, in dollars, with no motive, and the Pagos al Instante template still first', () => {
  const h = load();
  const html = fixture('lafise_nuevo_deposito_html');
  const text = h.ctx.htmlToPlainText(html);
  assert.deepEqual(parse(h, text, '').items.map(t => [t.merchant, t.amount, t.currency]), [['Pedro (Almuerzo del viernes)', -2450, 'DOP']]);
  assert.deepEqual(parse(h, '', html.replace('DOP 2,450.00', 'USD 75.5')).items.map(t => [t.amount, t.currency]), [[-75.5, 'USD']]);
  const noMotive = html.replace(" y el motivo fue 'Almuerzo del viernes'.", ' y el motivo fue .');
  assert.equal(parse(h, '', noMotive).items[0].merchant, 'Pedro');
  // the account number and the reference are never the amount
  assert.equal(h.ctx.extractLAFISEDepositTransactions(h.ctx.htmlToPlainText(html.replace('DOP 2,450.00', ''))).length, 0);
  // Pagos al Instante keeps its own reader
  const instant = h.ctx.extractLAFISEAnyIncoming(fixture('lafise_incoming_third_party'));
  assert.equal(instant.length, 1);
  assert.notEqual(instant[0].context, 'deposit received');
});

test('the sender is a first name only: never your own account by itself', () => {
  const h = load();
  const r = parse(h, '', fixture('lafise_nuevo_deposito_html').replace('de parte de Pedro', 'de parte de Ana'));
  assert.equal(r.items[0].category, '');
  assert.doesNotMatch(r.items[0].description, /own account/i);
});
