'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');

// v1.1.189: figures and texts that were wrong (points 16, 17 and 19 of the Dec 23, 2026 regression). Everything is invented.
const RATES = { USD: 60, EUR: 64, COP: 0.015 };
/** [[y, m, d], bank, merchant, amount, category, type, id] → the sheet's values. */
const sheet = (h, list) => {
  const C = h.get('TX_COL');
  return [new Array(15).fill('h')].concat(list.map(([d, bank, merchant, amount, category, type, id], i) => {
    const r = new Array(15).fill('');
    Object.assign(r, { [C.DATE]: h.date(d[0], d[1], d[2], 12), [C.BANK]: bank, [C.MERCHANT]: merchant, [C.AMOUNT]: amount, [C.CURRENCY]: 'DOP',
      [C.CATEGORY]: category, [C.TYPE]: type || 'Transaction', [C.MESSAGE_ID]: id || 'm' + i });
    return r;
  }));
};
/** A row split into parts ([category, amount, date?]), as saveSplit leaves it. */
const split = (d, bank, merchant, id, parts) => [[d, bank, merchant, parts.reduce((s, p) => s + p[1], 0), 'Split', 'Transaction', id]]
  .concat(parts.map((p, n) => [p[2] || d, bank, '↳ ' + merchant, p[1], p[0], 'Transaction', 'split:' + id + ':' + (n + 1)]));
const daily = (list, today, opts) => {
  const h = load({ now: today }), [y, m, d] = today.split('-').map(Number);
  const s = h.ctx.computeDailySummary(sheet(h, list), Object.assign({ today: h.date(y, m, d, 7), rates: RATES, netIncomeDop: 0, cards: [], promotions: [] }, opts));
  return { h, s: h.plain(s), mail: h.ctx.buildDailySummaryEmail(s, { links: { dashboard: 'https://d' }, sections: opts && opts.sections }) };
};
const monthly = (list, today, opts) => {
  const h = load({ now: today }), [y, m, d] = today.split('-').map(Number);
  const s = h.ctx.computeMonthlySummary(sheet(h, list), Object.assign({ today: h.date(y, m, d, 9), rates: RATES, netIncomeDop: 0, cards: [], promotions: [] }, opts));
  return { h, m: h.plain(s), mail: h.ctx.buildMonthlySummaryEmail(s, { links: { dashboard: 'https://d' } }) };
};

/* ---------- 16. whose name it is ---------- */
test('another person with your first two names is not you: their transfer counts', () => {
  const { ctx } = load(), same = (a, b) => { assert.equal(ctx.sameHolder(a, b), ctx.sameHolder(b, a), a + ' | ' + b + ': the order does not matter'); return ctx.sameHolder(a, b); };
  const YOU = 'ANA MARIA PEREZ SOTO';
  for (const other of ['ANA MARIA GOMEZ', 'ANA MARIA GOMEZ DIAZ', 'ANA MARIA PEREZ GOMEZ', 'ANA MARIA SOTO PEREZ LUNA', 'ANA LUCIA PEREZ SOTO', 'MARIA PEREZ SOTO', 'ANA'])
    assert.equal(same(YOU, other), false, other);
  // a name too short to know is not decided for you, as before
  for (const unsure of ['ANA PEREZ SOTO', 'ANA SOTO', 'A MARIA PEREZ SOTO']) assert.equal(same(YOU, unsure), false, unsure);
  assert.equal(same('ANA MARIA SOTO DIAZ', 'ANA MARIA SOTOMAYOR DIAZ'), false, 'only the last word of a name is cut');
  assert.equal(same('ANA MARIA DE LEON', 'ANA MARIA DE LA CRUZ'), false, 'a "de" in common is not a surname in common');
});

test('you, as the banks write you: cut, without Ñ or accents, without a name, with an initial, with z for s', () => {
  const { ctx } = load(), YOU = 'ANA MARIA PEÑA DE LEON';
  for (const me of ['Ana Maria Pe A De Leon', 'Ana Maria Pe A De', 'ANA MARIA PENA DE LE', 'ANA MARIA P', 'ANA MARIA', 'ana maría peña', 'ANA MARIA LEON', 'ANA MARIA PEÑA LEON', 'ANA MARIA P. DE LEON'])
    assert.ok(ctx.sameHolder(YOU, me) && ctx.sameHolder(me, YOU), me);
  assert.ok(ctx.sameHolder('LUIS PEÑA SOTO', 'Luis Pe A Sot') && ctx.sameHolder('Luis Pe A Sot', 'LUIS PEÑA SOTO'), 'the Ñ in the second word');
  assert.ok(ctx.sameHolder('ANA MARIA GONZALEZ DIAZ', 'ANA MARIA GONZALES DIAZ'), 'z for s');
  assert.ok(ctx.sameHolder('ANA MARIA DE LEON', 'ANA MARIA LEON SOTO'), '"de" left out');
  assert.ok(ctx.sameHolder('ANA MARIA SOTO', 'ANA MARIA PEREZ SOT'), 'one without a surname, the other cut');
});

test('read from the bank\'s own texts: a LAFISE transfer and a Banesco statement with someone who shares your first two names', () => {
  const h = load();
  const read = body => h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject: 'TRANSFERENCIA ENTRANTE APLICADA EXITOSAMENTE.', from: 'PagosAlInstanteMT103@lafise.com',
    body, date: h.date(2026, 9, 12, 9) }), {}, h.ctx.newParseStats())).items[0].category;
  const own = fixture('lafise_incoming_own'), i = own.lastIndexOf('ANA MARIA PEREZ SOTO');
  assert.ok(i > own.indexOf('ANA MARIA PEREZ SOTO'), 'the fixture names the holder, then the sender');
  assert.equal(read(own), 'Exclude');
  assert.equal(read(own.slice(0, i) + 'ANA MARIA GOMEZ DIAZ' + own.slice(i + 20)), '');
  const statement = t => h.plain(h.ctx.parseBanescoSavingsStatement(t)), st = fixture('statements/banesco_savings_flat');
  assert.match(st, /Transf Recibida Ana Maria Perez Soto/);
  const credit = r => r.incoming.find(x => /Recibida Ana Maria/.test(x.description)).own, lbtr = r => r.incoming.find(x => /^Lbtr Ana Maria/i.test(x.description)).own;
  assert.deepEqual([credit(statement(st)), lbtr(statement(st))], [true, true]);
  const other = statement(st.replace('Transf Recibida Ana Maria Perez Soto', 'Transf Recibida Ana Maria Gomez Diaz').replace(/Lbtr Ana Maria Perez Sot\b/gi, 'Lbtr Ana Maria Gomez Dia'));
  assert.deepEqual([other.problems, credit(other), lbtr(other)], [[], false, false]);
});

/* ---------- 17. the month's edges ---------- */
test('the month before never has a day it did not have', () => {
  const rows = [[[2026, 11, 30], 'BHD', 'SUPER PRUEBA', 700, 'Groceries'], [[2026, 12, 30], 'BHD', 'SUPER PRUEBA', 900, 'Groceries']];
  const on = today => { const { s, mail } = daily(rows, today); return [s.prevMtd, (mail.text.match(/Nov 1–\d+/) || [''])[0]]; };
  assert.deepEqual(on('2027-01-01'), [700, 'Nov 1–30']);   // about Dec 31: it said "Nov 1–31"
  assert.deepEqual(on('2026-12-31'), [700, 'Nov 1–30']);
  assert.deepEqual(on('2026-12-15'), [0, 'Nov 1–14']);
  const feb = daily([[[2026, 2, 28], 'BHD', 'SUPER PRUEBA', 700, 'Groceries'], [[2026, 3, 30], 'BHD', 'SUPER PRUEBA', 900, 'Groceries']], '2026-03-31');
  assert.match(feb.mail.text, /Feb 1–28/);
});

const RENT = [9, 10, 11].map(m => [[2026, m, 2], 'BHD', 'RENTA', 20000, 'Rent & housing']);
test('the 1st tells how the month ended: no fixed costs to come, nothing to do "by" a day that has passed', () => {
  const card = [{ bank: 'LAFISE', product: 'LAFISE_CLASICA', name: 'Clásica', rate: 0.1 }];   // RD$5,000 a month in restaurants, or nothing
  const rows = RENT.concat([[[2026, 11, 5], 'BHD', 'SUPER PRUEBA', 6000, 'Groceries'], [[2026, 12, 5], 'BHD', 'SUPER PRUEBA', 30000, 'Groceries'],
    [[2026, 12, 29], 'LAFISE', 'RESTAURANTE PRUEBA', 1000, 'Restaurants & cafés'], [[2026, 12, 20], 'BHD', 'MARIA PRUEBA', 500, '', 'Transfer']]);
  const eve = daily(rows, '2026-12-31', { netIncomeDop: 35000, cards: card }), first = daily(rows, '2027-01-01', { netIncomeDop: 35000, cards: card });
  // the 31st (about the 30th): a day is left, the rent may still be paid
  assert.equal(eve.s.pendingFixed, 20000);
  assert.match(eve.mail.text, /At this pace:/);
  assert.match(eve.mail.text, /This month so far: RD\$31,500/);
  assert.match(eve.mail.text, /RD\$4,000 more by Dec 31/);
  // the 1st (about the 31st)
  assert.deepEqual([first.s.pendingFixed, first.s.projected, first.s.mtd], [0, 31500, 31500]);
  assert.deepEqual(first.s.progress, []);
  const seen = first.mail.text + ' ' + first.mail.html.replace(/<[^>]+>/g, ' ') + ' ' + first.mail.preheader;
  assert.doesNotMatch(seen, /more by|by Dec 31|at this pace|this month|month-end|month elapsed|of the month gone|still open this/i);
  assert.match(first.mail.text, /December: RD\$31,500 \(90% of net income\) · Nov 1–30: RD\$26,000/);
  assert.match(first.mail.text, /December ended at RD\$31,500 — 90% of your net income\./);
  assert.match(first.mail.text, /Groceries: RD\$30,000 in December, above your usual month/);
  assert.match(first.mail.text, /1 transfer in December has no category/);
  assert.match(first.mail.html, /Left of net income/);
  assert.match(first.mail.html, /Where December went/);
  assert.match(first.mail.preheader, /90% of December's net income used$/);
  const over = daily(rows, '2027-01-01', { netIncomeDop: 30000 });
  assert.match(over.mail.html, /Over your net income/);
  assert.match(over.mail.text, /December ended at RD\$31,500 — 105% of your net income\./);
  assert.doesNotMatch(daily(rows, '2027-01-01').mail.html, /net income/i, 'no salary: nothing about it');
});

test('a card\'s minimum the month did not reach: until its last day the tip says how far; after it, only what a card did pay', () => {
  const LAFISE = { bank: 'LAFISE', product: 'LAFISE_CLASICA', name: 'Clásica', rate: 0.1 }, BHD = { bank: 'BHD', product: 'BHD_MIPAIS', name: 'Mi País', rate: 0.05 };
  const tips = (today, bank, cards) => { const [, , d] = new Date(new Date(today + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10).split('-').map(Number);
    return daily([[[2026, 12, 3], 'LAFISE', 'RESTAURANTE PRUEBA', 500, 'Restaurants & cafés'], [[2026, 12, d], bank, 'CAFE PRUEBA', 1500, 'Restaurants & cafés']], today, { cards }).s.tips.map(t => t.text); };
  assert.match(tips('2026-12-31', 'POPULAR', [LAFISE]).join(), /once the month reaches RD\$5,000 there/);
  assert.deepEqual(tips('2027-01-01', 'POPULAR', [LAFISE]), []);
  // paid with the card short of its minimum: while it can still get there no other card is better; then it earned nothing
  assert.deepEqual(tips('2026-12-31', 'LAFISE', [LAFISE, BHD]), []);
  assert.match(tips('2027-01-01', 'LAFISE', [LAFISE, BHD]).join(), /earn 5% with your BHD Mi País card/);
});

/* ---------- 19. a split purchase is one purchase ---------- */
const BIG = split([2026, 11, 9], 'BHD', 'MEGA PRUEBA', 'g1', [['Groceries', 4000], ['Shopping & home', 3500], ['Exclude', 500]]);
test('the monthly email: one payment, one purchase, one merchant; the biggest is the whole of what was yours', () => {
  const { m, mail } = monthly(BIG.concat([[[2026, 11, 12], 'BHD', 'MEGA PRUEBA', 1000, 'Groceries'], [[2026, 11, 15], 'LAFISE', 'FARMACIA PRUEBA', 5000, 'Health & pharmacy']]), '2026-12-01');
  assert.equal(m.spent, 13500, 'the Exclude part is not spending');
  assert.deepEqual([m.purchases, m.topMerchants.map(g => [g.merchant, g.count, g.total])], [3, [['MEGA PRUEBA', 2, 8500], ['FARMACIA PRUEBA', 1, 5000]]]);
  assert.deepEqual([m.biggest.merchant, m.biggest.amount], ['MEGA PRUEBA', 7500]);
  assert.deepEqual(m.topDays[0], { day: 9, amount: 7500, merchant: 'MEGA PRUEBA', merchantAmount: 7500 });
  assert.doesNotMatch(mail.text + mail.html, /↳|&#8627;/);
});

test('the daily email: one purchase; its parts are listed apart, each with its category; a big one is named once', () => {
  const day = split([2026, 12, 17], 'BHD', 'MEGA PRUEBA', 'g2', [['Groceries', 2000], ['Shopping & home', 2000]]);
  const history = []; for (let d = 1; d <= 16; d++) history.push([[2026, 12, d], 'BHD', 'COLMADO PRUEBA', 1000, 'Groceries']);
  const { s, mail } = daily(history.concat(day, [[[2026, 12, 17], 'BHD', 'CAFE PRUEBA', 300, 'Restaurants & cafés']]), '2026-12-18');
  assert.deepEqual([s.purchases, s.spent, s.items.length], [2, 4300, 3]);
  assert.match(mail.text, /Yesterday .*: RD\$4,300 · 2 purchases/);
  assert.deepEqual(s.sporadic, [{ merchant: 'MEGA PRUEBA', amount: 4000 }], 'four typical days in one purchase, although each part is two');
  // parts on their own days: a purchase on each
  const apart = split([2026, 12, 16], 'BHD', 'MEGA PRUEBA', 'g3', [['Groceries', 200, [2026, 12, 16]], ['Shopping & home', 300, [2026, 12, 17]]]);
  assert.equal(daily(apart, '2026-12-18').s.purchases, 1);
});

test('recurring charges: a part of a supermarket purchase is not one; a bill you split every month is', () => {
  const list = [];
  [8, 9, 10, 11].forEach(m => {
    list.push(...split([2026, m, 9], 'BHD', 'SUPER PRUEBA', 's' + m, [['Groceries', 4000 + m * 100], ['Health & pharmacy', 900]]));
    list.push(...split([2026, m, 5], 'BHD', 'INTERNET PRUEBA', 'i' + m, [['Phone & internet', 1000], ['Education & books', 800]]));
    list.push(...split([2026, m, 6], 'BHD', 'LUZ PRUEBA', 'l' + m, [['Utilities', 1500], ['Exclude', 1500]]));
  });
  const { m } = monthly(list, '2026-12-01');
  assert.deepEqual(m.recurring.map(x => [x.merchant, x.amount, x.isNew, x.change]), [['INTERNET PRUEBA', 1800, false, 0], ['LUZ PRUEBA', 1500, false, 0]]);
});

test('subscriptions: split or not, the same one as last month', () => {
  const cat = load().get('SUMMARY_SUBSCRIPTIONS_CATEGORY');
  const { m } = monthly([[[2026, 10, 3], 'BHD', 'MUSICA PRUEBA', 600, cat]].concat(split([2026, 11, 3], 'BHD', 'MUSICA PRUEBA', 'x1', [[cat, 300], ['Exclude', 300]])), '2026-12-01');
  assert.deepEqual(m.subscriptions.map(x => [x.merchant, x.recurring, x.total]), [['MUSICA PRUEBA', true, 300]]);
});

test('a promotion\'s minimum per purchase is of the whole purchase, not of each part', () => {
  const promo = { bank: 'BDI', id: 'p', title: 'Mega', cards: [], categories: [], merchants: ['MEGA PRUEBA'], rate: 0.2, days: [0, 1, 2, 3, 4, 5, 6], from: '2026-01-01', until: '2026-12-31', min: 3000, minPer: 'purchase', cap: null };
  const cards = [{ bank: 'BDI', rate: 0, name: 'Visa Clásica' }], parts = bank => split([2026, 12, 17], bank, 'MEGA PRUEBA', 'p1', [['Groceries', 2000], ['Shopping & home', 2000]]);
  assert.match(daily(parts('BHD'), '2026-12-18', { cards, promotions: [promo] }).s.tips.map(t => t.text).join(), /a promotion gave 20% back/);
  assert.equal(daily(parts('BDI'), '2026-12-18', { cards, promotions: [promo] }).s.cashbackEarned, 800);
  assert.equal(daily(parts('BDI'), '2026-12-18', { cards, promotions: [Object.assign({}, promo, { min: 5000 })] }).s.cashbackEarned, 0);
  // the card used gave 20% on the whole purchase: no tip to use one that gives 7% in supermarkets
  const two = cards.concat({ bank: 'BANESCO', product: 'BANESCO_SUPERCASHBACK', name: 'SuperCashback', rate: 0.07 });
  assert.deepEqual(daily(parts('BDI'), '2026-12-18', { cards: two, promotions: [promo] }).s.tips, []);
  assert.equal(daily(parts('BDI'), '2026-12-18', { cards: two }).s.tips.length, 1);
  const month = parts('BDI').map(r => [[2026, 11, 17]].concat(r.slice(1)));
  assert.equal(monthly(month, '2026-12-01', { cards, promotions: [promo] }).m.cashbackEarned, 800);
});

test('the cashback of a split purchase counts once: its parts, not also the row they come from', () => {
  // BHD pays 6% at Corripio, by the merchant's name: the row and its parts all have it
  const cards = [{ bank: 'BHD', product: 'BHD_MIPAIS', name: 'Mi País', rate: 0.05 }], list = split([2026, 12, 17], 'BHD', 'TIENDAS CORRIPIO', 'c1', [['Shopping & home', 600], ['Pets', 400]]);
  const { h, s } = daily(list, '2026-12-18', { cards });
  assert.equal(s.cashbackEarned, 60);
  const rows = h.plain(h.ctx.cardRows(sheet(h, list).slice(1), RATES, '2026-12-01', '2026-12-18'));   // the Dashboard's cards
  assert.deepEqual(rows.map(r => [r.day, r.bank, r.category, r.amount, r.whole]), [['2026-12-17', 'BHD', 'Shopping & home', 600, 1000], ['2026-12-17', 'BHD', 'Pets', 400, 1000]]);
  assert.equal(h.ctx.missedCashback(rows, cards, []).earned, 60);
  assert.deepEqual(h.plain(h.ctx.cardRows(sheet(h, [[[2026, 11, 30], 'BHD', 'A', 1, 'Pets'], [[2026, 12, 19], 'BHD', 'B', 1, 'Pets']]).slice(1), RATES, '2026-12-01', '2026-12-18')), []);
});
