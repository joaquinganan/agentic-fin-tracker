'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.199 (asked): a category set by hand stayed in its row, and the next purchase in the same store was Unclassified again. Invented stores.
const NONE = 'Unclassified', FOOD = 'Restaurants & cafés', SHOP = 'Shopping & home';
function book(rows, rules) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services }), S = h.ctx;
  mock.ss.insertSheet('Transactions'); S.initializeTransactionsSheet();
  const cr = mock.ss.insertSheet('Custom Rules'); cr.appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  (rules || []).forEach(r => cr.appendRow(['user@example.com', r[0], r[1], '']));
  const sheet = mock.ss.getSheetByName('Transactions'); let day = 28;
  // as the tracker saves it: its category, and the same one in the hidden Auto Category
  const buy = (id, merchant, o = {}) => { const x = new Array(15).fill(''); Object.assign(x, { 0: h.date(2026, 11, day--), 1: 'BANESCO', 2: merchant, 3: 100, 4: 'DOP', 5: o.category || NONE, 6: o.description || merchant,
    7: 'Consumo', 9: 'NO', 10: 'NO', 11: o.type || 'Transaction', 12: id, 14: o.auto || o.category || NONE }); sheet.getRange(sheet.getLastRow() + 1, 1, 1, 15).setValues([x]); };
  rows.forEach(r => buy(...r));
  const at = id => sheet._rows(15).findIndex(r => r[12] === id) + 2;
  const run = () => { h.logs.length = 0; S.recategorizeAllTransactions('user@example.com'); return Object.fromEntries(sheet._rows(15).map(r => [r[12], r[5]])); };
  return { h, S, buy, run, set: (id, category) => sheet.getRange(at(id), 6).setValue(category), said: re => h.logs.filter(l => re.test(l)) };
}

test('asked: the category you set on a store the tracker does not know is the one of its other purchases, past and new', () => {
  const b = book([['old', 'ZUMBADO EJEMPLO'], ['one', 'ZUMBADO EJEMPLO'], ['other', 'QUILOMBO EJEMPLO']]);
  assert.deepEqual(b.run(), { old: NONE, one: NONE, other: NONE });
  b.set('one', FOOD);
  assert.deepEqual(b.run(), { old: FOOD, one: FOOD, other: NONE });
  assert.equal(b.said(/🧠.*1 store.*1 purchase/).length, 1);
  b.buy('new', 'ZUMBADO EJEMPLO SANTO DOMINGO DOM');
  for (let k = 0; k < 3; k++) assert.deepEqual(b.run(), { old: FOOD, one: FOOD, other: NONE, new: FOOD }, 'run ' + k);
  assert.equal(b.said(/🧠.*0 purchase/).length, 1, 'nothing left to change');
});

test('corrected where you set it, the others follow; cleared, they go back', () => {
  const b = book([['a', 'ZUMBADO EJEMPLO'], ['b', 'ZUMBADO EJEMPLO']]);
  b.set('a', FOOD); b.run(); b.set('a', SHOP); assert.deepEqual(b.run(), { a: SHOP, b: SHOP });
  b.set('a', ''); assert.deepEqual(b.run(), { a: NONE, b: NONE });
});

test('two categories by hand for one store: it does not guess, and says so', () => {
  const b = book([['a', 'ZUMBADO EJEMPLO'], ['b', 'ZUMBADO EJEMPLO'], ['c', 'ZUMBADO EJEMPLO']]);
  b.set('a', FOOD); b.set('b', SHOP);
  assert.deepEqual(b.run(), { a: FOOD, b: SHOP, c: NONE }); assert.match(b.said(/🧠/).join(), /ZUMBADO EJEMPLO/);
  b.set('b', FOOD.toLowerCase()); assert.equal(b.run().c, FOOD, 'the same one in other capitals is the same');
});

test('one purchase apart stays apart: Exclude and the like teach nothing, and Unclassified by hand is kept', () => {
  const b = book([['a', 'ZUMBADO EJEMPLO'], ['b', 'ZUMBADO EJEMPLO'], ['c', 'ZUMBADO EJEMPLO']]);
  b.set('a', 'Exclude'); assert.deepEqual(b.run(), { a: 'Exclude', b: NONE, c: NONE });
  b.set('b', FOOD); assert.deepEqual(b.run(), { a: 'Exclude', b: FOOD, c: FOOD });
  b.set('c', NONE); for (let k = 0; k < 3; k++) assert.deepEqual(b.run(), { a: 'Exclude', b: FOOD, c: NONE }, 'run ' + k);
  for (const own of ['Split', 'Investments & savings']) { b.set('b', own); assert.equal(b.run().c, NONE, own); }
});

test('only where the tracker does not know: a known store and a Custom Rule keep theirs', () => {
  const b = book([['j1', 'JUMBO EJEMPLO', { category: 'Groceries' }], ['j2', 'JUMBO EJEMPLO', { category: 'Groceries' }], ['r1', 'ZUMBADO REGLA', { category: SHOP }], ['r2', 'ZUMBADO REGLA', { category: SHOP }]], [[SHOP, 'ZUMBADO REGLA']]);
  b.set('j1', SHOP); b.set('r1', FOOD);
  assert.deepEqual(b.run(), { j1: SHOP, j2: 'Groceries', r1: FOOD, r2: SHOP });
});

test('what is not a store teaches nothing: no merchant, an unread one, a reversal, a transfer, a part of a split', () => {
  const { S } = book([]);
  const rows = [['Unknown Merchant'], [load().get('GARBLED_PLACEHOLDER')], [load().get('REVERSAL_UNMATCHED')], ['JUAN EJEMPLO', { type: 'Transfer', auto: '(none)' }], ['↳ ZUMBADO PARTE']];
  rows.forEach(([name, o], k) => {
    const id = n => (name[0] === '↳' ? 'split:m' + n + ':1' : 'm' + n), b = book([[id(1), name, o], [id(2), name, o]]);
    b.set(id(1), FOOD); if (o) b.set(id(2), '');
    assert.notEqual(b.run()[id(2)], FOOD, name);
  });
  // a transfer is to a person, whatever its category (a Custom Rule can say Unclassified)
  const one = new Array(15).fill(''); one[6] = 'JUAN EJEMPLO';
  assert.deepEqual(['Transfer', 'Transaction'].map(type => S.unknownStore(one, { type, category: NONE })), ['', 'JUAN EJEMPLO']);
  const p = book([['whole', 'ZUMBADO EJEMPLO'], ['split:whole:1', 'ZUMBADO EJEMPLO']]);
  p.set('whole', FOOD); assert.equal(p.run()['split:whole:1'], NONE, 'nor does a part learn');
});

test('the same store, as each bank writes it; never two stores in one', () => {
  const key = load().ctx.storeKey, same = (...names) => assert.equal(new Set(names.map(key)).size, 1, names.map(key).join(' | '));
  same('Zumbado Ejemplo', 'ZUMBADO EJEMPLO SANTO DOMINGO', 'ZUMBADO  EJEMPLO SANTO DOMINGO DOM', 'ZUMBADO EJEMPLO SANTO DOMINGODODOM', 'ZUMBADO EJEMPLO SANTO DOMINGODO', 'ZUMBADO EJEMPLO DISTRITO NACI DOM', 'Zumbado Ejemplo Distrito Nacisddom', 'Zumbado Ejemplo, Santo Domingo, Rep', 'Zumbado Ejemplo Santo Domingo de Guzm', 'ZUMBADO EJEMPLO DOM');
  same('QUILOMBÓ EJEMPLO', 'QUILOMBO EJEMPLO SANTIAGO'); same('ZUMBADO*EJEMPLO', 'ZUMBADO * EJEMPLO');
  same('ZUMBADO', 'ZUMBADO SANTO DOMINGO DOM');
  for (const [a, b] of [['HOTEL SANTO DOMINGO', 'HOTEL'], ['HOTEL SANTO DOMINGO', 'HOTEL SANTIAGO'], ['ZUMBADO UNO', 'ZUMBADO DOS'], ['ZUMBADO 1', 'ZUMBADO 2'], ['EJEMPLO SUPER', 'EJEMPLO'], ['TIENDA RD', 'TIENDA']]) assert.notEqual(key(a), key(b), a + ' / ' + b);
  assert.equal(key('SANTO DOMINGO DOM'), 'SANTO DOMINGO'); assert.equal(key(''), '');
});

test('a name the bank cut down to what any company has teaches nothing (seen in real rows)', () => {
  for (const name of ['INVERSIONES', 'OPERADORA DE', 'GRUPO', 'COMERCIALIZADORA EL', 'SERVICIOS SRL', 'PUNTA CANA', 'SANTO DOMINGO DOM', 'INVERSIONES SANTO DOMINGO DOM']) {
    const b = book([['a', name], ['b', name]]); b.set('a', FOOD); assert.deepEqual(b.run(), { a: FOOD, b: NONE }, name);
  }
  for (const name of ['OPERADORA DE ZUMBA', 'INVERSIONES ZB QM', 'D QUILOMBO', 'ZBQ']) {
    const b = book([['a', name], ['b', name]]); b.set('a', FOOD); assert.deepEqual(b.run(), { a: FOOD, b: FOOD }, name);
  }
});
