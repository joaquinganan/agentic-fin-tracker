'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.96: a Banesco savings statement arrived with a 15-byte PDF — only the header ("%PDF-1.4" and the binary-marker
// comment), no objects. The bank resent it two days later, complete. Unrecognized said "Statement not read: Error: PDF:
// no document catalog", which reads like a tracker bug. An attachment with no PDF objects now says it is empty.

// the real attachment, byte for byte (it carries nothing personal)
const EMPTY_PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xaa, 0xab, 0xac, 0xad, 0x0a];

test('a PDF with nothing after its header is named as empty, with its size, not as a missing catalog', () => {
  const h = load();
  assert.throws(() => h.ctx.pdfToText(new Uint8Array(EMPTY_PDF)), /empty PDF \(15 bytes\).*resends/);
  // the hint names what the Unrecognized sheet offers: its Status list has New and Ignore, no "resolved"
  assert.throws(() => h.ctx.pdfToText(new Uint8Array(EMPTY_PDF)), e => {
    const statuses = h.get('UNRECOGNIZED_STATUSES');
    assert.ok(statuses.includes('Ignore'));
    assert.match(e.message, /set this row's Status to Ignore/);
    assert.doesNotMatch(e.message, /resolved/);
    return true;
  });
  // a 0-byte attachment too
  assert.throws(() => h.ctx.pdfToText(new Uint8Array(0)), /empty PDF \(0 bytes\)/);
});

test('a PDF that has objects but no catalog keeps the old message (it is not empty: something else is wrong)', () => {
  const h = load();
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
  assert.throws(() => h.ctx.pdfToText(new Uint8Array(pdf)), /no document catalog/);
});

test('the statement email with the empty PDF goes to Unrecognized saying so (the whole path, signed bytes as Apps Script gives them)', () => {
  const h = load();
  const message = h.fakeMessage({ subject: 'Estado de Cuenta de Ahorros Banesco', from: 'Banesco <estadodecuenta@banesco.com.do>',
    body: 'Queremos compartir contigo el estado de Tus Finanzas.', date: h.date(2026, 12, 4, 22), id: 'stmt-empty' });
  const signed = EMPTY_PDF.map(b => (b > 127 ? b - 256 : b));
  message.getAttachments = () => [{ getContentType: () => 'application/pdf', getName: () => 'Noviembre_2026.pdf',
    copyBlob: () => ({ getBytes: () => signed }) }];
  const r = h.plain(h.ctx.parseStatementEmail(message, 'BANESCO', h.get('BANK_PATTERNS').BANESCO.statement, {}, h.ctx.newParseStats()));
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /^Statement not read: .*the bank sent an empty PDF \(15 bytes\)/);
  assert.doesNotMatch(r.reason, /catalog/);
});
