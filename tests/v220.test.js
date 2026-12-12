'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');

// v1.1.120: BANESCO card statements with interest or charges went to Unrecognized ("fees or interest in the summary (not
// seen yet …)"). Two real ones (older layout) showed how they are listed: as ordinary debit rows — "Interes Mes
// Corriente", "Interes Mes Anterior", "Cargo Por Emision Tc Principal", "Cargo De Seguro De Robo Y Fraude" — already in
// "Consumos/Débitos". "Intereses del corte" is the sum of the interest rows; "Comisiones" counted only some of the charges
// (the insurance, not the card's issue charge). Invented data in that layout.
const WITH_FEES = () => fixture('statements/banesco_card_old')
  .replace('Consumos/Débitos: 3,700.00', 'Consumos/Débitos: 5,150.00')
  .replace('Comisiones: 0.00', 'Comisiones: 400.00')
  .replace('Intereses del corte: 0.00', 'Intereses del corte: 50.00')
  .replace('Balance al corte:\nNº de Tarjeta: 4000 **** **** 0000 -500.00', 'Balance al corte:\nNº de Tarjeta: 4000 **** **** 0000 950.00')
  .replace('Supermercado Ejemplo Norte\n', 'Cargo Por Emision Tc Principal\n12/07/2026 13/07/2026 9000000010 1,000.00\n' +
    'Cargo De Seguro De Robo Y Fraude\n15/07/2026 16/07/2026 9000000011 400.00\nSupermercado Ejemplo Norte\n')
  .replace('Total transacciones en RD$ Pesos Dominicanos 3,700.00 3,200.00', 'Interes Mes Corriente\n' +
    '11/08/2026 12/08/2026 9000000012 40.00\nInteres Mes Anterior\n11/08/2026 12/08/2026 9000000013 10.00\n' +
    'Total transacciones en RD$ Pesos Dominicanos 5,150.00 3,200.00');

test('interest and charges are rows of the statement: read, each in Bank fees & taxes', () => {
  const { ctx, plain } = load();
  const r = plain(ctx.parseBanescoCardStatement(WITH_FEES()));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.entries.map(e => [e.day, e.type, e.amount, e.merchant, e.category || '']), [
    ['2026-07-12', 'Transaction', 1000, 'Cargo Por Emision Tc Principal', 'Bank fees & taxes'],
    ['2026-07-15', 'Transaction', 400, 'Cargo De Seguro De Robo Y Fraude', 'Bank fees & taxes'],
    ['2026-07-20', 'Transaction', 2500, 'Supermercado Ejemplo Norte', ''],
    ['2026-08-04', 'Transaction', 1200, 'Electricidad Ejemplo', ''],
    ['2026-08-08', 'Card Payment', 3000, 'Abono A Su Cuenta', ''],
    ['2026-08-11', 'Cashback', 200, 'BANESCO cashback (statement)', ''],
    ['2026-08-11', 'Transaction', 40, 'Interes Mes Corriente', 'Bank fees & taxes'],
    ['2026-08-11', 'Transaction', 10, 'Interes Mes Anterior', 'Bank fees & taxes']]);
});

test('the summary\'s interest and fees must be among the rows, or nothing is taken', () => {
  const { ctx, plain } = load(), read = t => plain(ctx.parseBanescoCardStatement(t));
  let r = read(WITH_FEES().replace('Intereses del corte: 50.00', 'Intereses del corte: 60.00'));
  assert.match(r.problems.join('; '), /interest rows add up to 50\.00, the summary says 60\.00/);
  assert.equal(r.entries.length, 0);
  r = read(WITH_FEES().replace('Comisiones: 400.00', 'Comisiones: 1,500.00'));
  assert.match(r.problems.join('; '), /charge rows add up to 1400\.00, less than the summary's fees \(1500\.00\)/);
  assert.equal(r.entries.length, 0);
});

test('the email: the charges and the interest are saved in Bank fees & taxes, a Custom Rule still wins', () => {
  const h = load();
  h.ctx.statementPdfText = () => WITH_FEES();
  const message = { getId: () => 'm-card', getFrom: () => 'Banesco <estadodecuenta@banesco.com.do>', getSubject: () => 'Estado de Cuenta Tarjeta Banesco',
    getDate: () => h.date(2026, 8, 12, 10), getPlainBody: () => 'Queremos compartir contigo el estado de cuenta de tu Tarjeta de Crédito', getBody: () => '',
    getAttachments: () => [{ getContentType: () => 'application/pdf', getName: () => 'Agosto_2026_0000.pdf', copyBlob: () => ({}) }],
    getThread: () => null };
  const r = h.plain(h.ctx.parseEmailMessage(message, {}, h.ctx.newParseStats()));
  const cat = m => r.items.find(i => i.merchant === m).category;
  assert.equal(cat('Interes Mes Corriente'), 'Bank fees & taxes');
  assert.equal(cat('Cargo De Seguro De Robo Y Fraude'), 'Bank fees & taxes');
  assert.equal(cat('Abono A Su Cuenta'), 'Exclude');
  const ruled = h.plain(h.ctx.parseEmailMessage(message, { Insurance: ['SEGURO DE ROBO'] }, h.ctx.newParseStats()));
  assert.equal(ruled.items.find(i => i.merchant === 'Cargo De Seguro De Robo Y Fraude').category, 'Insurance');
});
