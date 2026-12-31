'use strict';
// v1.1.200: what a regression of the whole tracker found before publishing it. Every name and figure is invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

const GYM = 'Gym', PETS = 'Pets', FOOD = 'Restaurants & cafés', SUBS = 'Subscriptions';

/* ---------- transfers ---------- */
function transfers(n, now) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services, now }), cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BANESCO":true}'], ['monthlyIncome', 1000], ['incomeCurrency', 'USD']].forEach(r => cfg.appendRow(r));
  const tx = mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  tx.getRange(2, 1, n, 15).setValues(Array.from({ length: n }, (_, i) => { const x = new Array(15).fill(''), incoming = i % 2 === 1; x[0] = h.date(2026, 9, 1 + i % 28); x[1] = 'BANESCO';
    x[2] = x[6] = 'PERSONA ' + i; x[3] = incoming ? -100 - i : 100 + i; x[4] = 'DOP'; x[7] = 's'; x[9] = 'NO'; x[11] = incoming ? 'Incoming' : 'Transfer'; x[12] = 'm-' + i; x[14] = '(none)'; return x; }));
  const run = () => h.ctx.recategorizeAllTransactions('user@example.com'), row = name => tx._rows(15).findIndex(r => r[2] === name) + 2; run();
  return { h, mock, tx, run, get: name => tx.getRange(row(name), 6).getValue(), set: (name, c) => tx.getRange(row(name), 6).setValue(c), sheet: name => mock.ss.getSheetByName(name) };
}

test('a transfer typed by hand, a run cut right after saving it, its category changed in Transactions: that one stays', () => {
  ['Bank Transfers', 'Incoming Transfers'].forEach(name => {
    const b = transfers(2), sheet = b.sheet(name);
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, 6).setValues([['2026-09-20', 'BANESCO', 'ESCRITA A MANO', GYM, '750', 'DOP']]);
    b.h.ctx.importTypedTransfers();                              // the run ended here, before writing the sheet again
    const saved = b.h.plain(sheet._rows(9)).find(r => r[2] === 'ESCRITA A MANO');
    assert.match(saved[7], /^manual:/); assert.equal(saved[8], GYM, 'the category it was saved with, in the same write as its Id');
    b.set('ESCRITA A MANO', PETS); b.run();
    assert.equal(b.get('ESCRITA A MANO'), PETS, name);
    assert.equal(b.h.plain(sheet._rows(9)).find(r => r[2] === 'ESCRITA A MANO')[3], PETS);
  });
});

test('typed by hand in a sheet from before that column: saved all the same, and nothing written next to its Id', () => {
  const b = transfers(2), sheet = b.sheet('Bank Transfers');
  sheet.getRange(1, 9, 3, 1).setValues([['My notes'], ['paid in cash'], ['']]);
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, 6).setValues([['2026-09-20', 'BANESCO', 'ESCRITA A MANO', GYM, '750', 'DOP']]);
  b.h.ctx.importTypedTransfers();
  assert.equal(b.get('ESCRITA A MANO'), GYM); assert.equal(b.h.plain(sheet._rows(9)).find(r => r[2] === 'ESCRITA A MANO')[8], '');
});

test('many categories pasted in a transfer sheet: all reach Transactions, in a few writes (Google gives onEdit 30 seconds)', () => {
  const b = transfers(240), sheet = b.sheet('Bank Transfers'), n = 100, cell = sheet.getRange(2, 4, n, 1), want = Array.from({ length: n }, (_, i) => [[GYM, PETS, ''][i % 3]]);
  sheet.getRange(1 + n, 8).setValue('not-in-transactions'); sheet.getRange(1 + n, 9).setValue('as it was');   // the last of them: no row there has its Id
  const last = b.h.plain(sheet.getRange(2 + n, 3, 1, 7).getValues()[0]);
  cell.setValues(want);
  const P = Object.getPrototypeOf(cell), L = Object.getPrototypeOf(b.tx.getRangeList(['A1'])), real = [[P, 'setValue'], [P, 'setValues'], [L, 'setValue']].map(([p, k]) => [p, k, p[k]]);
  let writes = 0;
  real.forEach(([p, k, f]) => { p[k] = function (...a) { writes++; return f.apply(this, a); }; });
  try { b.h.ctx.onEdit({ range: cell }); } finally { real.forEach(([p, k, f]) => { p[k] = f; }); }
  assert.ok(writes <= 5, writes + ' writes');
  const rows = b.h.plain(sheet.getRange(2, 1, n, 9).getValues());
  rows.slice(0, -1).forEach((r, i) => { assert.equal(b.get(r[2]), want[i][0], r[2]); assert.equal(r[8], want[i][0]); });
  assert.equal(rows[n - 1][8], 'as it was', 'its category did not get anywhere');
  assert.deepEqual(b.h.plain(sheet.getRange(2 + n, 3, 1, 7).getValues()[0]), last, 'nothing under what was pasted');
  assert.equal(b.tx._rows(15).filter(r => r[5] !== '').length, want.slice(0, -1).filter(([c]) => c).length, 'and no other row');
});

/* ---------- the monthly email ---------- */
function monthly(list, today, opts) {
  const h = load(), values = [new Array(15).fill('h')].concat(list.map(([day, merchant, amount, o], i) => { const x = new Array(15).fill(''); x[0] = h.date(...day.split('-').map(Number)); x[1] = 'BHD'; x[2] = x[6] = merchant;
    x[3] = amount; x[4] = 'DOP'; x[5] = (o && o.category) || SUBS; x[11] = (o && o.type) || 'Transaction'; x[12] = (o && o.id) || 'm-' + i; return x; }));
  const m = h.ctx.computeMonthlySummary(values, Object.assign({ today: h.date(...today.split('-').map(Number)), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 100000, cards: [] }, opts));
  return { h, m: h.plain(m), text: h.ctx.buildMonthlySummaryEmail(m, {}).html };
}
// each month as banks write them: other capitals, with or without the country, a code of that charge
const PLANS = [['2026-09-12', 'PELIS.COM Los Valles USA', 800], ['2026-09-12', 'PELIS.COM Los Valles USA', 500], ['2026-10-12', 'PELIS.COM LOS VALLES USA', 500], ['2026-10-12', 'PELIS.COM LOS VALLES USA', 800],
  ['2026-11-12', 'PELIS.COM Los Valles USA', 800], ['2026-11-12', 'PELIS.COM Los Valles USA', 500], ['2026-12-12', 'PELIS.COM LOS VALLES', 500], ['2026-12-12', 'PELIS.COM Los Valles USA', 800]];
const MUSIC = [['2026-09-04', 'Musicapp Ciudad SWE', 210], ['2026-10-04', 'Musicapp*P11A222B3C Ciudad SWE', 210], ['2026-11-04', 'Musicapp*P12C3D4567 Ciudad SWE', 210], ['2026-12-04', 'Musicapp*P1B2D33E44 Ciudad SWE', 210]];

test('a subscription paid every month is not "new this month" because the bank wrote its name another way', () => {
  const { m, text } = monthly(PLANS.concat(MUSIC, [['2026-12-20', 'NUBE EJEMPLO USA', 300]]), '2027-01-01');
  assert.deepEqual(m.subscriptions.map(x => [x.total, x.count, x.recurring]), [[1300, 2, true], [300, 1, false], [210, 1, true]]);
  assert.equal(m.subscriptionsTotal, 1810);
  assert.match(text, /2 charges (?:·|&#183;) also last month/); assert.equal((text.match(/new this month/g) || []).length, 1);
});

test('two subscriptions of one company are two: only the same name, or its beginning, is the same one', () => {
  const { m } = monthly([['2026-11-05', 'NUBE FOTOS', 100], ['2026-11-06', 'NUBE', 90], ['2026-12-05', 'NUBE VIDEOS', 200], ['2026-12-06', 'NUBE FOTOS EXTRA', 100], ['2026-12-07', 'NUBECITA FOTOS', 80], ['2026-12-08', 'NUBE FOTOSTOP', 70]], '2027-01-01');
  assert.deepEqual(m.subscriptions.map(x => [x.merchant, x.recurring]), [['NUBE VIDEOS', false], ['NUBE FOTOS EXTRA', true], ['NUBECITA FOTOS', false], ['NUBE FOTOSTOP', false]]);
});

test('its charges count once: a split one is one, a refund is none', () => {
  const { m } = monthly([['2026-12-05', 'NUBE FOTOS', 400, { category: 'Split', id: 'x' }], ['2026-12-05', '↳ NUBE FOTOS', 250, { id: 'split:x:1' }], ['2026-12-05', '↳ NUBE FOTOS', 150, { id: 'split:x:2' }], ['2026-12-09', 'NUBE FOTOS', -50]], '2027-01-01');
  assert.deepEqual(m.subscriptions.map(x => [x.merchant, x.total, x.count]), [['NUBE FOTOS', 350, 1]]);
});

test('and they are in the recurring charges: with a code in the name, and two plans of the same company', () => {
  const months = (list, n) => list.filter(([d]) => Number(d.slice(5, 7)) >= n), got = list => monthly(list, '2027-01-01').m.recurring.map(x => [x.amount, x.isNew, x.change]);
  assert.deepEqual(got(PLANS.concat(MUSIC)), [[800, false, 0], [500, false, 0], [210, false, 0]]);
  assert.deepEqual(got(months(PLANS.concat(MUSIC), 11)), [[800, true, 0], [500, true, 0], [210, true, 0]], 'since last month');
  const dearer = PLANS.map(x => (x[0] === '2026-12-12' && x[2] === 800 ? [x[0], x[1], 950] : x));
  assert.deepEqual(got(dearer), [[950, false, 150], [500, false, 0]], 'each plan against its own');
  assert.deepEqual(got(PLANS.concat([['2026-12-28', 'PELIS.COM LOS VALLES', 500]])), [], 'one more this month: no telling which is which');
  // two payments a month that are not subscriptions are a habit, as before
  assert.deepEqual(got(PLANS.map(([d, n, a]) => [d, n, a, { category: 'Health & pharmacy' }])), []);
});

/* ---------- what your categories teach ---------- */
test('a name of the payment company alone teaches nothing: any store can be behind it', () => {
  const h = load(), T = h.get('TX_COL'), NONE = h.get('FALLBACK_CATEGORY');
  const store = name => { const r = new Array(15).fill(''); r[T.MERCHANT] = r[T.DESCRIPTION] = name; r[T.MESSAGE_ID] = 'x'; return h.ctx.unknownStore(r, { type: 'Transaction', category: NONE }); };
  ['PAYPAL', 'PAYPAL *', 'PAYPAL SANTO DOMINGO DOM', 'CARDNET', 'AZUL', 'VISANET', 'SQ *', 'SUMUP', 'STRIPE', 'MERCADOPAGO', 'DLO*', 'PAGO', 'COMPRAS', 'POS 0012', 'CONSUMO', 'ECOMMERCE', 'VENTAS ONLINE',
    'INTERNET', 'SUCURSAL 3', 'OFICINA', 'PRODUCTOS VARIOS', 'PAGO 80955501234'].forEach(name => assert.equal(store(name), '', name));
  [['PAYPAL *ZUMBADO', 'PAYPAL ZUMBADO'], ['SQ *ZUMBADO', 'SQ ZUMBADO'], ['CASA AZUL', 'CASA AZUL'], ['ZUMBADO ONLINE', 'ZUMBADO ONLINE'], ['OFICINA ZUMBA', 'OFICINA ZUMBA']].forEach(([name, key]) => assert.equal(store(name), key));
});

test('a store is the same one with another code in its name at each purchase; a branch or a number that is its name stays', () => {
  const key = load().ctx.storeKey, same = (...names) => assert.equal(new Set(names.map(key)).size, 1, names.map(key).join(' | '));
  same('JUEGOS* AN6DRVGV3TZD SANTA CIUDAD', 'JUEGOS* BX2KLMN9QRST SANTA CIUDAD', 'JUEGOS SANTA CIUDAD');
  same('TELEFONO PAGO 8095550123 SANTO DOMINGO DOM', 'TELEFONO PAGO 8095550199'); same('REDLABORAL*79400432 CIUDAD 2 IRL', 'REDLABORAL*79400999 CIUDAD 2 IRL');
  for (const [a, b] of [['ZUMBADO FD05', 'ZUMBADO FD06'], ['VELAZ 5144', 'VELAZ 5145'], ['ZUMBADO24HORAS UNO', 'ZUMBADO24HORAS DOS'], ['12345678 UNO', '87654321 UNO'], ['ZUMBADO EDICION2026 A', 'ZUMBADO A']]) assert.notEqual(key(a), key(b), a);
  assert.equal(key('24HORAS7DIAS'), '24HORAS7DIAS', 'its only word');
});

/* ---------- a savings account taken out of Investment Accounts ---------- */
function savings(o) {
  const mock = o.mock || makeServices({ ui: true }), h = load({ services: mock.services, now: '2026-12-29' }), c = h.ctx, S = 'BDI Savings DOP';
  const list = [['Account', 'Kind', 'Deposit keyword', 'Notes', 'Minimum (US$)'], ['My fund', 'Fund', '', '', '']].concat(o.listed.map(([a, kind]) => [a, kind, '', '', '']));
  const accounts = mock.ss.getSheetByName('Investment Accounts') || mock.ss.insertSheet('Investment Accounts'); accounts.getRange(1, 1, 9, 5).clearContent(); accounts.getRange(1, 1, list.length, 5).setValues(list);
  if (!o.mock) {
    const v = (y, m, d, a, value, cur, id) => [h.date(y, m, d), a, 'Valuation', '', '', '', value, '', cur, id ? 'statement' : 'manual', '', id ? 'savings:' + a + ':' + y + m + d : ''];
    const rows = [v(2026, 1, 1, 'My fund', 1000, 'USD'), v(2026, 12, 20, 'My fund', 1100, 'USD'), v(2026, 9, 30, S, 30000, 'DOP', true), v(2026, 12, 20, S, 60000, 'DOP', true), v(2026, 12, 20, 'Ahorro Ejemplo', 12000, 'DOP')];
    const ledger = c.getOrCreateLedgerSheet(); ledger.getRange(2, 1, rows.length, 12).setValues(rows); mock.ss.insertSheet('Transactions'); c.initializeTransactionsSheet();
  }
  c.readDashboardRates = () => ({ USD: 60, EUR: 65, COP: 0.015 }); c.fetchCryptoPrices = () => ({}); c.fetchCryptoDaily = () => ({});
  const r = h.plain(c.refreshHoldings()), holdings = [...mock.ss.getSheetByName('Holdings').cells.values()].map(String).join('\n');
  const total = mock.ss.getSheetByName('Investment Years')._rows(21).find(x => x[1] === 'TOTAL');
  return { mock, h, holdings, names: r.years[0].accounts.map(a => a.account).sort(), total: total[h.get('YC').endUsd], warnings: r.warnings || [] };
}

test('it is still a savings account, not an investment, and Holdings says it is not in the list', () => {
  const listed = [['BDI Savings DOP', 'Savings'], ['Ahorro Ejemplo', 'Savings']], a = savings({ listed });
  assert.deepEqual([a.names, a.total], [['My fund'], 1100]); assert.doesNotMatch(a.holdings, /not in Investment Accounts/);
  const b = savings({ listed: [], mock: a.mock });
  assert.deepEqual([b.names, b.total], [['My fund'], 1100], 'one known by its statements, the other by Investment Years');
  assert.match(b.holdings, /BDI Savings DOP, Ahorro Ejemplo: not in Investment Accounts/);
  // from the first day, without Investment Years to tell: by its statements alone
  assert.ok(!savings({ listed: [['Ahorro Ejemplo', 'Savings']] }).names.includes('BDI Savings DOP'));
});

test('in the list with another Kind, it is what the list says; and an account that was never savings is an investment, without a word', () => {
  const b = savings({ listed: [['BDI Savings DOP', 'Fund']] });
  assert.deepEqual(b.names, ['Ahorro Ejemplo', 'BDI Savings DOP', 'My fund']); assert.doesNotMatch(b.holdings, /not in Investment Accounts/);
  const again = savings({ listed: [['BDI Savings DOP', 'Fund']], mock: b.mock });   // now with a row of its own in Investment Years, not marked savings
  assert.deepEqual(again.names, b.names); assert.doesNotMatch(again.holdings, /not in Investment Accounts/);
});

/* ---------- a promotions list nobody updated ---------- */
const PROMO = (id, bank, until) => ({ id, bank, title: id, cards: [], categories: [], merchants: ['ZUMBADO'], rate: 0.1, days: [0, 1, 2, 3, 4, 5, 6], from: '2026-12-01', until });
const CARDS = [{ bank: 'BANESCO', name: 'Visa Ejemplo' }, { bank: 'LAFISE', name: 'Mastercard Ejemplo' }];
const BANKS = { BANESCO: { published: '2026-12', checked: '2026-12-28' }, LAFISE: { published: '2026-12', checked: '2026-12-21' }, BDI: { published: '2026-12', checked: '2026-12-28' } };

test('a bank with nothing in force in the shared list, and nothing published this month, is said on the 6th and then on Mondays', () => {
  const h = load(), gap = (day, banks, promos, cards) => h.ctx.promotionsGap(banks || BANKS, promos || [PROMO('a', 'BANESCO', '2026-12-31'), PROMO('b', 'LAFISE', '2026-12-31')], day, cards || CARDS);
  assert.match(gap('2027-01-06'), /BANESCO, LAFISE.*last read Dec 28/); assert.match(gap('2027-01-11'), /BANESCO, LAFISE/, 'a Monday');
  ['2027-01-01', '2027-01-04', '2027-01-05', '2027-01-07', '2027-01-12'].forEach(day => assert.equal(gap(day), '', day + ': the banks publish on the first days; and not every day'));
  assert.doesNotMatch(gap('2027-01-06', null, [PROMO('a', 'BANESCO', '2027-01-31')]), /BANESCO/); assert.match(gap('2027-01-06', null, [PROMO('a', 'BANESCO', '2027-01-31')]), /LAFISE/);
  assert.equal(gap('2027-01-06', null, [PROMO('a', 'BANESCO', '2027-01-31'), PROMO('b', 'LAFISE', '2027-01-06')]), '', 'its last day counts');
  assert.equal(gap('2027-01-06', { BANESCO: { published: '2027-01', checked: '2027-01-04' } }, []), '', 'it published this month: it has none left');
  assert.equal(gap('2027-01-06', {}), '', 'the list could not be read'); assert.equal(gap('2027-01-06', null, null, []), '', 'no cards of those banks');
});

test('the daily email says it with the cashback, and the monthly one why it has no promotions for the month that starts', () => {
  const h = load(), old = [PROMO('a', 'BANESCO', '2026-12-31')], daily = (y, m, d) => h.ctx.buildDailySummaryEmail(h.ctx.computeDailySummary([new Array(15).fill('h')], { today: h.date(y, m, d), rates: { USD: 60, EUR: 64, COP: 0.015 },
    netIncomeDop: 0, cards: CARDS, promotions: old, sharedBanks: BANKS, publishedSeen: {} }), {});
  assert.match(daily(2027, 1, 6).text, /No promotions in force/); assert.match(daily(2027, 1, 6).html, /No promotions in force/); assert.doesNotMatch(daily(2027, 1, 7).text, /No promotions in force/);
  const month = (promotions, banks) => monthly([['2026-12-05', 'NUBE FOTOS', 100]], '2027-01-01', { cards: CARDS, promotions, sharedBanks: banks }).text;
  assert.match(month(old, BANKS), /Promotions in January/); assert.match(month(old, BANKS), /None yet in the shared list for BANESCO, LAFISE/);
  assert.doesNotMatch(month([PROMO('a', 'BANESCO', '2027-01-31')], BANKS), /None yet/); assert.doesNotMatch(month(old, {}), /Promotions in January/);
});

test('the monthly email that is sent asks the shared list too', () => {
  const b = transfers(2, '2027-01-01'), c = b.h.ctx;
  c.readDashboardRates = () => ({ USD: 60, EUR: 64, COP: 0.015 }); c.readDashboardCards = () => CARDS;
  c.fetchSharedList = () => ({ promotions: [PROMO('a', 'BANESCO', '2026-12-31')], banks: BANKS });
  b.sheet('Configuration').appendRow(['notifyMonthly', 'true']); b.sheet('Configuration').appendRow(['notifyEnabled', 'true']);
  c.sendMonthlySummaryNow();
  assert.match(b.mock.gmail.sent.pop().body, /Promotions in January:\n {2}• None yet in the shared list for BANESCO, LAFISE/);
});

test('top merchants and what made a day high go by store, whatever the bank writes', () => {
  const of = list => monthly(list.map(([d, name, amount, o]) => [d, name, amount, Object.assign({ category: FOOD }, o)]), '2027-01-01').m, top = m => m.topMerchants.map(g => [g.merchant, g.count, g.total]);
  const m = of([['2026-12-05', 'CAFE EJEMPLO SANTO DOMINGO DOM', 100], ['2026-12-05', 'Café Ejemplo', 150], ['2026-12-05', 'OTRA COSA', 200], ['2026-12-09', 'CAFE EJEMPLO PLAZA', 50], ['2026-12-09', 'CAFE EJEMPLO CENTRO', 25]]);
  assert.deepEqual(top(m).map(x => x.slice(1)), [[4, 325], [1, 200]]); assert.match(top(m)[0][0], /^caf[eé] ejemplo/i);
  assert.deepEqual([m.topDays[0].merchantAmount, /^caf[eé] ejemplo/i.test(m.topDays[0].merchant)], [250, true], 'not the 200 of the other one');
  // two people are not one because a name begins like the other; nor two companies because the bank cut a name at its common words
  const T = { type: 'Transfer' }; assert.equal(top(of([['2026-12-05', 'ANA EJEMPLO', 100, T], ['2026-12-06', 'ANA EJEMPLO PRUEBA', 90, T]])).length, 2);
  assert.equal(top(of([['2026-12-05', 'JOSE EJEMPLO', 100, T], ['2026-12-06', 'JOSE EJEMPLO SANTIAGO', 90, T]])).length, 2, 'a surname that is also a city');
  assert.equal(top(of([['2026-12-05', 'ANA EJEMPLO', 100, T], ['2026-12-06', 'ANA EJEMPLO SALON', 90]])).length, 2); assert.equal(top(of([['2026-12-05', 'ANA EJEMPLO', 100], ['2026-12-06', 'ANA EJEMPLO SALON', 90, T]])).length, 2);
  assert.equal(top(of([['2026-12-05', 'OPERADORA DE', 100], ['2026-12-06', 'OPERADORA DE EJEMPLOS', 90]])).length, 2);
  assert.equal(top(of([['2026-12-05', 'Пример', 100], ['2026-12-06', '商店', 90]])).length, 2, 'a name with none of our letters is still a name');
  assert.deepEqual(top(of([['2026-12-05', 'TALLER EJEMPLO', 100], ['2026-12-06', 'TALLER EJEMPLO', 90, T]])), [['TALLER EJEMPLO', 2, 190]], 'paid by card and by transfer, as before');
});

test('Start here lists what your categories teach, and the stores given two', () => {
  const b = transfers(2), c = b.h.ctx, step = () => b.h.plain(c.startHereStatus(b.h.date(2026, 12, 20, 9))).steps.find(s => s.id === 'learned'); assert.equal(step(), undefined, 'nothing taught: no step');
  const buy = (day, name, category, auto, o = {}) => { const x = new Array(15).fill(''); x[0] = b.h.date(2026, 12, day); x[1] = 'BANESCO'; x[2] = x[6] = name; x[3] = 100; x[4] = 'DOP'; x[5] = category; x[11] = o.type || 'Transaction'; x[12] = 'b-' + day; x[14] = auto;
    b.tx.getRange(b.tx.getLastRow() + 1, 1, 1, 15).setValues([x]); }, NONE = 'Unclassified';
  buy(1, 'ZUMBADO EJEMPLO', NONE, NONE); buy(2, 'ZUMBADO EJEMPLO SANTO DOMINGO DOM', FOOD, NONE); buy(3, 'QUILOMBO EJEMPLO', PETS, NONE); buy(4, 'QUILOMBO EJEMPLO', FOOD, NONE);
  buy(5, 'FARMACIA EJEMPLO', PETS, 'Health & pharmacy'); buy(6, 'ALCANCIA EJEMPLO', GYM, NONE); buy(7, 'ANA EJEMPLO', GYM, NONE, { type: 'Transfer' });
  buy(8, 'ZUMBADO EJEMPLO', NONE, FOOD);   // one you put back: not one it gave
  let s = step(); assert.equal(s.status, 'done'); assert.equal(s.title, '2 stores learned from your categories');
  assert.deepEqual(s.list, ['ALCANCIA EJEMPLO → Gym (yours, 2026-12-06)', 'ZUMBADO EJEMPLO → ' + FOOD + ' (yours, 2026-12-02)']); assert.match(s.detail, /two categories.*QUILOMBO EJEMPLO/);
  assert.deepEqual(s.action, { label: 'Open Transactions', fn: 'openSheetByName', arg: 'Transactions' });
  b.run(); s = step(); assert.deepEqual(s.list, ['ALCANCIA EJEMPLO → Gym (yours, 2026-12-06)', 'ZUMBADO EJEMPLO → ' + FOOD + ' (yours, 2026-12-02; 1 more purchase)']);
  // as the sidebar draws it
  const els = {}, el = id => (els[id] = els[id] || { style: {} }), run = { withSuccessHandler: f => ({ withFailureHandler: () => ({ startHereStatus: () => f({ steps: [s, { group: 'x', status: 'done', title: 't', detail: 'd' }], done: 1, total: 1 }) }) }) };
  s.list.push('<b>TIENDA</b>'); new Function('document', 'google', c.startHereHtml().match(/<script>([\s\S]*)<\/script>/)[1])({ getElementById: el }, { script: { run } });
  assert.equal(els.steps.innerHTML.split('<details>').length, 2, 'only the step that has a list'); assert.match(els.steps.innerHTML, /<li>ALCANCIA EJEMPLO → Gym/); assert.match(els.steps.innerHTML, /<li>&lt;b&gt;TIENDA/);
});

test('reported: a long email subject ran past the last column of the transfer sheets. It fits now, also in a sheet fitted before', () => {
  const b = transfers(4), long = 'RE: Programación de Estados de Ejemplo - Cuentas Ejemplo (DOP + USD)', key = n => 'COLUMN_FIT:' + n, names = ['Bank Transfers', 'Incoming Transfers', 'Raw_BANESCO'];
  b.tx.getRange(2, 8, 4, 1).setValues([[long], [long], ['s'], ['s']]); b.tx.getRange(2, 3).setValue('PERSONA CON UN NOMBRE '.repeat(5));
  const x = b.tx._rows(15)[1]; x[2] = x[6] = 'TIENDA EJEMPLO'; x[7] = long; x[11] = 'Transaction'; x[12] = 'compra'; b.tx.getRange(6, 1, 1, 15).setValues([x]); b.run();
  const width = (n, c) => b.sheet(n).getColumnWidth(c), needs = long.length * 7 + 8, last = n => (n === 'Raw_BANESCO' ? 8 : 7);
  names.forEach(n => assert.ok(width(n, last(n)) >= needs && width(n, last(n)) <= 560, n + ' ' + width(n, last(n))));
  assert.equal(width('Incoming Transfers', 3), 420, 'the others as before: the cell at their right cuts them');
  names.forEach(n => { const c = b.sheet(n).styles.filter(x => x.m === 'setWrapStrategy' && x.rect.c1 === last(n) && x.rect.c2 === last(n)).pop(); assert.ok(c && c.args[0] === 'CLIP' && c.rect.r1 === 2 && c.rect.r2 === b.sheet(n).getMaxRows(), n + ': one longer still is cut at its edge'); });
  // as v1.1.199 left two of them: one at the old limit, the other with short subjects
  const old = (n, w) => { const s = JSON.parse(b.mock.props[key(n)]); delete s.edge; s.cols[7].width = w; b.mock.props[key(n)] = JSON.stringify(s); b.sheet(n).setColumnWidth(7, w); return b.sheet(n).autoResizeCalls; };
  const was = [old('Bank Transfers', 420), old('Incoming Transfers', 300)], calls = () => ['Bank Transfers', 'Incoming Transfers'].map((n, i) => b.sheet(n).autoResizeCalls - was[i]);
  b.h.ctx.autoFitDataSheets(); assert.ok(width('Bank Transfers', 7) >= needs); assert.deepEqual(calls(), [1, 0], 'only the one that was cut short');
  b.h.ctx.autoFitDataSheets(); assert.deepEqual(calls(), [1, 0], 'and once');
});

const BDI_SENT = 'BDI Digital: Comprobante transacción Interbancaria', BDI_COPY = BDI_SENT + ' Beneficiario', bdi = n => require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures', n + '.txt'), 'utf8');
const SENT = bdi('bdi_transferencia_interbancaria'), COPY = bdi('bdi_transferencia_interbancaria_beneficiario'), another = t => t.replace('4100001', '4100009');
function interbank() {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services }); mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet(); let n = 0;
  const tx = mock.ss.getSheetByName('Transactions'), rows = () => h.plain(tx._rows(15)).filter(r => r[1]);
  const get = (...mail) => together([mail]), together = mails => h.ctx.saveTransactions([].concat(...mails.map(([subject, body]) => { const r = h.ctx.parseEmailMessage(h.fakeMessage({ subject, from: '"bdinforma@bdi.com.do" <bdinforma@bdi.com.do>', body, id: 'x' + n++, date: h.date(2026, 9, 29) }), {}, h.ctx.newParseStats());
    assert.equal(r.status, 'ok'); return r.items; })));
  // as a version before this one saved it: no number
  const old = (subject, name, amount) => { const x = new Array(15).fill(''); x[0] = h.date(2026, 9, 29); x[1] = 'BDI'; x[2] = x[6] = name; x[3] = amount || 2500; x[4] = 'DOP'; x[5] = 'Exclude'; x[7] = subject; x[9] = 'NO'; x[11] = 'Transfer'; x[12] = 'old' + n++; tx.getRange(tx.getLastRow() + 1, 1, 1, 15).setValues([x]); };
  return { get, together, old, rows, saved: () => rows().map(r => [r[2], r[3], r[11], r[13]]).sort((a, b) => b[1] - a[1]), amounts: () => rows().map(r => r[3]).sort((a, b) => b - a) };
}

test('asked: BDI notifies a transfer to another bank twice when the email given for who receives it is yours. One row', () => {
  const all = mails => { const b = interbank(); mails.forEach(m => b.get(...m)); return b; }, WANT = [['Luis Ramirez', 2500, 'Transfer', 'BDI:OUT:4100001'], ['BDI — impuesto y comisión de transferencia', 5, 'Transfer', '']];
  assert.deepEqual(all([[BDI_SENT, SENT], [BDI_COPY, COPY]]).saved(), WANT);
  assert.deepEqual(all([[BDI_COPY, COPY], [BDI_SENT, SENT]]).saved(), WANT, 'whichever comes first, and with its tax');
  assert.deepEqual(all([[BDI_SENT, SENT], [BDI_SENT, another(SENT)]]).amounts(), [2500, 2500, 5, 5], 'two transfers of the same amount to the same person, the same day');
});

test('a copy saved by an older version and deleted by hand does not come back when its email is read again', () => {
  const next = [[BDI_SENT, another(SENT)], [BDI_COPY, another(COPY)]]; let b;
  [next, next.slice().reverse()].forEach(mails => { b = interbank(); b.old(BDI_SENT, 'Luis Ramirez'); b.get(BDI_COPY, COPY); assert.deepEqual(b.amounts(), [2500]);
    mails.forEach(m => b.get(...m)); assert.deepEqual(b.amounts(), [2500, 2500, 5], 'another transfer like it, that day: its own row'); });
  b = interbank(); b.old(BDI_COPY, 'Luis Ramirez 41000001234'); b.get(BDI_SENT, SENT); assert.deepEqual(b.amounts(), [2500, 5], 'the other one deleted: its tax is still missing');
  b = interbank(); b.old(BDI_SENT, 'Luis Ramirez'); b.old(BDI_COPY, 'Luis Ramirez 41000001234'); b.get(BDI_COPY, another(COPY)); assert.deepEqual(b.amounts(), [2500, 2500, 2500], 'both there: the new one is another transfer');
  b = interbank(); b.old(BDI_SENT, 'Luis Ramirez'); b.get(BDI_SENT, another(SENT)); assert.deepEqual(b.amounts(), [2500, 2500, 5], 'the same kind of notice: another transfer');
  b = interbank(); b.old(BDI_COPY, 'Luis Ramirez 41000001234'); b.together([[BDI_SENT, SENT], [BDI_SENT, another(SENT)]]); assert.deepEqual(b.amounts(), [2500, 2500, 5, 5], 'it stands for one, not for two read together');
  b = interbank(); b.get(BDI_SENT, SENT); b.get(BDI_COPY, another(COPY)); assert.deepEqual(b.amounts(), [2500, 2500, 5], 'saved with its number: only that counts');
  b = interbank(); b.old(BDI_SENT, 'Luis Ramirez', 2400); b.get(BDI_COPY, COPY); assert.deepEqual(b.amounts(), [2500, 2400]);
});
