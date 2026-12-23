'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./harness');

// v1.1.183 (requested): LAFISE Clásica pays 10% at couriers, but its rule had neither a category nor a merchant, so no purchase
// ever counted. "Couriers & shipping" is a category of its own: one set by hand counts too. Merchants and amounts invented.
const CAT = 'Couriers & shipping';

test('couriers are recognized by the generic word and by their public names', () => {
  const c = load().ctx.categorizeTransaction;
  for (const m of ['EJEMPLO COURIER SRL', 'EPS SANTO DOMINGO DOM', 'BM CARGO NACO', 'BMCARGO', 'AEROPAQ PLAZA LAMA', 'DOMEX', 'VIMENPAQ',
    'JETPACK', 'MAIL BOXES ETC', 'DHL EXPRESS', 'FEDEX DELIVERY', 'UPS 0001', 'CPS SANTIAGO']) assert.equal(c(m), CAT, m);
});

test('a bank charge is not a courier, nor is a longer word with a short name inside', () => {
  const c = load().ctx.categorizeTransaction;
  assert.equal(c('CARGO POR MORA'), 'Bank fees & taxes');
  assert.equal(c('CARGO ANUAL TARJETA'), 'Bank fees & taxes');
  for (const m of ['RECARGO EJEMPLO', 'PEPSI EJEMPLO', 'GROUPS EJEMPLO', 'STEPS EJEMPLO']) assert.notEqual(c(m), CAT, m);
  assert.equal(c('UBER EATS'), 'Delivery');
  assert.equal(c('PEDIDOSYA'), 'Delivery');
});

test('LAFISE Clásica: a courier purchase earns its 10%, also one categorized by hand', () => {
  const h = load();
  const card = { bank: 'LAFISE', name: 'Clásica', product: 'LAFISE_CLASICA' };
  const rule = (merchant, category) => h.plain(h.ctx.bestCardRule(card, { merchant, category, amount: 1500, type: 'Transaction' }));
  for (const m of ['AEROPAQ', 'PAQUETES EJEMPLO']) {
    const r = rule(m, CAT);
    assert.ok(r, m);
    assert.deepEqual([r.kind, r.rate, r.min, r.cap], ['Couriers', 0.10, 1000, 500]);
  }
  assert.equal(rule('TIENDA EJEMPLO', 'Shopping & home'), null);
});

test('"Which card for what" names the category', () => {
  const kinds = load().get('SPENDING_KINDS');
  assert.equal(kinds.find(k => k[0] === 'Couriers')[2], CAT);
});

test('every category a card program or a kind of spending names exists', () => {
  const h = load(), cats = h.plain(h.get('DEFAULT_CATEGORIES')), programs = h.plain(h.get('CARD_PROGRAMS'));
  for (const p of Object.keys(programs)) for (const r of programs[p].rules) for (const c of r.categories || []) {
    assert.ok(c === '*' || cats[c], p + ': ' + c);
  }
  for (const k of h.plain(h.get('SPENDING_KINDS'))) assert.ok(k[2] === 'the rest' || cats[k[2]], k[0]);
});

test('two courier payments alike in two months are not a recurring charge', () => {
  const h = load();
  const rows = ['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05'].map(day => ({ day, bank: 'LAFISE', merchant: 'AEROPAQ', category: CAT, amount: 1000, type: 'Transaction' }));
  assert.deepEqual(h.plain(h.ctx.recurringCharges(rows, '2026-11')), []);
});

test('the BDI couriers promotion of the shared list covers couriers whose name does not say so', () => {
  const h = load();
  const list = h.ctx.parsePromotionJson(fs.readFileSync(path.join(__dirname, 'fixtures', 'promotions_2026-12.json'), 'utf8'));
  const promo = list.promotions.find(p => p.id === 'bdi-couriers-wed-2026');
  assert.ok(promo);   // v1.1.189: in a copy of the list that does not change
  for (const m of ['EPS SANTO DOMINGO', 'AEROPAQ', 'DOMEX']) assert.ok(h.ctx.promoCovers(promo, { merchant: m, category: CAT, type: 'Transaction' }), m);
});
