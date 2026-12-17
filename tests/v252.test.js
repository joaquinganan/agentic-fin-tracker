'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.152 (reported): every recategorize set Subject in Unrecognized back to 260 px, whatever its text.
test('Unrecognized: Subject fits its text, is capped, and keeps a wider width set by hand', () => {
  const widthFor = (subject, byHand) => {
    const mock = makeServices(), h = load({ services: mock.services });
    const sheet = mock.ss.insertSheet('Unrecognized');
    sheet.appendRow(h.plain(h.get('UNRECOGNIZED_HEADERS')));
    sheet.appendRow([h.date(2026, 12, 1), 'BHD', subject, 'Could not read', 'text', '', 'New', h.date(2026, 12, 2), h.date(2026, 12, 2), 'id1']);
    if (byHand) sheet.setColumnWidth(3, byHand);
    h.ctx.formatDataSheets();
    h.ctx.formatDataSheets();   // the next recategorize changes nothing
    assert.equal(sheet.getColumnWidth(4), 250);
    return sheet.getColumnWidth(3);
  };
  assert.equal(widthFor('Short'), 260);
  const fitted = widthFor('Estado de cuenta de tu cuenta tarjeta de credito BHD');
  assert.ok(fitted > 260 && fitted <= 420, 'fitted: ' + fitted);
  assert.equal(widthFor('x'.repeat(200)), 420);
  assert.equal(widthFor('Short', 500), 500);
});

// Reported: three real BHD card statements in Unrecognized ("doesn't add up"). The data here is invented.
const text = require('./harness').fixture('bhd_estado_tarjeta_pdf');
const read = t => { const h = load(); return h.plain(h.ctx.parseBHDCardStatement(t)); };
const dollars = (rows, total, top) => text.replace('* INFORMACION ESTRELLAS *', rows.join('\n') + '\n** TOTAL TRANSACCIONES EN US$ DOLAR ** ' + total)
  .replace('2,500.00 0.00\n2,575.00 0.00\n1,500.00 0.00\n1,425.00 0.00', top.map((u, i) => ['2,500.00', '2,575.00', '1,500.00', '1,425.00'][i] + ' ' + u).join('\n'));

test('BHD: a cancelled purchase is a refund with the merchant and category of its purchase, though it has the card\'s last 4', () => {
  const rows = ['10/12 27/12 0000 FARMACIA EJEMPLO MEDELLIN-CO 5.40', '10/12 27/12 0000 ANULACION COMPRA 5.10', '02/01 02/01 PAGO DEBITO A CUENTA MBP 0.30'];
  const t = dollars(rows, '5.40 5.40', ['0.30', '5.40', '5.40', '0.00']);   // at 0 before: 0.30 is the first day's net
  const r = read(t);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.entries.filter(e => e.currency === 'USD').map(e => [e.day, e.type, e.amount, e.merchant]), [
    ['2026-12-10', 'Transaction', 5.4, 'FARMACIA EJEMPLO MEDELLIN'],
    ['2026-12-10', 'Transaction', -5.1, 'FARMACIA EJEMPLO MEDELLIN'],
    ['2027-01-02', 'Card Payment', 0.3, 'PAGO DEBITO A CUENTA MBP']]);
  // one that is not under its purchase keeps its own text: no merchant is guessed
  const apart = read(t.replace('10/12 27/12 0000 ANULACION', '11/12 27/12 0000 ANULACION'));
  assert.equal(apart.entries.find(e => e.amount === -5.1).merchant, 'ANULACION COMPRA');
  assert.match(read(t.replace('ANULACION COMPRA', 'ANULACION PAGO')).problems.join('; '), /unknown kind: "ANULACION PAGO"/);
});

test('BHD: from a card at 0, the "previous balance" is the one after the first posting day — only when it is exactly that', () => {
  const rows = ['28/12 30/12 0000 CAFE EJEMPLO MIAMI-US 4.00', '29/12 30/12 0000 TIENDA EJEMPLO MIAMI-US 6.00', '02/01 03/01 0000 CAFE EJEMPLO MIAMI-US 20.00'];
  const top = previous => [previous, '0.00', '30.00', '30.00'];
  const r = read(dollars(rows, '30.00 0.00', top('10.00')));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.entries.filter(e => e.currency === 'USD').map(e => e.amount), [4, 6, 20]);
  assert.match(read(dollars(rows, '30.00 0.00', top('4.00'))).problems.join('; '), /USD balances do not follow: 4\.00 to 30\.00/);
  assert.match(read(dollars(rows, '30.00 0.00', ['10.00', '0.00', '30.00', '35.00'])).problems.join('; '), /USD balances do not follow/);
});
