'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { load, fixture } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.182 (reported with a 6 AM log; figures invented): "left 1 unread because something in them failed to parse", and no line
// said which. A bank statement that wasn't read went to Unrecognized without a word in the log; now it is named, with its reason.
function pdf(lines) {
  const body = Buffer.from('BT /F1 10 Tf 50 800 Td 12 TL ' + lines.map(l => '(' + l.replace(/[\\()]/g, '\\$&') + ') Tj T*').join(' ') + ' ET', 'latin1');
  const data = zlib.deflateSync(body);
  return Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n' +
    `4 0 obj << /Length ${data.length} /Filter /FlateDecode >>\nstream\n`), data,
  Buffer.from('\nendstream endobj\n5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')]);
}
const GOOD = fixture('bdi_estado_cuenta_pdf').replace('Fecha de Corte 2026/03/31', 'Fecha de Corte 2026/03/01').replace('Fecha Hasta 2026/03/31', 'Fecha Hasta 2026/04/09');
// a dollar account whose total doesn't match its rows: 200 + 75 is not 999
const BAD = ['ESTADO DE CUENTA Pagina: 1', 'Fecha de Corte 2026/03/01', 'CTA. AHORRO DIGITAL DOLARES', 'Fecha Hasta 2026/04/09',
  'Fecha Transaccion Ref. Retiros Cheq Depositos Saldo', '2026/03/01 SALDO INICIAL 200.00', '2026/04/02 CC ACH Transaccion 200001 75.00 275.00',
  'Saldo Anterior Total Retiros,Cheques N/D Total Depositos y N/Cr Saldo Total', '200.00 0.00 75.00 999.00'].join('\n');
const message = (h, files, subject) => ({ getId: () => 'm1', getFrom: () => 'Ana Ejemplo <AEjemplo@bdi.com.do>', getSubject: () => subject,
  getDate: () => h.date(2026, 4, 9, 13), getPlainBody: () => 'Adjunto los estados.', getBody: () => '', getThread: () => null,
  getAttachments: () => files.map(([name, text]) => ({ getContentType: () => 'application/pdf', getName: () => name,
    copyBlob: () => ({ getBytes: () => [...pdf(text.split('\n').filter(Boolean))].map(b => b > 127 ? b - 256 : b) }) })) });
const notRead = h => h.logs.filter(l => /statement not read/.test(l));

test('a PDF of a statement that does not add up is named in the log, with its reason; the other PDF is still read', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  const r = h.ctx.parseEmailMessage(message(h, [['dolares.pdf', BAD], ['pesos.pdf', GOOD]],
    'RE: Programación Estados de Cuenta - Cuentas Digitales (DOP + USD)'), {}, h.ctx.newParseStats());
  assert.equal(r.status, 'failed');
  assert.ok(r.items.length > 0, 'the good PDF is still read');
  const lines = notRead(h);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^⚠️ BDI statement not read \(Statement doesn't add up/);
  assert.match(lines[0], /Cuentas Digitales \(DOP \+ USD\)" · dolares\.pdf /);
});

test('a monthly statement email without its PDF is named in the log', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  const r = h.ctx.parseEmailMessage(message(h, [], 'Estado de Cuenta Digital BDI'), {}, h.ctx.newParseStats());
  // without a PDF it is no statement by hand, but the monthly subject says it is one
  assert.equal(r.status, 'failed');
  assert.equal(r.reason, 'Statement without a PDF');
  const lines = notRead(h);
  assert.equal(lines.length, 1, h.logs.join('\n'));
  assert.match(lines[0], /^⚠️ BDI statement not read \(Statement without a PDF\): "Estado de Cuenta Digital BDI" /);
});

test('a statement read cleanly logs no warning', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  const r = h.ctx.parseEmailMessage(message(h, [['pesos.pdf', GOOD]], 'RE: Programación Estados de Cuenta - Cuentas Digitales (DOP + USD)'), {}, h.ctx.newParseStats());
  assert.equal(r.status, 'ok', r.reason);
  assert.deepEqual(notRead(h), []);
});
