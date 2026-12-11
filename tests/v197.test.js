'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { load, fixture } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.97: password-protected statements. The PDFs here are made and encrypted by the test itself (Node's crypto, not the
// tracker's) with an invented password.
const PASSWORD = '00000000001';
const cat = (...l) => Buffer.concat(l.map(x => Buffer.from(x)));
const digest = (a, ...l) => crypto.createHash(a).update(cat(...l)).digest();
const hex = b => Buffer.from(b).toString('hex');
const aes = (key, iv, data, pad) => { const c = crypto.createCipheriv('aes-' + key.length * 8 + '-cbc', key, iv); c.setAutoPadding(!!pad); return cat(c.update(data), c.final()); };
function rc4(key, data) {
  const s = [...Array(256).keys()], out = [];
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) % 256; [s[i], s[j]] = [s[j], s[i]]; }
  let i = 0, j = 0;
  for (const b of data) { i = (i + 1) % 256; j = (j + s[i]) % 256; [s[i], s[j]] = [s[j], s[i]]; out.push(b ^ s[(s[i] + s[j]) % 256]); }
  return Buffer.from(out);
}
const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
const ID = Buffer.alloc(16, 7), O = Buffer.alloc(32, 9), P = -44;

function hashR6(pw, salt, user) {
  const u = user || Buffer.alloc(0);
  let k = digest('sha256', pw, salt, u), last = 0;
  for (let i = 0; i < 64 || last > i - 32; i++) {
    const e = aes(k.subarray(0, 16), k.subarray(16, 32), cat(...Array(64).fill(cat(pw, k, u))), false);
    k = digest(['sha256', 'sha384', 'sha512'][[...e.subarray(0, 16)].reduce((a, b) => a + b) % 3], e);
    last = e[e.length - 1];
  }
  return k.subarray(0, 32);
}

/** kind → { dict: the /Encrypt dictionary, seal(data, objectNumber) } */
function cipher(kind) {
  if (kind === 'aes256-owner') {   // BDI's accounts: the cédula is the OWNER's password, the user's is another one
    const pw = Buffer.from(PASSWORD), other = Buffer.from('other'), vs = Buffer.alloc(8, 1), ks = Buffer.alloc(8, 2), file = crypto.randomBytes(32), iv = crypto.randomBytes(16);
    const U = cat(hashR6(other, vs), vs, ks), OO = cat(hashR6(pw, vs, U), vs, ks), OE = aes(hashR6(pw, ks, U), Buffer.alloc(16), file, false);
    return { dict: `<< /Filter /Standard /V 5 /R 6 /CF << /StdCF << /CFM /AESV3 >> >> /StmF /StdCF /P ${P} /O <${hex(OO)}> /U <${hex(U)}> ` +
      `/OE <${hex(OE)}> /UE <${hex(Buffer.alloc(32))}> >>`, seal: d => cat(iv, aes(file, iv, d, true)) };
  }
  if (kind === 'aes256') {
    const pw = Buffer.from(PASSWORD), vs = Buffer.alloc(8, 1), ks = Buffer.alloc(8, 2), file = crypto.randomBytes(32), iv = crypto.randomBytes(16);
    const U = cat(hashR6(pw, vs), vs, ks), UE = aes(hashR6(pw, ks), Buffer.alloc(16), file, false);
    return { dict: `<< /Filter /Standard /V 5 /R 6 /Length 256 /CF << /StdCF << /CFM /AESV3 >> >> /StmF /StdCF /StrF /StdCF /P ${P} ` +
      `/O <${hex(Buffer.alloc(48))}> /U <${hex(U)}> /UE <${hex(UE)}> >>`, seal: d => cat(iv, aes(file, iv, d, true)) };
  }
  const n = kind === 'rc4-40' ? 5 : 16, p = Buffer.alloc(4); p.writeInt32LE(P);
  let key = digest('md5', cat(PASSWORD, PAD).subarray(0, 32), O, p, ID).subarray(0, n), U;
  if (kind === 'rc4-40') U = rc4(key, PAD);
  else {
    for (let i = 0; i < 50; i++) key = digest('md5', key);
    U = rc4(key, digest('md5', PAD, ID));
    for (let i = 1; i < 20; i++) U = rc4(key.map(b => b ^ i), U);
    U = cat(U, Buffer.alloc(16));
  }
  const vr = { 'rc4-40': '/V 1 /R 2', 'rc4-128': '/V 2 /R 3 /Length 128', aes128: '/V 4 /R 4 /Length 128 /CF << /StdCF << /CFM /AESV2 >> >> /StmF /StdCF' }[kind];
  return { dict: `<< /Filter /Standard ${vr} /P ${P} /O <${hex(O)}> /U <${hex(U)}> >>`, seal: (d, num) => {
    const k = digest('md5', key, Buffer.from([num, 0, 0, 0, 0]), kind === 'aes128' ? 'sAlT' : '').subarray(0, Math.min(16, n + 5)), iv = Buffer.alloc(16, 5);
    return kind === 'aes128' ? cat(iv, aes(k, iv, d, true)) : rc4(k, d);
  } };
}

/** A one-page PDF with these lines, encrypted. */
function pdf(kind, lines) {
  const c = cipher(kind);
  const body = Buffer.from('BT /F1 10 Tf 50 800 Td 12 TL ' + lines.map(l => '(' + l.replace(/[\\()]/g, '\\$&') + ') Tj T*').join(' ') + ' ET', 'latin1');
  const data = c.seal(body, 4), picture = c.seal(Buffer.from('not text'), 6);
  return new Uint8Array(cat('%PDF-1.5\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n' +
    `4 0 obj << /Length ${data.length} >>\nstream\n`, data, '\nendstream endobj\n5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n' +
    `6 0 obj << /Subtype /Image /Filter /FlateDecode /Length ${picture.length} >>\nstream\n`, picture, '\nendstream endobj\n' +
    `7 0 obj ${c.dict} endobj\ntrailer << /Root 1 0 R /Encrypt 7 0 R /ID [<${hex(ID)}><${hex(ID)}>] >>\n%%EOF\n`));
}
const KINDS = ['rc4-40', 'rc4-128', 'aes128', 'aes256', 'aes256-owner'];

test('the hashes and AES agree with Node\'s, at every length around a block', () => {
  const h = load();
  for (const n of [0, 1, 55, 56, 63, 64, 65, 111, 112, 119, 120, 127, 128, 129, 1000]) {
    const m = crypto.randomBytes(n), u = new Uint8Array(m);
    assert.equal(hex(h.ctx.pdfMd5(u)), hex(digest('md5', m)), 'md5 ' + n);
    assert.equal(hex(h.ctx.pdfSha256(u)), hex(digest('sha256', m)), 'sha256 ' + n);
    assert.equal(hex(h.ctx.pdfSha512(u, true)), hex(digest('sha384', m)), 'sha384 ' + n);
    assert.equal(hex(h.ctx.pdfSha512(u)), hex(digest('sha512', m)), 'sha512 ' + n);
  }
  for (const size of [16, 32]) {
    const key = crypto.randomBytes(size), iv = crypto.randomBytes(16), d = crypto.randomBytes(160), sealed = aes(key, iv, d, false);
    assert.equal(hex(h.ctx.pdfAesCbc(key, iv, d, false)), hex(sealed));
    assert.equal(hex(h.ctx.pdfAesCbc(key, iv, sealed, true)), hex(d));
  }
});

test('every kind of protection opens with its password, with or without dashes', () => {
  const h = load();
  KINDS.forEach(kind => {
    const file = pdf(kind, ['Estado de Cuenta', 'Balance 1,234.56']);
    assert.equal(h.ctx.pdfToText(file, PASSWORD), 'Estado de Cuenta\nBalance 1,234.56', kind);
    assert.equal(h.ctx.pdfToText(file, '000-0000000-1'), 'Estado de Cuenta\nBalance 1,234.56', kind + ' with dashes');
  });
});

test('no password, or another one: an error that says where to type it, and never the password itself', () => {
  const h = load();
  KINDS.forEach(kind => {
    const file = pdf(kind, ['Hola']);
    assert.throws(() => h.ctx.pdfToText(file), /password-protected — save its password in .*Setup Wizard/, kind);
    assert.throws(() => h.ctx.pdfToText(file, '99999999999'), e => /saved password does not open/.test(e.message) && !/99999999999/.test(e.message), kind);
  });
});

// ---- the password
const wizard = over => Object.assign({ email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'auto',
  deductions: {}, banksToTrack: { BDI: true }, notify: { enabled: false } }, over);

test('the Wizard saves it in the user properties only; the window says there is one, never which; it can be deleted', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  mock.ss.insertSheet('Transactions'); mock.ss.insertSheet('Custom Rules');
  const everywhere = () => JSON.stringify([mock.props, h.logs, mock.ui.alerts, mock.ui.dialogs.map(d => d.html),
    mock.ss.getSheets().map(s => s.getLastRow() ? s.getDataRange().getValues() : [])]);
  h.ctx.openSetupWizard();
  assert.ok(!mock.ui.dialogs[0].html.includes('id="pdfPasswordRemove"'));
  h.ctx.saveSetupConfig(wizard({ pdfPassword: { value: ' 99988877766 ', remove: false } }));
  assert.deepEqual(mock.userProps, { PDF_STATEMENT_PASSWORD: '99988877766' });
  h.ctx.openSetupWizard();
  const html = mock.ui.dialogs[1].html;
  assert.ok(/type="password" id="pdfPassword"/.test(html) && html.includes('A password is saved') && html.includes('id="pdfPasswordRemove"'));
  assert.ok(!everywhere().includes('99988877766'), 'not in a sheet, the log, an alert, the window or the script properties');
  h.ctx.saveSetupConfig(wizard({ pdfPassword: { value: '', remove: false } }));
  assert.equal(h.ctx.pdfPassword(), '99988877766', 'an empty field keeps it');
  h.ctx.saveSetupConfig(wizard({ pdfPassword: { value: '', remove: true } }));
  assert.equal(h.ctx.pdfPassword(), '');
});

// ---- BDI card, POPULAR account
const message = (h, from, subject, file) => ({ getId: () => 'm1', getFrom: () => from, getSubject: () => subject, getDate: () => h.date(2026, 3, 8, 10),
  getPlainBody: () => 'Anexo', getBody: () => '', getThread: () => null,
  getAttachments: () => [{ getContentType: () => 'application/pdf', getName: () => 'a.pdf', copyBlob: () => ({ getBytes: () => [...file].map(b => b > 127 ? b - 256 : b) }) }] });
const BDI = ['estados@bdi.com.do', 'Estado de Cuenta BDI VISA CLASICA BDI al corte jueves 5 de marzo de 2026'];
const POPULAR = ['estados@popularenlinea.com', 'Cuenta: XXXX-000 | Fecha: 12/01/2026 |'];
const lines = name => fixture(name).split('\n').filter(Boolean);

test('BDI: the locked card statement is read with the saved password; without one it goes to Unrecognized', () => {
  const mock = makeServices(), h = load({ services: mock.services }), file = pdf('rc4-128', lines('bdi_estado_tarjeta_pdf'));
  const no = h.ctx.parseEmailMessage(message(h, ...BDI, file), {}, h.ctx.newParseStats());
  assert.equal(no.status, 'failed');
  assert.match(no.reason, /Setup Wizard/);
  mock.userProps.PDF_STATEMENT_PASSWORD = PASSWORD;
  const r = h.ctx.parseEmailMessage(message(h, ...BDI, file), {}, h.ctx.newParseStats());
  assert.deepEqual(h.plain(r.items.map(i => [h.ctx.normalizeDateForCompare(i.date), i.type, i.amount, i.currency, i.merchant, i.txRef])), [
    ['2026-02-27', 'Transaction', 1200, 'DOP', 'TIENDA EJEMPLO SANTO DOMINGO', 'BDI:STMT:20260305:2026-02-27:P:120000:1'],
    ['2026-02-28', 'Transaction', 380.5, 'DOP', 'RESTAURANTE EJEMPLO SANTO DOMINGO', 'BDI:STMT:20260305:2026-02-28:P:38050:1']]);
  // the first one already came in its alert
  const alert = { date: h.date(2026, 2, 27), bank: 'BDI', merchant: 'TIENDA EJEMPLO', amount: 1200, currency: 'DOP', type: 'Transaction', messageId: 'alert', txRef: '' };
  const index = h.ctx.buildExistingIndex([new Array(15).fill('h'), h.ctx.transactionToRow(alert)]);
  assert.deepEqual(h.plain(h.ctx.selectNewTransactions(r.items, index).fresh.map(t => t.amount)), [380.5]);
});

test('BDI: rows that do not add up, or of both kinds under one total, take nothing; both totals and no movements are read', () => {
  const h = load(), read = t => h.ctx.parseBDICardStatement(t), text = fixture('bdi_estado_tarjeta_pdf');
  const total = '**Total Transacciones en RD$ Pesos** 1,580.50';
  const pay = '02/03/2026 02/03/2026 4000****-****-**00 ****3333 PAGO RECIBIDO 500.00\n';
  assert.match(read(text.replace(' 380.50', ' 308.50')).problems.join(), /rows add up to 1508\.50/);
  assert.match(read(text.replace(total, pay + total)).problems.join(), /rows add up to/);
  assert.match(read(text.replace(total, pay + '**Total Transacciones en RD$ Pesos** 2,080.50')).problems.join(), /rows add up to/);
  assert.match(read(text.replace(total, '')).problems.join(), /without a total/);
  const both = read(text.replace(total, pay + total + ' 500.00'));
  assert.deepEqual(h.plain(both.entries.map(e => [e.type, e.amount])), [['Transaction', 1200], ['Transaction', 380.5], ['Card Payment', 500]]);
  const empty = text.replace(/^\d{2}\/.*\n/gm, '').replace(total, '');
  assert.match(read(empty).problems.join(), /no transactions/);
  const idle = read(empty.replace('1,580.50 0.00', '0.00 0.00'));
  assert.deepEqual(h.plain([idle.problems, idle.entries]), [[], []]);
});

test('POPULAR: the account statement — years, own account, card payment, cash, one row of tax', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  mock.userProps.PDF_STATEMENT_PASSWORD = PASSWORD;
  const r = h.ctx.parseEmailMessage(message(h, ...POPULAR, pdf('rc4-40', lines('popular_estado_cuenta_pdf'))), {}, h.ctx.newParseStats());
  assert.equal(r.status, 'ok', r.reason);
  assert.deepEqual(h.plain(r.items.map(i => [h.ctx.normalizeDateForCompare(i.date), i.type, i.amount, i.category, i.merchant])), [
    ['2025-12-12', 'Incoming', -5000, '', '1st Payroll'],
    ['2026-01-08', 'Incoming', -500, 'Exclude', 'CLIENTE EJEMPLO PR'],
    ['2025-12-13', 'Transfer', 1500, '', 'ANA EJEMPLO'],
    ['2025-12-16', 'Card Payment', 800, 'Exclude', 'Pago TDC ****0000'],
    ['2026-01-02', 'Transaction', 600, 'Cash', 'Código Cash (cash withdrawal)'],
    ['2026-01-05', 'Transfer', 1400, '', 'Pago ACH MB a 90000000002'],
    ['2026-01-12', 'Transfer', 3, 'Bank fees & taxes', 'Impuesto 0.15% (Ley 288-04)']]);
  // the withdrawal and a transfer typed by hand are not saved twice
  const row = (m, d, type, amount) => h.ctx.transactionToRow({ date: h.date(2026, m, d), bank: 'POPULAR', merchant: 'x', amount, currency: 'DOP', type, messageId: type, txRef: '' });
  const sel = h.ctx.selectNewTransactions(r.items, h.ctx.buildExistingIndex([new Array(15).fill('h'), row(1, 2, 'Transaction', 600), row(1, 6, 'Transfer', 1400)]));
  assert.equal(sel.duplicates, 2);
  const again = h.ctx.selectNewTransactions(r.items, h.ctx.buildExistingIndex([new Array(15).fill('h')].concat(r.items.map(i => h.ctx.transactionToRow(i)))));
  assert.equal(again.fresh.length, 0);
});

test('POPULAR: a statement that does not follow its balance takes nothing; the card\'s statement is not read', () => {
  const h = load(), text = fixture('popular_estado_cuenta_pdf');
  [[text.replace('-1,400.00 1,698.50', '-1,400.00 1,689.50'), /does not follow the balance/],
    [text.replace('DITOS 2 5,500.00', 'DITOS 2 5,050.00'), /credits add up/], [text.replace('BITOS 6 4,303.00', 'BITOS 6 4,330.00'), /debits add up/],
    [text.replace(/12 de enero de 2026/g, ''), /date was not found/]].forEach(([t, why]) => {
    const r = h.ctx.parsePopularAccountStatement(t);
    assert.match(r.problems.join('; '), why);
    assert.equal(r.incoming.length + r.outgoing.length, 0);
  });
  const card = h.ctx.parseEmailMessage(message(h, POPULAR[0], 'Cuenta: 5400-XXXX-XXXX-0000 | Fecha: 08/06/2026 |', []), {}, h.ctx.newParseStats());
  assert.equal(card.status, 'filtered');
});

test('BDI account: deposits, withdrawals, card payment and interest withheld; what its emails brought is not saved twice', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  mock.userProps.PDF_STATEMENT_PASSWORD = PASSWORD;
  const subject = 'Estado de Cuenta Digital BDI DOP - Marzo 2026.';
  const r = h.ctx.parseEmailMessage(message(h, BDI[0], subject, pdf('aes256-owner', lines('bdi_estado_cuenta_pdf'))), {}, h.ctx.newParseStats());
  assert.equal(r.status, 'ok', r.reason);
  assert.deepEqual(h.plain(r.items.map(i => [h.ctx.normalizeDateForCompare(i.date), i.type, i.amount, i.currency, i.category, i.merchant])), [
    ['2026-03-12', 'Incoming', -5000, 'DOP', '', 'CC ACH Transaccion'],
    ['2026-03-31', 'Incoming', -20, 'DOP', '', 'CAPITALIZACION DE INTERESES'],
    ['2026-03-12', 'Transfer', 1500, 'DOP', '', 'NOTA DEBITO TRANSFERENCIA VALOR D'],
    ['2026-03-16', 'Transfer', 2000, 'DOP', '', 'TRAX.INTER.LBTR'],
    ['2026-03-20', 'Card Payment', 300, 'DOP', 'Exclude', 'PAGO TARJETA DE CREDITO'],
    ['2026-03-31', 'Transfer', 2, 'DOP', 'Bank fees & taxes', 'Retención de intereses']]);
  const row = (d, type, amount) => h.ctx.transactionToRow({ date: h.date(2026, 3, d), bank: 'BDI', merchant: 'x', amount, currency: 'DOP', type, messageId: type + amount, txRef: '' });
  const sel = h.ctx.selectNewTransactions(r.items, h.ctx.buildExistingIndex([new Array(15).fill('h'), row(12, 'Transfer', 1500), row(15, 'Transfer', 2000), row(12, 'Incoming', -5000), row(20, 'Card Payment', 300)]));
  assert.equal(sel.duplicates, 4);
});

test('BDI account: dollars, a month without movements, and one that does not add up', () => {
  const h = load(), text = fixture('bdi_estado_cuenta_pdf'), read = t => h.ctx.parseBDIAccountStatement(t);
  const usd = read(text.replace('AHORRO DIGITAL', 'AHORRO DIGITAL DOLARES'));
  assert.ok(usd.incoming.concat(usd.outgoing).every(x => x.currency === 'USD'));
  const idle = read(text.replace(/^2026\/03\/(?!01).*\n/gm, '').replace('1,000.00 3,802.00 5,020.00 2,218.00', '1,000.00 1,000.00'));
  assert.deepEqual(h.plain([idle.problems, idle.incoming, idle.outgoing]), [[], [], []]);
  [[text.replace('2,000.00 2,500.00', '2,000.00 2,505.00'), /does not follow the balance/], [text.replace(' 3,802.00 5', ' 3,800.00 5'), /debits add up/],
    [text.replace('5,020.00 2', '5,002.00 2'), /credits add up/], [text.replace(/^Saldo Anterior.*$/m, ''), /totals were not found/]].forEach(([t, why]) => {
    const r = read(t);
    assert.match(r.problems.join('; '), why);
    assert.equal(r.incoming.length + r.outgoing.length, 0);
  });
});
