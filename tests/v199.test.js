'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.99: two chains seen in Unclassified. BDI writes H&M as "HYM".
test('HYM (H&M) and Pizzarelli are categorized, and HYM only as a word of its own', () => {
  const { ctx } = load();
  assert.equal(ctx.categorizeTransaction('HYM EJEMPLO MALL SANTO DOMINGO'), 'Shopping & home');
  assert.equal(ctx.categorizeTransaction('PIZZARELLI EJEMPLO MALL SANTO DOMINGO'), 'Restaurants & cafés');
  assert.equal(ctx.categorizeTransaction('RHYMES EJEMPLO'), 'Unclassified');
});
