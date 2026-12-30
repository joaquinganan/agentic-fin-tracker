'use strict';
// v1.1.200 (reported): the category of a transfer changed or cleared in Transactions came back at the next Recategorize: Bank Transfers
// still had the old one, and any difference was taken for an edit made there.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

const SHOP = 'Shopping & home', COURIER = 'Couriers & shipping', GYM = 'Gym';
const SHEETS = { Transfer: 'Bank Transfers', Incoming: 'Incoming Transfers' };

/** Transactions with one row per [merchant, category, type]; a Custom Rule says MENSAJERO EJEMPLO is a courier. */
function book(rows) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BANESCO":true}'], ['monthlyIncome', 1000], ['incomeCurrency', 'USD']].forEach(r => cfg.appendRow(r));
  const tx = mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const cr = mock.ss.insertSheet('Custom Rules'); cr.appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  cr.appendRow(['user@example.com', COURIER, 'MENSAJERO EJEMPLO', '']);
  tx.getRange(2, 1, rows.length, 15).setValues(rows.map(([merchant, category, type], i) => {
    const x = new Array(15).fill(''); x[0] = h.date(2026, 9, 10 + i); x[1] = 'BANESCO'; x[2] = x[6] = merchant; x[3] = type === 'Incoming' ? -2500 : 2500;
    x[4] = 'DOP'; x[5] = category; x[7] = type === 'Incoming' ? 'Transferencia recibida' : 'Transferencia realizada'; x[9] = 'NO'; x[11] = type; x[12] = 'm-' + i; x[14] = '(none)'; return x;
  }));
  const b = {
    h, mock, tx, run: () => h.ctx.recategorizeAllTransactions('user@example.com'),
    at: (sheet, merchant) => sheet._rows(8).findIndex(r => r[2] === merchant) + 2,
    get: merchant => tx.getRange(b.at(tx, merchant), 6).getValue(), set: (merchant, c) => tx.getRange(b.at(tx, merchant), 6).setValue(c),
    there: type => mock.ss.getSheetByName(SHEETS[type]), shown: (type, merchant) => b.there(type).getRange(b.at(b.there(type), merchant), 4).getValue(),
    // typed in the transfer sheet; `trigger`: false is an edit Google's onEdit did not see
    type: (type, merchant, c, trigger) => { const cell = b.there(type).getRange(b.at(b.there(type), merchant), 4); cell.setValue(c); if (trigger !== false) h.ctx.onEdit({ range: cell }); }
  };
  b.run();
  return b;
}

test('a category cleared in Transactions goes back to the automatic one, not to the old one in Bank Transfers (reported)', () => {
  const b = book([['MENSAJERO EJEMPLO', SHOP, 'Transfer'], ['JUAN EJEMPLO', GYM, 'Transfer']]);
  assert.equal(b.get('MENSAJERO EJEMPLO'), SHOP, 'set by hand: kept');
  b.set('MENSAJERO EJEMPLO', ''); b.run();
  assert.equal(b.get('MENSAJERO EJEMPLO'), COURIER); assert.equal(b.shown('Transfer', 'MENSAJERO EJEMPLO'), COURIER);
  b.set('JUAN EJEMPLO', ''); b.run(); b.run();
  assert.equal(b.get('JUAN EJEMPLO'), '', 'no rule for it: empty, to be categorized'); assert.equal(b.shown('Transfer', 'JUAN EJEMPLO'), '');
});

test('a category changed in Transactions stays, for money sent and received', () => {
  const b = book([['JUAN EJEMPLO', GYM, 'Transfer'], ['LUISA EJEMPLO', GYM, 'Incoming']]);
  [['JUAN EJEMPLO', 'Transfer'], ['LUISA EJEMPLO', 'Incoming']].forEach(([who, type]) => {
    b.set(who, SHOP); b.run(); b.run();
    assert.equal(b.get(who), SHOP, type); assert.equal(b.shown(type, who), SHOP, type);
  });
});

test('a category typed in the transfer sheet still reaches Transactions, with the trigger or without it, and the last edit wins', () => {
  const b = book([['JUAN EJEMPLO', GYM, 'Transfer'], ['LUISA EJEMPLO', GYM, 'Incoming']]);
  [['JUAN EJEMPLO', 'Transfer'], ['LUISA EJEMPLO', 'Incoming']].forEach(([who, type]) => {
    b.type(type, who, SHOP, false); b.run();                    // onEdit did not see it
    assert.equal(b.get(who), SHOP, type);
    b.type(type, who, COURIER); assert.equal(b.get(who), COURIER, 'at once');
    b.set(who, GYM); b.run();                                   // and then changed in Transactions, before any run
    assert.equal(b.get(who), GYM, type + ': the last one'); assert.equal(b.shown(type, who), GYM);
    b.type(type, who, ''); b.run(); assert.equal(b.get(who), '', 'cleared there');
  });
});

test('the sheet as v1.1.199 left it: the first run already keeps what Transactions says, and the column is added hidden, inside the filter', () => {
  const b = book([['MENSAJERO EJEMPLO', SHOP, 'Transfer'], ['LUISA EJEMPLO', GYM, 'Incoming']]);
  ['Transfer', 'Incoming'].forEach(type => {                    // without the new column, and with something of yours in its place
    const sheet = b.there(type); assert.equal(sheet.getRange(1, 9).getValue(), 'Category written');
    sheet.getRange(1, 9, 3, 1).setValues([['My notes'], ['paid in cash'], ['']]); sheet.showColumns(9);
    sheet.getFilter().remove(); sheet.getRange(1, 1, 2000, 8).createFilter();
  });
  b.set('MENSAJERO EJEMPLO', ''); b.set('LUISA EJEMPLO', SHOP); b.run();
  assert.equal(b.get('MENSAJERO EJEMPLO'), COURIER); assert.equal(b.get('LUISA EJEMPLO'), SHOP);
  ['Transfer', 'Incoming'].forEach(type => {
    const sheet = b.there(type), rows = b.h.plain(sheet.getRange(1, 8, 2, 3).getValues());
    assert.deepEqual(rows.map(r => r[1]), ['Category written', type === 'Transfer' ? COURIER : SHOP], type); assert.equal(rows[0][0], 'Id');
    assert.deepEqual(rows.map(r => r[2]), ['My notes', 'paid in cash'], 'yours moves, it is not written over');
    assert.ok(sheet.isColumnHiddenByUser(9) && sheet.isColumnHiddenByUser(8) && !sheet.isColumnHiddenByUser(10));
    assert.ok(sheet.getFilter().getRange().getNumColumns() >= 9, 'sorted from the filter, it goes with its row');
  });
  b.run(); b.run();
  assert.deepEqual(b.h.plain(b.there('Transfer').getRange(1, 8, 1, 4).getValues()[0]), ['Id', 'Category written', 'My notes', ''], 'added once');
});

test('a run cut after writing Transactions, before the transfer sheets: the next one does not bring the old category back', () => {
  const b = book([['MENSAJERO EJEMPLO', SHOP, 'Transfer']]);
  b.set('MENSAJERO EJEMPLO', '');
  const real = b.h.ctx.rebuildDerivedSheets; b.h.ctx.rebuildDerivedSheets = () => { throw new Error('cut'); };
  assert.throws(() => b.run(), /cut/); b.h.ctx.rebuildDerivedSheets = real;
  assert.equal(b.shown('Transfer', 'MENSAJERO EJEMPLO'), SHOP, 'still the old one there');
  b.run(); assert.equal(b.get('MENSAJERO EJEMPLO'), COURIER);
});
