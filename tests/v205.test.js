'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.105: "Which card for what" built from CARD_PROGRAMS for the cards you set up.
const card = (bank, product, extra) => Object.assign({ bank: bank, product: product }, extra || {});

test('your cards, in the Wizard\'s order: a known program each; an "Other card" with its cashback on everything; the rest named', () => {
  const { ctx, plain } = load();
  const m = plain(ctx.cardMatrix({ cards: [card('BANESCO', 'BANESCO_SUPERCASHBACK'), card('BDI', 'BDI_VISA_CLASICA'),
    card('POPULAR', 'other', { name: 'Ejemplo Card', cashback: 2 }), card('BHD', 'BHD_MIPAIS'), card('QIK', 'other', { name: 'Sin Cashback' })] }));
  // v1.1.108: BDI's Visa has a column (its 15–20% on set days), never the pick
  assert.deepEqual(m.columns.map(c => c.header), ['BANESCO SuperCashBack', 'BDI Visa Clásica', 'POPULAR Ejemplo Card', 'BHD Visa Mi País']);
  const row = k => m.rows.find(r => r.kind === k);
  assert.deepEqual(row('Everything else').cells, ['—', '15–20% on set days and merchants', '2%', 'Stars']);
  assert.equal(row('Everything else').best, 'POPULAR');
  assert.deepEqual(row('Pharmacies').cells, ['—', '15–20% on set days and merchants', '2%', '5%']);
  assert.equal(row('Pharmacies').best, 'BHD');
  assert.ok(m.notes.some(n => /^QIK Sin Cashback: no program in the tracker/.test(n)), m.notes.join('|'));
});

test('at most five columns (v1.1.108), and a note says the others still count; one program listed once', () => {
  const { ctx, plain } = load();
  const m = plain(ctx.cardMatrix({ cards: [card('LAFISE', 'LAFISE_CLASICA'), card('LAFISE', 'LAFISE_VISA_GOLD'), card('BANESCO', 'BANESCO_SUPERCASHBACK'),
    card('BHD', 'BHD_MIPAIS'), card('QIK', 'QIK_MASTERCARD'), card('POPULAR', 'POPULAR_MILEAGEPLUS'), card('BHD', 'BHD_MIPAIS')] }));
  assert.equal(m.columns.length, 5);
  assert.ok(m.notes.some(n => /^Only 5 cards fit here/.test(n)));
  const one = plain(ctx.cardMatrix({ cards: [card('BHD', 'BHD_MIPAIS'), card('BHD', 'BHD_MIPAIS')] }));
  assert.deepEqual(one.columns.map(c => c.label), ['BHD']);
});

test('the pick: the highest rate; with a minimum, the best card without one as the fallback; Stars when nothing pays', () => {
  const { ctx, plain } = load();
  const m = plain(ctx.cardMatrix(null)), row = k => m.rows.find(r => r.kind === k);
  assert.equal(row('Fast food').best, 'LAFISE once the cycle reaches RD$2,000; otherwise BANESCO');
  assert.equal(row('Restaurants').best, 'LAFISE once the cycle reaches RD$5,000; otherwise BHD');
  assert.equal(row('Gas stations').best, 'LAFISE (pays nothing below RD$5,000)');
  assert.equal(row('Electricity, water, public services').cells[0], '— (excluded)');
  assert.equal(row('Everything else').best, 'BHD (Stars — value not in the terms shared)');
  assert.ok(!row('Amazon') && !row('Laundries'), 'only the Gold pays them');
  // both LAFISE cards pay restaurants from a minimum: no card without one to fall back on
  const lafise = plain(ctx.cardMatrix({ cards: [card('LAFISE', 'LAFISE_CLASICA'), card('LAFISE', 'LAFISE_VISA_GOLD')] }));
  assert.equal(lafise.rows.find(r => r.kind === 'Restaurants').best, 'LAFISE Visa Gold (pays nothing below RD$3,000)', 'the lower minimum first');
});

test('the summaries and the table read the same terms: a program\'s rule with a category is what the cycle progress counts', () => {
  const { ctx, plain } = load();
  const rules = plain(ctx.cardRules({ bank: 'LAFISE', product: 'LAFISE_CLASICA' }));
  assert.ok(!rules.some(r => r.excluded), 'an excluded kind is not a rule to compute with');
  assert.deepEqual(rules.filter(r => r.categories || r.merchants).map(r => r.label).slice(0, 3), ['Restaurants', 'Gas stations', 'Telecommunications']);
});
