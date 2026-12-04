'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.92: a new BDI credit card sent two emails with no movement of money — "your card is activated" (it lists the
// optional services and their monthly cost) and the bank's answer to a request to cancel those services. Both went to
// Unrecognized as "Amount not found". The bodies keep the structure of the real ones; names and numbers are invented.
const parseBody = (h, e, body) => h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject: e.subject, from: e.from, body: body,
  date: h.date(2026, 10, 26, 20), id: 'm' }), {}, h.ctx.newParseStats()));

const ACTIVATED = 'Buenas noches, Estimado cliente(a) ANA PEREZ Nos place notificarle que su Tarjeta de Crédito No. ' +
  '4000********1111 se encuentra activada, puede utilizarla cuando guste. En este momento cuenta con dos servicios ' +
  'opcionales de bajo costo y grandes beneficios. A continuación, le detallamos información sobre cada uno de ellos: ' +
  'BDI Te Asiste (RD$120.00): Es un programa de multi asistencia con el que podrá obtener los siguientes servicios.';
const OPTIONAL = 'Buenas tardes Sr. Ana ¡Placer saludarle! Antes de procesar su solicitud de cancelación de los servicios ' +
  'opcionales, nos gustaría confirmar que conoce los beneficios de ambos. BDI Te Asiste: Es un programa de multi ' +
  'asistencia que le ofrecemos a través de su Tarjeta de Crédito Visa del Banco BDI por un costo de RD$ 120.00 mensuales.';

test('BDI: "card activated" and the optional-services email are filtered, not sent to Unrecognized', () => {
  const h = load();
  const from = '"Banco BDI" <notificaciones@bdi.com.do>';
  for (const [subject, body] of [['BANCO BDI', ACTIVATED], ['SERVICIOS OPCIONALES BANCO BDI', OPTIONAL]]) {
    const r = parseBody(h, { subject, from }, body);
    assert.equal(r.status, 'filtered', subject + ' (reported: Unrecognized, "Amount not found")');
    assert.deepEqual(r.items, []);
  }
});

test('the same notices from another bank are filtered too (the words are not BDI-only)', () => {
  const h = load();
  const r = parseBody(h, { subject: 'Notificación', from: 'notificaciones@popularenlinea.com' },
    'Estimado cliente, su tarjeta de crédito terminada en 1111 ha sido activada. Límite disponible RD$ 50,000.00');
  assert.equal(r.status, 'filtered');
});
