'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.107: POPULAR Mastercard MileagePlus in the card catalog (public terms: 1 MileagePlus mile per US$1, 2,000 on first use).
test('the MileagePlus card: in the catalog, offered by the Wizard for POPULAR, miles and no cashback', () => {
  const { ctx, get, plain } = load();
  const p = plain(get('CARD_PRODUCTS')).POPULAR_MILEAGEPLUS;
  assert.deepEqual([p.bank, p.name, p.cashback], ['POPULAR', 'Mastercard MileagePlus', 0]);
  assert.match(p.note, /^Miles, not cashback: 1 United MileagePlus mile per US\$1/);
  assert.equal(ctx.validateSetupInput({ email: 'a@b.co', incomeCurrency: 'DOP', monthlyIncome: 1, deductionMode: 'manual', deductions: {},
    banksToTrack: { POPULAR: true }, notify: {}, cards: [{ bank: 'POPULAR', product: 'POPULAR_MILEAGEPLUS' }] }), null);
});

test('"Which card for what": its own column of miles; a cashback card is still the pick where one pays', () => {
  const { ctx, plain } = load();
  const m = plain(ctx.cardMatrix({ cards: [{ bank: 'LAFISE', product: 'LAFISE_CLASICA' }, { bank: 'BANESCO', product: 'BANESCO_SUPERCASHBACK' },
    { bank: 'BHD', product: 'BHD_MIPAIS' }, { bank: 'POPULAR', product: 'POPULAR_MILEAGEPLUS' }, { bank: 'BDI', product: 'BDI_VISA_CLASICA' }] }));
  assert.deepEqual(m.columns.map(c => c.header), ['LAFISE 10/10', 'BANESCO SuperCashBack', 'BHD Visa Mi País', 'POPULAR MileagePlus', 'BDI Visa Clásica']);
  const row = k => m.rows.find(r => r.kind === k);
  assert.equal(row('Supermarkets').cells[3], 'Miles (1 per US$1)');
  assert.equal(row('Supermarkets').best, 'BANESCO');
  assert.equal(row('Everything else').best, 'BHD (Stars — value not in the terms shared)', 'the first card with points or miles, as the Wizard lists them');
  assert.ok(m.notes.some(n => /^POPULAR Mastercard MileagePlus — 1 United MileagePlus mile/.test(n)));
  assert.ok(m.notes.some(n => /^BDI Visa Clásica — no base cashback: 15–20%/.test(n)), 'v1.1.108: BDI has a column and its note');
  assert.equal(row('Restaurants').cells[4], '15–20% on set days and merchants');
  // in the summaries it earns nothing in cashback: no rule to compute with
  assert.deepEqual(plain(ctx.cardRules({ bank: 'POPULAR', product: 'POPULAR_MILEAGEPLUS', rate: 0 })), []);
});
