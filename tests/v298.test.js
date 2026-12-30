'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.198: three kinds of shop left in Unclassified.
test('a dessert shop, a computer store and a gift-wrap store are categorized, and only by their own names', () => {
  const of = load().ctx.categorizeTransaction;
  for (const name of ['EJEMPLO SWEETSHOP', 'EJEMPLO SWEET SHOP SANTO DOMINGO']) assert.equal(of(name), 'Restaurants & cafés', name);
  for (const name of ['PORTATIL SHOP RD', 'PORTATILSHOP EJEMPLO', 'VALS PAPER', 'VALS PAPER EJEMPLO']) assert.equal(of(name), 'Shopping & home', name);
  for (const name of ['SWEET EJEMPLO', 'EJEMPLO SHOP', 'PORTATIL EJEMPLO', 'PAPER EJEMPLO', 'VALS EJEMPLO']) assert.equal(of(name), 'Unclassified', name);
  assert.equal(of('EJEMPLO PET SHOP'), 'Pets');
});
