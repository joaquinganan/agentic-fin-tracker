'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { holdingRow } = require('./holdings_rows');

// v1.1.153 (reported, figures invented): a stock that had risen over 50% since its last purchase was held at the purchase
// price, "last known — check symbol", although Portfolio History had followed it up day by day.
const P = { account: 'HAPI', ticker: 'XYZ', lastPrice: 40, lastPriceDay: '2026-11-10' };
const seen = (day, price) => ({ 'HAPI|XYZ': { day, price } });

test('the last known price: the newest of the last trade and Portfolio History', () => {
  const h = load(), known = (p, s) => h.plain(h.ctx.lastKnownPrice(p, s));
  assert.deepEqual(known(P, seen('2026-12-01', 58)), { price: 58, day: '2026-12-01', maxAge: 30 });
  assert.deepEqual(known(P, seen('2026-11-10', 39)), { price: 40, day: '2026-11-10', maxAge: 90 }, 'a trade of the same day is newer than its 6 AM snapshot');
  assert.deepEqual(known(P, {}), { price: 40, day: '2026-11-10', maxAge: 90 });
  assert.deepEqual(known(P, undefined), { price: 40, day: '2026-11-10', maxAge: 90 });
  assert.equal(known(P, { 'IBKR|XYZ': { day: '2026-12-01', price: 58 } }).price, 40, 'of its own account');
});

test('from the history the check lasts 30 days, then the live price is trusted; from a trade, 90', () => {
  const h = load();
  const f = (maxAge, today) => h.plain(h.ctx.holdingPriceFormulas('XYZ', 58, { lastPriceDay: '2026-12-01', maxAge, today })).source;
  assert.match(f(30, '2026-12-31'), /check symbol/);
  assert.doesNotMatch(f(30, '2027-01-01'), /check symbol/);
  assert.match(f(undefined, '2027-01-01'), /check symbol/);
});

test('a refresh compares the live price with the history, in today\'s shares after a split', () => {
  const run = split => {
    const mock = makeServices(), h = load({ services: mock.services });
    const day = n => { const d = new Date(); d.setDate(d.getDate() - n); return h.date(d.getFullYear(), d.getMonth() + 1, d.getDate()); };
    const key = n => h.ctx.normalizeDateForCompare(day(n));
    const rows = [[day(20), 'HAPI', 'Buy', 'XYZ', 2, 40, 80, 0, 'USD', 'manual', '', '']];
    if (split) rows.push([day(1), 'HAPI', 'Split', 'XYZ', 2, '', '', '', 'USD', 'manual', '', '']);
    h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
    h.ctx.recordPortfolioHistory([{ account: 'HAPI', ticker: 'XYZ', qty: 2, price: 58, value: 116, dayChange: '' }], key(2));
    h.ctx.refreshHoldings();
    return String(holdingRow(h, mock.ss.getSheetByName('Holdings'), 'XYZ').price);
  };
  assert.match(run(false), /\/58-1\)>0\.5,58,/);
  assert.match(run(true), /\/29-1\)>0\.5,29,/);
});

test('HAPI: a fee of cents is counted once, whether the Cost includes it or not', () => {
  const h = load(), { fixture } = require('./harness');
  const order = (qty, fee, price, cost) => {
    const body = fixture('investments/hapi_order_limit_buy').replace(/US\$ 2\.99/, 'US$ ' + fee).replace(/US\$ 150\.25\d*/, 'US$ ' + price)
      .replace('US$ 303.49', 'US$ ' + cost).replace(/(Quantity(?: Shares)?:[\s|*]*)2\b/, '$1' + qty);
    const r = h.plain(h.ctx.parseHapiMessage(h.fakeMessage({ subject: '✅ Order Executed ', from: 'no-reply@hapi.trade', body, date: h.date(2026, 11, 2), id: 'o1' })));
    assert.equal(r.kind, 'event', r.reason);
    return [r.event.qty, r.event.price, r.event.amount, r.event.fee];
  };
  assert.deepEqual(order('3.5', '0.1', '60.00000', '210.10'), [3.5, 60, 210, 0.1]);   // included
  assert.deepEqual(order('0.25', '0.15', '80.00000', '20'), [0.25, 80, 20, 0.15]);    // apart
});
