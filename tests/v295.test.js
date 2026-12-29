'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.195 (reported): money received in one bank was under BANRESERVAS in "By bank", because the email that told of it was the sender's
// Banreservas receipt. It names no bank of yours: only your account's last 4 digits. All the data here is invented.
const ME = 'Ana Maria Ruiz Soto', SENDER = 'LUIS ALBERTO PEREZ GOMEZ', RECEIPT = fixture('banreservas_recibo_al_beneficiario');   // to ** - 1111
const receipt = (id, day, n, account) => [id, day, '<NotificacionesTuBancoApp@banreservas.com>', 'Recibo de la transacción', RECEIPT.replace('300000000001', n || '300000000001').replace('1111', account || '1111')];
const notice = (id, day, amount) => [id, day, 'PagosAlInstanteMT103@lafise.com', 'TRANSFERENCIA ENTRANTE APLICADA EXITOSAMENTE.',
  'Nombre del cliente:\nANA MARIA RUIZ SOTO\nNúmero de cuenta:\n0000\nOrdenante:\n' + SENDER + ' 00000000000\nMonto total:\nDOP ' + (amount || '900.00')];
function book() {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services, now: '2026-12-18' }), cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ BANRESERVAS: true, LAFISE: true })], ['holderName', ME]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const tx = () => mock.ss.getSheetByName('Transactions'), rows = () => h.plain(tx()._rows(15)).filter(r => r[1]);
  const run = (...emails) => { emails.forEach(([id, day, from, subject, body]) => mock.gmail.threads.push(fakeThread('t-' + id, [h.fakeMessage({ subject, from, body, date: h.date(2026, 12, day, 20), id })])));
    h.ctx.runGmailMonitorForDateRange('2026-12-01', '2026-12-18'); return banks(); };
  const banks = () => rows().map(r => r[1]).sort();
  const idOf = id => String((rows().find(r => String(r[12]).split('_')[0] === id) || [])[12]);
  const set = (id, col, v) => tx().getRange(h.plain(tx()._rows(15)).findIndex(r => r[12] === idOf(id)) + 2, col).setValue(v);
  return { h, mock, rows, run, banks, set, idOf };
}

test('your bank notifies the money too: the row is that bank\'s, whichever email comes first, in one run or in two', () => {
  assert.deepEqual(book().run(receipt('r', 10), notice('n', 11)), ['LAFISE']);
  assert.deepEqual(book().run(notice('n', 10), receipt('r', 11)), ['LAFISE']);
  const b = book(); assert.deepEqual(b.run(receipt('r', 10)), ['BANRESERVAS']); b.set('r', 6, 'Restaurants');
  assert.deepEqual(b.run(notice('n', 11)), ['LAFISE']);
  const [row] = b.rows(); assert.deepEqual([row[2], row[3], row[5], row[11]], [SENDER, -900, 'Restaurants', 'Incoming'], 'nothing else of the row');
  const incoming = b.h.plain(b.mock.ss.getSheetByName('Incoming Transfers')._rows(8)).filter(r => r[1]);
  assert.deepEqual(incoming.map(r => [r[1], r[3], r[4]]), [['LAFISE', 'Restaurants', 900]]);
  assert.deepEqual(b.run(), ['LAFISE'], 'read again');
});

test('a bank you set yourself is not changed by the notice', () => {
  const b = book(); b.run(receipt('r', 10)); b.set('r', 2, 'BANESCO');
  assert.deepEqual(b.run(notice('n', 11)), ['BANESCO']);
});

test('the bank of an account, once known, is the one of its next receipts; another account\'s stays as it was', () => {
  const typed = book(); typed.run(receipt('r', 5)); typed.set('r', 2, 'LAFISE');   // your bank never notified: set by hand
  assert.deepEqual(typed.run(receipt('r2', 9, '300000000002')), ['LAFISE', 'LAFISE']);
  assert.deepEqual(typed.run(receipt('r3', 12, '300000000003', '2222')), ['BANRESERVAS', 'LAFISE', 'LAFISE']);
  const told = book(); told.run(receipt('r', 3), notice('n', 3));
  assert.deepEqual(told.run(receipt('r2', 12, '300000000002')), ['LAFISE', 'LAFISE']);
  assert.deepEqual(book().run(receipt('r', 3), notice('n', 3), receipt('r2', 12, '300000000002')), ['LAFISE', 'LAFISE'], 'in one run');
});

test('the latest row says the bank of an account; a row still under BANRESERVAS says nothing', () => {
  const { ctx, plain, date } = book().h, row = (day, bank, ref) => { const r = Array(15).fill(''); r[0] = date(2026, 12, day); r[1] = bank; r[2] = SENDER; r[3] = -day; r[11] = 'Incoming'; r[12] = 'm' + day; r[13] = ref; return r; };
  const known = rows => plain(ctx.buildExistingIndex([[]].concat(rows)).accounts);
  const at = (day, bank) => row(day, bank, 'BANRESERVAS:RCPT:1111:' + day);
  for (const rows of [[at(3, 'BDI'), at(9, 'LAFISE'), at(12, 'BANRESERVAS')], [at(12, 'BANRESERVAS'), at(9, 'LAFISE'), at(3, 'BDI')]]) assert.equal(known(rows)['1111'].bank, 'LAFISE');
  assert.deepEqual(known([at(12, 'BANRESERVAS'), at(4, ''), at(5, 'MANUAL'), row(5, 'LAFISE', 'BANRESERVAS:RCPT:300000000001'), row(6, 'LAFISE', 'LAFISE:IN:1111:6')]), {}, 'nor a receipt saved before this version');
});

test('a second transfer of the same amount is not lost once the receipt is under your bank', () => {
  const { h } = book(), t = (id, bank, day, merchant, txRef) => ({ date: h.date(2026, 12, day), bank, merchant, amount: -900, currency: 'DOP', category: '', description: merchant, subject: 's', timestamp: '', type: 'Incoming', messageId: id, txRef });
  const FROM = 'Transf Recibida Luis Alberto Perez Gomez', receiptRow = () => t('r', 'BANESCO', 10, SENDER, 'BANRESERVAS:RCPT:1111:2');
  const credits = () => [t('c1', 'BANESCO', 11, FROM, 'BANESCO:STMT:20261231:1'), t('c2', 'BANESCO', 12, FROM, 'BANESCO:STMT:20261231:2')];
  const select = (rows, sheet) => { const r = h.plain(h.ctx.selectNewTransactions(rows, h.ctx.buildExistingIndex([[]].concat(sheet.map(h.ctx.transactionToRow))))); return [r.fresh.map(x => x.messageId), r.banks]; };
  assert.deepEqual(select(credits(), [receiptRow()]), [['c2'], {}], 'saved before');
  assert.deepEqual(select([receiptRow()].concat(credits()), []), [['r', 'c2'], {}], 'in the same run');
  assert.deepEqual(select([credits()[0], receiptRow(), t('n', 'BANESCO', 11, 'Transferencia recibida', 'BANESCO:IN:1')], []), [['c1'], {}], 'the statement first');
});

test('a receipt with no account in it (saved before this version) also moves to the bank that notifies it', () => {
  const b = book(); b.run(receipt('r', 10)); b.set('r', 14, 'BANRESERVAS:RCPT:300000000001');
  assert.deepEqual(b.run(notice('n', 11)), ['LAFISE']);
  const none = receipt('r', 10); none[4] = none[4].replace('CuentaAhorro DOP ** - 1111', 'CuentaAhorro');
  assert.deepEqual(book().run(none, notice('n', 11)), ['LAFISE'], 'nor one that never names it, in one run');
});

test('the log says how to set the bank only when it is not known', () => {
  const b = book(), said = (...e) => { b.h.logs.length = 0; b.run(...e); return b.h.logs.filter(l => /name your bank/.test(l)).length; };
  assert.deepEqual([said(receipt('r', 5)), said()], [1, 0]);
  b.set('r', 2, 'LAFISE');
  assert.equal(said(receipt('r2', 9, '300000000002')), 0);
  assert.equal(said(notice('n', 15, '50.00')), 0, 'a bank that notifies its own');
});

test('a receipt split in categories: its parts change of bank with it', () => {
  const b = book(); b.run(receipt('r', 10));
  assert.equal(b.h.ctx.saveSplit(b.idOf('r'), [{ category: 'Restaurants', amount: '500' }, { category: 'Exclude', amount: '400' }]).ok, true);
  assert.deepEqual(b.banks(), ['BANRESERVAS', 'BANRESERVAS', 'BANRESERVAS']);
  assert.deepEqual(b.run(notice('n', 11)), ['LAFISE', 'LAFISE', 'LAFISE']);
});

test('typed by hand with no bank: it does not take the receipt\'s row to MANUAL', () => {
  const b = book(); b.run(receipt('r', 10));
  const s = b.mock.ss.getSheetByName('Incoming Transfers'), at = s.getLastRow() + 1;
  s.getRange(at, 1, 1, 5).setValues([['2026-12-10', '', 'Luis', '', 900]]);
  assert.deepEqual(b.run(), ['BANRESERVAS']);
});

test('the account is read from the receipt with the marks Gmail puts, and is no part of a receipt without it', () => {
  const { h } = book(), ref = body => h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject: 'Recibo de la transacción', from: receipt()[2], body, date: h.date(2026, 12, 10, 20), id: 'm' }), {}, h.ctx.newParseStats())).items[0].txRef;
  assert.equal(ref(RECEIPT), 'BANRESERVAS:RCPT:1111:300000000001');
  assert.equal(ref(RECEIPT.replace('Destino:', '*Destino:*').replace(/(ANA MARIA RUIZ SOTO)/, '*$1*')), 'BANRESERVAS:RCPT:1111:300000000001');
  assert.equal(ref(RECEIPT.replace('CuentaAhorro DOP ** - 1111', 'CuentaAhorro')), 'BANRESERVAS:RCPT:300000000001');
});

test('if the bank cannot be written, the run goes on and says so', () => {
  const b = book(); b.run(receipt('r', 10));
  const s = b.mock.ss.getSheetByName('Transactions'), range = s.getRange.bind(s);
  s.getRange = (...a) => { const r = range(...a); if (a[1] === 2 && a.length === 2) r.setValue = () => { throw new Error('Service error'); }; return r; };
  b.h.logs.length = 0; b.run(notice('n', 11)); assert.ok(b.h.logs.some(l => /bank.*Service error/i.test(l)), b.h.logs.filter(l => /bank/i.test(l)).join('\n'));
});
