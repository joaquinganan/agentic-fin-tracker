'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.192 (found in a real 6 AM log): Banreservas' app emails the same receipt to who sends the money and to who receives it. It
// was always read as money sent. With your name (Setup Wizard) the tracker knows which one you are. All the data here is invented.
const ME = 'Ana Maria Ruiz Soto', SENDER = 'LUIS ALBERTO PEREZ GOMEZ';
const APP = '<NotificacionesTuBancoApp@banreservas.com>', RECEIPT = fixture('banreservas_recibo_al_beneficiario');
const SENT = fixture('banreservas_transferencia_tercero');   // MARIA ELENA GOMEZ → JUAN PEREZ

/** A sheet of someone who tracks these banks. name: the one saved in the Setup Wizard (none: a setup from before). */
function book(name, banks) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services, now: '2026-12-18' });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify(banks || { BANRESERVAS: true, LAFISE: true })]].concat(name === undefined ? [] : [['holderName', name]]).forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  return { h, mock };
}
const read = (h, body) => h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject: 'Recibo de la transacción', from: APP, body, date: h.date(2026, 12, 10, 20), id: 'm' }),
  {}, h.ctx.newParseStats()));
const row = t => [t.type, t.amount, t.merchant, t.category];

/** Emails: [id, day, from, subject, body]. A run over December, and what is saved. */
const lafiseNotice = (sender, amount) => 'Nombre del cliente:\nANA MARIA RUIZ SOTO\nNúmero de cuenta:\n0000\nOrdenante:\n' + sender + ' 00000000000\nMonto total:\nDOP ' + amount;
const PAI = ['PagosAlInstanteMT103@lafise.com', 'TRANSFERENCIA ENTRANTE APLICADA EXITOSAMENTE.'];
const receiptOn = (id, day, body) => [id, day, APP, 'Recibo de la transacción', body || RECEIPT];
const noticeOn = (id, day, sender, amount) => [id, day].concat(PAI, lafiseNotice(sender || SENDER, amount || '900.00'));
function run({ h, mock }, emails) {
  emails.forEach(([id, day, from, subject, body]) => mock.gmail.threads.push(fakeThread('t-' + id,
    [h.fakeMessage({ subject, from, body, date: h.date(2026, 12, day, 20), id })])));
  h.ctx.runGmailMonitorForDateRange('2026-12-01', '2026-12-18');
  return saved(h, mock);
}
const saved = (h, mock) => h.plain(mock.ss.getSheetByName('Transactions')._rows(15)).filter(r => r[1]).map(r => [r[1], r[11], r[3], r[2]]);
const FROM_RECEIPT = ['BANRESERVAS', 'Incoming', -900, SENDER], FROM_LAFISE = ['LAFISE', 'Incoming', -900, SENDER];

test('the receipt of money you received: received, from who sent it; the tax is the sender\'s', () => {
  const { h } = book(ME);
  const r = read(h, RECEIPT);
  assert.deepEqual([r.status, r.items.map(row)], ['ok', [['Incoming', -900, SENDER, '']]]);
});

test('the receipt of money you sent is still sent, with its tax, also when the tax has no currency', () => {
  const { h } = book('Maria Elena Gomez');
  assert.deepEqual(read(h, SENT).items.map(row), [['Transfer', 750, 'JUAN PEREZ', ''], ['Transfer', 1.13, 'Banreservas: impuesto y comisión de transferencia', 'Bank fees & taxes']]);
  const other = book('Luis Alberto Perez Gomez');
  assert.deepEqual(read(other.h, RECEIPT).items.map(row), [['Transfer', 900, 'ANA MARIA RUIZ SOTO', ''],
    ['Transfer', 1.8, 'Banreservas: impuesto y comisión de transferencia', 'Bank fees & taxes']]);
});

test('without your name (a setup from before) nothing changes; a loan payment never needs it', () => {
  for (const name of [undefined, '']) {
    const { h } = book(name);
    assert.deepEqual(read(h, SENT).items.map(x => x.type), ['Transfer', 'Transfer']);
    assert.deepEqual(read(h, RECEIPT).items.map(row)[0], ['Transfer', 900, 'ANA MARIA RUIZ SOTO', '']);
  }
  assert.equal(read(book(ME).h, fixture('banreservas_pago_prestamo')).items[0].category, 'Loan payments');
});

test('a receipt that names neither: Unrecognized with the reason, never a guess', () => {
  const r = read(book('Rosa Elena Marte Cruz').h, RECEIPT);
  assert.deepEqual([r.status, r.items], ['failed', []]);
  assert.match(r.reason, /Setup Wizard/);
});

test('between your own accounts: Exclude, with your name saved or not, and Recategorize keeps it', () => {
  const own = RECEIPT.replace(SENDER, 'ANA MARIA RUIZ SOTO');
  for (const name of [undefined, ME]) assert.deepEqual(read(book(name).h, own).items.map(x => [x.type, x.category])[0], ['Transfer', 'Exclude']);
  const b = book(ME);
  run(b, [receiptOn('own', 10, own)]);
  b.h.ctx.recategorizeAllTransactions('user@example.com');
  assert.deepEqual(b.h.plain(b.mock.ss.getSheetByName('Transactions')._rows(15)).filter(r => r[3] === 900).map(r => [r[11], r[5]]), [['Transfer', 'Exclude']]);
});

test('a run: in Incoming Transfers, not in Bank Transfers, and Recategorize leaves it there', () => {
  const b = book(ME);
  assert.deepEqual(run(b, [receiptOn('r', 10)]), [FROM_RECEIPT]);
  b.h.ctx.recategorizeAllTransactions('user@example.com');
  assert.deepEqual(saved(b.h, b.mock), [FROM_RECEIPT]);
  const rows = name => b.h.plain(b.mock.ss.getSheetByName(name)._rows(8)).filter(r => r[1]).map(r => [r[2], r[4]]);
  assert.deepEqual([rows('Incoming Transfers'), rows('Bank Transfers')], [[[SENDER, 900]], []]);
});

test('your bank notifies the same money: saved once, whichever comes first, in one run or in two', () => {
  assert.equal(run(book(ME), [receiptOn('r', 10), noticeOn('n', 11)]).length, 1);
  const receiptFirst = book(ME);
  assert.deepEqual(run(receiptFirst, [receiptOn('r', 10)]), [FROM_RECEIPT]);
  assert.deepEqual(run(receiptFirst, [noticeOn('n', 11)]), [FROM_LAFISE], 'v1.1.195: the same row, under the bank where the money arrived (it stayed under the sender\'s)');
  const noticeFirst = book(ME);
  assert.deepEqual(run(noticeFirst, [noticeOn('n', 10)]), [FROM_LAFISE]);
  assert.deepEqual(run(noticeFirst, [receiptOn('r', 11)]), [FROM_LAFISE]);
  assert.deepEqual(run(noticeFirst, []), [FROM_LAFISE], 'read again');
});

test('two transfers of the same amount, each with both emails: two', () => {
  const second = RECEIPT.replace('300000000001', '300000000002');
  assert.equal(run(book(ME), [receiptOn('r1', 10), noticeOn('n1', 10), receiptOn('r2', 11, second), noticeOn('n2', 11)]).length, 2);
});

test('only receipts, only notices, or one receipt for two transfers: nothing is lost', () => {
  const second = RECEIPT.replace('300000000001', '300000000002');
  assert.equal(run(book(ME), [receiptOn('r1', 10), receiptOn('r2', 10, second)]).length, 2);
  assert.equal(run(book(ME), [noticeOn('n1', 10), noticeOn('n2', 10)]).length, 2);
  assert.equal(run(book(ME), [receiptOn('r1', 10), noticeOn('n1', 10), noticeOn('n2', 11)]).length, 2);
});

test('one transfer in the receipt, your bank\'s notice and its statement: saved once, in one run or in several', () => {
  const { h } = book(ME);
  const t = (id, bank, day, merchant, txRef) => ({ date: h.date(2026, 12, day), bank, merchant, amount: -900, currency: 'DOP', category: '', description: merchant, subject: 's',
    timestamp: '', type: 'Incoming', messageId: id, txRef });
  const receipt = t('r', 'BANRESERVAS', 10, SENDER, 'BANRESERVAS:RCPT:1'), notice = t('n', 'BANESCO', 11, 'Transferencia recibida', 'BANESCO:IN:1'),
    credit = t('c', 'BANESCO', 11, 'Transf Recibida Luis Alberto Perez Gomez', 'BANESCO:STMT:20261231:1');
  for (const order of [[receipt, notice, credit], [notice, credit, receipt], [credit, receipt, notice], [receipt, credit, notice]]) {
    assert.deepEqual(h.plain(h.ctx.selectNewTransactions(order, h.ctx.buildExistingIndex([[]]))).fresh.map(x => x.messageId), [order[0].messageId]);
    const sheet = [[]];
    order.forEach(x => h.ctx.selectNewTransactions([x], h.ctx.buildExistingIndex(sheet)).fresh.forEach(f => sheet.push(h.ctx.transactionToRow(f))));
    assert.deepEqual(sheet.slice(1).map(r => r[12]), [order[0].messageId]);
  }
});

test('not the same money: another sender, another amount, your own transfer, or too many days apart', () => {
  for (const [notice, why] of [[noticeOn('n', 11, 'PEDRO JOSE DIAZ'), 'sender'], [noticeOn('n', 11, SENDER, '901.00'), 'amount'],
    [noticeOn('n', 11, 'ANA MARIA RUIZ SOTO'), 'own'], [noticeOn('n', 17), 'days']]) {
    assert.equal(run(book(ME), [receiptOn('r', 10), notice]).length, 2, why);
  }
});

test('typed by hand before the receipt is read: the row you typed stays, alone, with its category', () => {
  for (const [name, count] of [['Luis', 1], ['Luis Perez', 1], ['', 1], ['Pedro', 2]]) {
    const b = book(ME);
    run(b, [noticeOn('other', 2, 'PEDRO JOSE DIAZ', '50.00')]);   // the sheets exist
    const inc = b.mock.ss.getSheetByName('Incoming Transfers');
    inc.getRange(inc.getLastRow() + 1, 1, 1, 6).setValues([['2026-12-11', 'LAFISE', name, 'Restaurants', 900, 'DOP']]);
    b.h.ctx.recategorizeAllTransactions('user@example.com');
    run(b, [receiptOn('r', 10)]);
    const rows = b.h.plain(b.mock.ss.getSheetByName('Transactions')._rows(15)).filter(r => r[3] === -900);
    assert.equal(rows.length, count, name || '(no name)');
    assert.ok(rows.some(r => r[5] === 'Restaurants'));
  }
});

test('how each bank names the sender, or doesn\'t', () => {
  const { h } = book(ME), same = n => h.ctx.namesTheSender(n, SENDER);
  for (const n of [SENDER, 'Luis Alberto Perez G', 'LBTR LUIS ALBERTO PEREZ', 'Luis (Parte de la cena)', 'Transferencia recibida', 'Transferencia recibida desde BANCO DE RESERVAS',
    'Pago al Instante desde Banreservas', 'Incoming transfer', 'Interbank transfer received', 'LAFISE deposit (cena)', 'Added by hand']) assert.equal(same(n), true, n);
  for (const n of ['LUIS MANUEL PEREZ GOMEZ', 'ALBERTO GOMEZ RUIZ', 'ANA MARIA RUIZ SOTO', 'Transferencia recibida desde BANCO POPULAR', 'Depósito en oficina: ROSA MARTE', '']) assert.equal(same(n), false, n);
});

const wizard = (name, banks) => ({ email: 'user@example.com', holderName: name, incomeCurrency: 'DOP', monthlyIncome: 80000, deductionMode: 'manual', deductions: {},
  banksToTrack: banks || { BANRESERVAS: true }, cards: [], notify: { enabled: false } });

test('Setup Wizard: your name is saved, shown again, and used at once; one word is not enough', () => {
  const { h, mock } = book();
  assert.equal(read(h, RECEIPT).items[0].type, 'Transfer');
  assert.match(h.ctx.saveSetupConfig(wizard('Ana')).message, /full name/);
  assert.equal(h.ctx.saveSetupConfig(wizard('  Ana Maria   Ruiz Soto ')).ok, true);
  assert.equal(h.ctx.getConfig().holderName, ME);
  assert.equal(read(h, RECEIPT).items[0].type, 'Incoming');
  h.ctx.openSetupWizard();
  const html = mock.ui.dialogs.pop().html;
  assert.equal(JSON.parse(html.match(/const EXISTING = (\{.*\});/)[1]).holderName, ME);
  assert.match(html, /id="holderName"/);
  assert.match(html, /setVal\('holderName', EXISTING\.holderName\)/);
  assert.match(html, /holderName: el\('holderName'\)\.value\.trim\(\)/);
  assert.equal(h.ctx.saveSetupConfig(wizard('')).ok, true, 'it is optional');
  assert.equal(h.ctx.getConfig().holderName, '');
  h.ctx.saveSetupConfig(wizard('=Ana Maria Ruiz'));
  assert.equal(h.ctx.getConfig().holderName, 'Ana Maria Ruiz', 'never a formula');
});

test('📘 Start here asks for it only to who tracks Banreservas and has not given it', () => {
  const step = (name, banks) => { const { h } = book(name, banks); return h.plain(h.ctx.startHereStatus()).steps.find(s => s.id === 'holderName'); };
  assert.deepEqual([step(undefined).status, step(undefined).action.fn], ['todo', 'openSetupWizard']);
  assert.equal(step(ME), undefined);
  assert.equal(step(undefined, { LAFISE: true, BANRESERVAS: false }), undefined);
});

// ---------- Rows typed by hand in the transfer sheets (reported: one was gone after Recategorize)
/** A saved transfer in each sheet, and the last free row to type in. */
function typing(sheetName) {
  const b = book(ME), { h, mock } = b, tx = mock.ss.getSheetByName('Transactions'), incoming = sheetName === 'Incoming Transfers';
  [['a1', 8, 'ROSA MARTE', 4000], ['a2', 5, 'PEDRO DIAZ', 70]].forEach(([id, day, merchant, amount]) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(2026, 12, day), bank: 'LAFISE', merchant,
    amount: incoming ? -amount : amount, currency: 'DOP', category: 'Exclude', description: merchant, subject: 's', timestamp: '', type: incoming ? 'Incoming' : 'Transfer', messageId: id,
    autoCategory: h.get('AUTO_NONE') })));   // its category, set by hand
  h.ctx.recategorizeAllTransactions('user@example.com');
  const sheet = mock.ss.getSheetByName(sheetName), rows = () => h.plain(sheet._rows(8)).filter(r => r[1]).map(r => [r[2], r[3], r[4]]);
  return Object.assign(b, { sheet, rows, next: () => sheet.getLastRow() + 1, update: () => h.ctx.recategorizeAllTransactions('user@example.com'),
    ids: () => h.plain(sheet._rows(8)).map(r => r[7]).filter(Boolean) });
}
const SAVED = [['ROSA MARTE', 'Exclude', 4000], ['PEDRO DIAZ', 'Exclude', 70]];

test('a row copied from another and edited is saved, in both sheets, once, with an Id of its own; the original stays', () => {
  for (const name of ['Incoming Transfers', 'Bank Transfers']) {
    for (const edited of [['2026-12-09', 'LAFISE', 'LUIS PEREZ', 'Restaurants', 900], ['2026-12-08', 'LAFISE', 'ROSA MARTE', 'Restaurants', 900], ['2026-12-09', 'LAFISE', 'ROSA MARTE', 'Restaurants', 4000]]) {
      const b = typing(name);
      b.sheet.getRange(b.next(), 1, 1, 8).setValues([edited.concat(['DOP', 's', 'a1'])]);
      b.update(); b.update();
      assert.deepEqual(b.rows().sort(), SAVED.concat([edited.slice(2)]).sort(), name);
      assert.equal(new Set(b.ids()).size, 3);
    }
  }
});

test('a row pasted whole loses the Id it was copied with at once: its category is its own; a row moved keeps it', () => {
  const b = typing('Incoming Transfers'), tx = b.mock.ss.getSheetByName('Transactions'), at = b.next();
  const category = () => b.h.plain(tx._rows(15)).find(r => r[12] === 'a1')[5];
  b.sheet.getRange(at, 1, 1, 8).setValues([[b.h.date(2026, 12, 8), 'LAFISE', 'ROSA MARTE', 'Exclude', 4000, 'DOP', 's', 'a1']]);
  b.h.ctx.onEdit({ range: b.sheet.getRange(at, 1, 1, 8) });
  assert.deepEqual(b.ids(), ['a1', 'a2']);
  b.sheet.getRange(at, 4).setValue('Restaurants');
  b.h.ctx.onEdit({ range: b.sheet.getRange(at, 4) });
  assert.equal(category(), 'Exclude', 'the original keeps its category');
  b.sheet.getRange(at, 5).setValue(900);
  b.update();
  assert.deepEqual(b.rows().sort(), SAVED.concat([['ROSA MARTE', 'Restaurants', 900]]).sort());
  const moved = b.next(), row = b.sheet.getRange(2, 1, 1, 8).getValues();
  b.sheet.getRange(moved, 1, 1, 8).setValues(row); b.sheet.getRange(2, 1, 1, 8).clearContent();
  const before = b.ids().length;
  b.h.ctx.onEdit({ range: b.sheet.getRange(moved, 1, 1, 8) });
  assert.equal(b.ids().length, before);
});

test('a row pasted with another category does not give it to the original', () => {
  const b = typing('Incoming Transfers'), at = b.next();
  b.sheet.getRange(at, 1, 1, 8).setValues([['2026-12-09', 'LAFISE', 'LUIS PEREZ', 'Restaurants', 900, 'DOP', 's', 'a1']]);
  b.h.ctx.onEdit({ range: b.sheet.getRange(at, 1, 1, 8) });
  assert.equal(b.h.plain(b.mock.ss.getSheetByName('Transactions')._rows(15)).find(r => r[12] === 'a1')[5], 'Exclude');
});

test('copied from a row saved without a date: only the copy is new, and the original is not reported', () => {
  const b = typing('Incoming Transfers'), tx = b.mock.ss.getSheetByName('Transactions');
  tx.getRange(b.h.plain(tx._rows(15)).findIndex(r => r[12] === 'a1') + 2, 1).setValue('');
  b.update();
  b.sheet.getRange(b.next(), 1, 1, 8).setValues([['2026-12-09', 'LAFISE', 'LUIS PEREZ', 'Restaurants', 900, 'DOP', 's', 'a1']]);
  b.update();
  assert.deepEqual(b.rows().sort(), SAVED.concat([['LUIS PEREZ', 'Restaurants', 900]]).sort());
  const unread = b.mock.ss.getSheetByName('Unrecognized');
  assert.equal(unread ? b.h.plain(unread._rows(10)).filter(r => r[1]).length : 0, 0);
});

test('a row copied and left as it was is not a second transfer, nor is one corrected in Transactions', () => {
  const b = typing('Incoming Transfers');
  b.sheet.getRange(b.next(), 1, 1, 8).setValues([[b.h.date(2026, 12, 8), 'LAFISE', 'ROSA MARTE', 'Exclude', 4000, 'DOP', 's', 'a1']]);
  b.update();
  assert.deepEqual(b.rows(), SAVED);
  const tx = b.mock.ss.getSheetByName('Transactions'), at = b.h.plain(tx._rows(15)).findIndex(r => r[12] === 'a1') + 2;
  tx.getRange(at, 4).setValue(-4500);
  b.update();
  assert.deepEqual(b.rows(), [['ROSA MARTE', 'Exclude', 4500], SAVED[1]]);
});

test('typed over a saved row: said at once; its Category, an empty row or a row pasted whole say nothing', () => {
  const b = typing('Incoming Transfers'), toasts = b.mock.ss.toasts;
  const edit = (row, col, cols) => { const before = toasts.length; b.h.ctx.onEdit({ range: b.sheet.getRange(row, col, 1, cols || 1) }); return toasts.slice(before).map(x => JSON.stringify(x)).join(); };
  for (const [col, cols] of [[5], [1], [3], [1, 6]]) assert.match(edit(2, col, cols), /empty row/, col + '×' + cols);
  assert.equal(edit(2, 4), '');
  assert.equal(edit(b.next(), 1, 6), '');
  assert.equal(edit(2, 1, 8), '');
});

test('a day that does not exist goes to Unrecognized with what was typed, never to another date', () => {
  const b = typing('Incoming Transfers');
  b.sheet.getRange(b.next(), 1, 1, 6).setValues([['12/22/2026', 'LAFISE', 'LUIS PEREZ', 'Restaurants', 900, 'DOP']]);
  b.update();
  assert.deepEqual(b.rows(), SAVED);
  assert.match(JSON.stringify(b.h.plain(b.mock.ss.getSheetByName('Unrecognized')._rows(10))), /LUIS PEREZ/);
});
