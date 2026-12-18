'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { load, fixture } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.180 (reported with the email; figures invented): BDI's account statements sent by a person of the bank — one email with a
// PDF per account, from another program (ASCII85), its subject not the monthly one's.
function ascii85(data) {
  let out = '';
  for (let i = 0; i < data.length; i += 4) {
    const part = data.subarray(i, i + 4), full = Buffer.concat([part, Buffer.alloc(4 - part.length)]);
    let v = full.readUInt32BE(0), s = '';
    if (v === 0 && part.length === 4) { out += 'z'; continue; }
    for (let k = 0; k < 5; k++) { s = String.fromCharCode(33 + v % 85) + s; v = Math.floor(v / 85); }
    out += s.slice(0, part.length + 1);
  }
  return Buffer.from(out.replace(/(.{60})/g, '$1\n') + '~>', 'latin1');
}
function pdf(lines) {
  const body = Buffer.from('BT /F1 10 Tf 50 800 Td 12 TL ' + lines.map(l => '(' + l.replace(/[\\()]/g, '\\$&') + ') Tj T*').join(' ') + ' ET', 'latin1');
  const data = ascii85(zlib.deflateSync(body));
  return Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n' +
    `4 0 obj << /Length ${data.length} /Filter [/ASCII85Decode /FlateDecode] >>\nstream\n`), data,
  Buffer.from('\nendstream endobj\n5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')]);
}
const MONTHLY = fixture('bdi_estado_cuenta_pdf');
// the same account by hand, up to April 9, and the one in dollars
const DOP = MONTHLY.replace('Fecha de Corte 2026/03/31', 'Fecha de Corte 2026/03/01').replace('Fecha Hasta 2026/03/31', 'Fecha Hasta 2026/04/09');
const USD = ['ESTADO DE CUENTA Pagina: 1', 'Fecha de Corte 2026/03/01', 'CTA. AHORRO DIGITAL DOLARES', 'Fecha Hasta 2026/04/09',
  'Fecha Transaccion Ref. Retiros Cheq Depositos Saldo', '2026/03/01 SALDO INICIAL 200.00', '2026/04/02 CC ACH Transaccion 200001 75.00 275.00',
  'Saldo Anterior Total Retiros,Cheques N/D Total Depositos y N/Cr Saldo Total', '200.00 0.00 75.00 275.00'].join('\n');
const SUBJECT = 'RE: Programación Estados de Cuenta - Cuentas Digitales (DOP + USD)';
const file = text => pdf(text.split('\n').filter(Boolean));
const message = (h, texts, o = {}) => ({ getId: () => o.id || 'm1', getFrom: () => o.from || 'Ana Ejemplo <AEjemplo@bdi.com.do>', getSubject: () => o.subject || SUBJECT,
  getDate: () => h.date(2026, 4, 9, 13), getPlainBody: () => 'Adjunto los estados.', getBody: () => '', getThread: () => null,
  getAttachments: () => texts.map(t => ({ getContentType: () => 'application/pdf', getName: () => 'a.pdf', copyBlob: () => ({ getBytes: () => [...file(t)].map(b => b > 127 ? b - 256 : b) }) })) });

test('ASCII85: what its encoder wrote, "z", line breaks and a short last group; damaged data is refused', () => {
  const h = load(), read = s => Buffer.from(h.ctx.pdfAscii85(new Uint8Array(Buffer.from(s, 'latin1')))).toString('latin1');
  for (const s of ['M', 'Ma', 'Man', 'Man ', 'Man i', '\0\0\0\0ab\xff\xfe\x80']) assert.equal(read(ascii85(Buffer.from(s, 'latin1')).toString('latin1')), s);
  assert.equal(read('9jq\n o^~> after the end'), 'Man ');
  for (const bad of ['9jqo^!~>', '9jqov~>', 'uuuuu~>']) assert.throws(() => read(bad), /damaged ASCII85/);
});

test('both PDFs of the email are read, each balance on the last day', () => {
  const mock = makeServices(), h = load({ services: mock.services }), stats = h.ctx.newParseStats();
  const m = message(h, [USD, DOP]);
  assert.equal(h.ctx.isStatementEmail(m), true);
  const r = h.ctx.parseEmailMessage(m, {}, stats);
  assert.equal(r.status, 'ok', r.reason);
  assert.deepEqual(h.plain(r.items.filter(i => i.currency === 'USD').map(i => [i.type, i.amount])), [['Incoming', -75]]);
  assert.equal(r.items.filter(i => i.currency === 'DOP').length, 6);
  assert.deepEqual(h.plain(h.ctx.readSavingsBalances()).map(x => [x.account, x.cut, x.closing]), [['BDI Savings USD', '2026-04-09', 275], ['BDI Savings DOP', '2026-04-09', 2218]]);
  h.ctx.noteStatements(stats.statements, r.items);
  const log = h.plain(h.ctx.readStatementLog());
  assert.deepEqual([log['BDI Savings USD'].added, log['BDI Savings DOP'].added], [1, 6], 'each account its own rows');
});

test('one that does not add up is reported; the other is still taken', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  const r = h.ctx.parseEmailMessage(message(h, [USD.replace('75.00 275.00\n', '57.00 275.00\n'), DOP]), {}, h.ctx.newParseStats());
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /doesn't add up/);
  assert.equal(r.items.length, 6);
});

test('the monthly statement that comes later saves none of those rows again', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  const first = h.ctx.parseEmailMessage(message(h, [USD, DOP]), {}, h.ctx.newParseStats()).items;
  const monthly = h.ctx.parseEmailMessage(message(h, [MONTHLY], { id: 'm2', subject: 'Estado de Cuenta Digital BDI DOP - Marzo 2026.' }), {}, h.ctx.newParseStats()).items;
  assert.equal(monthly.length, 6);
  const index = h.ctx.buildExistingIndex([new Array(15).fill('h')].concat(first.map(i => h.ctx.transactionToRow(i))));
  assert.equal(h.ctx.selectNewTransactions(monthly, index).fresh.length, 0);
});

test('not statements: the replies without a PDF, another subject, another sender', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  const reply = message(h, []);
  assert.equal(h.ctx.isStatementEmail(reply), false);
  const r = h.ctx.parseEmailMessage(reply, {}, h.ctx.newParseStats());
  assert.equal(r.items.length, 0);
  assert.doesNotMatch(String(r.reason), /Statement/);
  assert.equal(h.ctx.isStatementEmail(message(h, [DOP], { subject: 'Tarifario de servicios' })), false);
  assert.equal(h.ctx.isStatementEmail(message(h, [DOP], { from: 'someone@example.com' })), false);
});
