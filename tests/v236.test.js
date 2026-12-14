'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.136 (reported, screenshot of the daily email): "Card rewards this month" said how much LAFISE restaurants still needed
// for 10%, and right under it a tip said a coffee paid with LAFISE "earns 5% with your BHD Mi País". The purchase
// counts toward LAFISE's minimum: if the month gets there it earns 10%, more than BHD's 5%. No tip while the card used
// may still pay more; and a minimum counts that card's purchases (it summed every bank's).
const LAFISE = { bank: 'LAFISE', name: 'Clásica Mastercard', rate: 0.1, product: 'LAFISE_CLASICA' };
const BHD = { bank: 'BHD', name: 'Mi País', rate: 0.05, product: 'BHD_MIPAIS' };
const QIK = { bank: 'QIK', name: 'Mastercard', rate: 0.01, product: 'QIK_MASTERCARD' };
const it = (day, merchant, bank, category, amount) => ({ day, merchant, bank, category, amount, type: 'Transaction' });
const tips = (items, month, cards) => { const { ctx, plain } = load(); return plain(ctx.summaryCardTips(items, cards, month, [], '2026-12-13')).map(t => t.text); };

test('paid with LAFISE toward its restaurant minimum: no tip for BHD\'s 5%', () => {
  const coffee = it('2026-12-13', 'CAFE EJEMPLO', 'LAFISE', 'Restaurants & cafés', 800);
  assert.deepEqual(tips([coffee], [it('2026-12-03', 'REST A', 'LAFISE', 'Restaurants & cafés', 3300), coffee], [LAFISE, BHD]), []);
});

test('once the minimum can\'t be what decides it — a card that pays more than the pending rate still gets its tip', () => {
  // QIK's 1% everywhere is reached; the card used (QIK) has no minimum pending: BHD's 5% is a tip as before
  const coffee = it('2026-12-13', 'CAFE EJEMPLO', 'QIK', 'Restaurants & cafés', 800);
  assert.match(tips([coffee], [coffee], [LAFISE, BHD, QIK])[0], /restaurants earn 5% with your BHD Mi País card — about RD\$40 back/);
});

test('a minimum counts that card\'s purchases only: other banks\' don\'t reach it', () => {
  const gas = it('2026-12-13', 'GAS EJEMPLO', 'BHD', 'Fuel & vehicle', 900);
  const month = [gas, it('2026-12-02', 'GAS EJEMPLO', 'BHD', 'Fuel & vehicle', 6000)];
  assert.match(tips([gas], month, [LAFISE, BHD])[0], /once the month reaches RD\$5,000 there \(RD\$0 so far\)/,
    'RD$6,900 on BHD is not LAFISE\'s RD$5,000');
});
