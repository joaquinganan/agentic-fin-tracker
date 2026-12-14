'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.104: card rewards in the summaries — the billing cycle's minimums and caps, card payments due, cashback left on
// the table (programs and promotions), recurring charges, Monday's promotions of the week, the Dashboard's block.
const LAFISE = { bank: 'LAFISE', rate: 0.1, name: 'Clásica Mastercard', product: 'LAFISE_CLASICA', closeDay: 20, dueDay: 12 };
const BANESCO = { bank: 'BANESCO', rate: 0.07, name: 'Super Cashback', product: 'BANESCO_SUPERCASHBACK', closeDay: 18, dueDay: 10 };
const BDI = { bank: 'BDI', rate: 0, name: 'Visa Clásica', product: 'BDI_VISA_CLASICA', closeDay: 9, dueDay: 25 };
const row = (day, bank, merchant, category, amount, type) => ({ day, bank, merchant, category, amount, type: type || 'Transaction' });

// v1.1.128, on purpose: the banks compute the base cashback over the calendar month, not the billing cycle (reported):
// the progress counts from the 1st and runs to the month's last day; Nov 30 is the month before whatever the card's close.
test('rewards month: the calendar month, short months included', () => {
  const { ctx, plain } = load();
  assert.deepEqual(plain(ctx.rewardsMonth('2026-12-11')), { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(plain(ctx.rewardsMonth('2027-02-28')), { start: '2027-02-01', end: '2027-02-28' });
  assert.deepEqual(plain(ctx.rewardsMonth('2028-02-01')), { start: '2028-02-01', end: '2028-02-29' });
});

test('month progress: how far from a LAFISE minimum, a BANESCO cap reached; only this month, only that bank', () => {
  const { ctx, plain } = load();
  // LAFISE closes on the 20th: Nov 25 was in its December cycle, but not in December
  const rows = [row('2026-12-01', 'LAFISE', 'GAS EJEMPLO', 'Fuel & vehicle', 3200), row('2026-11-30', 'LAFISE', 'GAS EJEMPLO', 'Fuel & vehicle', 9000),
    row('2026-11-25', 'LAFISE', 'SALON EJEMPLO', 'Personal care', 900),
    row('2026-12-01', 'POPULAR', 'GAS EJEMPLO', 'Fuel & vehicle', 9000), row('2026-12-02', 'LAFISE', 'SALON EJEMPLO', 'Personal care', 1400),
    row('2026-12-01', 'BANESCO', 'SUPER EJEMPLO', 'Groceries', 72000), row('2026-12-03', 'BANESCO', 'EDE EJEMPLO', 'Utilities', 1000)];
  const p = plain(ctx.cycleProgress(rows, [LAFISE, BANESCO], '2026-12-10')).map(x => x.text);
  assert.deepEqual(p.length, 3);
  assert.match(p[0], /^LAFISE Clásica Mastercard · Salons & barbershops: RD\$1,400 of RD\$1,500 this month\. RD\$100 more by Dec 31 and it all earns 10% \(at least RD\$150 back\)/);
  assert.match(p[1], /^LAFISE Clásica Mastercard · Gas stations: RD\$3,200 of RD\$5,000/, 'Nov 30 was the month before; POPULAR is not LAFISE');
  assert.match(p[2], /^BANESCO Super Cashback · Supermarkets: cap reached \(RD\$5,000 back, RD\$72,000 spent\)\. Until Dec 31 another card/);
  assert.equal(plain(ctx.cycleProgress(rows, [Object.assign({}, LAFISE, { closeDay: null })], '2026-12-10')).length, 2, 'no statement day needed');
  assert.ok(!p.some(t => /Electricity/.test(t)), 'RD$70 back is far from its cap');
  assert.deepEqual(plain(ctx.cycleProgress(rows, [LAFISE, Object.assign({}, LAFISE, { name: 'Visa Gold', product: 'LAFISE_VISA_GOLD' })], '2026-12-10')), [],
    'two cards of one bank: purchases can\'t be told apart');
});

test('card payments due: the statement\'s balance until paid; the Wizard\'s day otherwise; nothing far away or paid', () => {
  const { ctx, plain } = load(), dues = { BDI: { cut: '2026-12-09', due: '2026-12-25', closing: 1980.4, minimum: 99.02 } };
  const notes = (today, payments) => plain(ctx.dueNotices([BDI, LAFISE], dues, payments || [], today)).map(x => x.text);
  assert.deepEqual(notes('2026-12-18'), []);
  assert.deepEqual(notes('2026-12-23'), ['BDI card payment due in 2 days (Dec 25): RD$1,980 (minimum RD$99), from the statement of Dec 9.']);
  assert.deepEqual(notes('2026-12-23', [{ day: '2026-12-20', bank: 'BDI', amount: 1980.4 }]), [], 'paid in full since the cut');
  assert.equal(notes('2026-12-23', [{ day: '2026-12-20', bank: 'BDI', amount: 1000 }]).length, 1, 'paid in part: still due');
  assert.deepEqual(notes('2027-01-10'), ['LAFISE card payment due in 2 days (Jan 12, the day in the Setup Wizard).']);
  assert.deepEqual(notes('2027-01-10', [{ day: '2027-01-02', bank: 'LAFISE', amount: 500 }]), [], 'paid in the last 20 days');
  assert.equal(plain(ctx.dueNotices([BDI], dues, [], '2026-12-25'))[0].tone, 'warn');
  assert.match(plain(ctx.dueNotices([BDI], dues, [], '2026-12-25'))[0].text, /due today/);
});

test('the statements give what to pay: BANESCO card (the date after the card name) and BDI card; kept per bank, newest wins', () => {
  const mock = makeServices(), h = load({ services: mock.services }), fs = require('fs'), path = require('path');
  const banesco = h.plain(h.ctx.parseBanescoCardStatement(fs.readFileSync(path.join(__dirname, 'fixtures', 'statements', 'banesco_card.txt'), 'utf8')));
  assert.ok(banesco.due && /^\d{4}-\d{2}-\d{2}$/.test(banesco.due.due) && banesco.due.closing === 5653.5, JSON.stringify(banesco.due));
  const bdi = h.plain(h.ctx.parseBDICardStatement(fs.readFileSync(path.join(__dirname, 'fixtures', 'bdi_estado_tarjeta_pdf.txt'), 'utf8')));
  assert.deepEqual(bdi.due, { cut: '2026-03-05', due: '2026-03-27', closing: 1580.5, minimum: null });
  h.ctx.rememberCardDue('BDI', bdi.due);
  h.ctx.rememberCardDue('BDI', Object.assign({}, bdi.due, { cut: '2026-02-05', closing: 1 }));
  assert.equal(h.plain(h.ctx.readCardDues()).BDI.closing, 1580.5, 'an older statement read again keeps the newer one');
});

test('cashback left on the table: the best of your cards per purchase — a program\'s rule (its minimum reached in the month) or the day\'s promotion', () => {
  const { ctx, plain } = load();
  const promos = ctx.parsePromotionJson(JSON.stringify({ version: 1, promotions: [{ id: 'p', bank: 'BDI', title: 'Fast food', cards: [], categories: [],
    merchants: ['PIZZA EJEMPLO'], rate: 0.2, days: [4], from: '2026-11-01', until: '2026-11-30', min: 500, minPer: 'purchase' }] })).promotions;
  const rows = [row('2026-11-26', 'POPULAR', 'PIZZA EJEMPLO', 'Restaurants & cafés', 1000), row('2026-11-27', 'POPULAR', 'PIZZA EJEMPLO', 'Restaurants & cafés', 1000),
    row('2026-11-05', 'POPULAR', 'SUPER EJEMPLO', 'Groceries', 2000), row('2026-11-06', 'POPULAR', 'GAS EJEMPLO', 'Fuel & vehicle', 3000),
    row('2026-11-19', 'POPULAR', 'PIZZA EJEMPLO', 'Restaurants & cafés', 400)];   // a Thursday, below RD$500 a purchase
  const m = plain(ctx.missedCashback(rows, [LAFISE, BANESCO, BDI], promos));
  assert.deepEqual(m.list.map(x => [x.label, x.best, Math.round(x.cashback)]), [
    ['PIZZA EJEMPLO', 'BDI Visa Clásica (promotion)', 200], ['SUPER EJEMPLO', 'BANESCO Super Cashback', 140]],
    'Thursday Nov 26: the promotion; Friday: LAFISE restaurants pays only from RD$5,000 in the month; gas below LAFISE\'s RD$5,000 earns nothing');
  assert.equal(Math.round(m.total), 340);
});

test('recurring charges: monthly and similar; new since last month; a price change; groceries that vary or repeat are not', () => {
  const { ctx, plain } = load();
  const rows = [];
  ['2026-08', '2026-09', '2026-10'].forEach(mk => rows.push(row(mk + '-03', 'LAFISE', 'STREAMING EJEMPLO', 'Subscriptions', 600)));
  rows.push(row('2026-11-03', 'LAFISE', 'STREAMING EJEMPLO', 'Subscriptions', 700));
  ['2026-09', '2026-10', '2026-11'].forEach(mk => rows.push(row(mk + '-15', 'BDI', 'GYM EJEMPLO', 'Gym', 2500)));
  ['2026-10', '2026-11'].forEach(mk => rows.push(row(mk + '-20', 'BDI', 'APP NUEVA', 'Subscriptions', 300)));
  [[1200, 5300, 800, 4100]].forEach(a => a.forEach((x, i) => rows.push(row('2026-' + (8 + i) + '-09', 'BANESCO', 'SUPER EJEMPLO', 'Groceries', x))));
  ['2026-08-02', '2026-09-02', '2026-09-20', '2026-10-02', '2026-11-02'].forEach(d => rows.push(row(d, 'BANESCO', 'COLMADO EJEMPLO', 'Groceries', 500)));
  ['2026-08', '2026-09', '2026-10'].forEach(mk => rows.push(row(mk + '-25', 'BDI', 'TIENDA EJEMPLO', 'Shopping & home', 1000)));
  rows.push(row('2026-11-25', 'BDI', 'TIENDA EJEMPLO', 'Shopping & home', 3000));   // three times last month's: a purchase, not a new price
  const r = plain(ctx.recurringCharges(rows, '2026-11')).map(x => [x.merchant, x.amount, x.change, x.isNew]);
  assert.deepEqual(r, [['GYM EJEMPLO', 2500, 0, false], ['STREAMING EJEMPLO', 700, 100, false], ['APP NUEVA', 300, 0, true]]);
});

test('promotions of the week: each with its days ("Thu–Sun", "every day"), best first', () => {
  const { ctx, plain } = load();
  const promos = ctx.parsePromotionJson(JSON.stringify({ version: 1, promotions: [
    { id: 'a', bank: 'BDI', title: 'Ruta', cards: [], categories: [], merchants: ['X'], rate: 0.2, days: [4, 5, 6, 0], from: '2026-01-01', until: '2026-12-31' },
    { id: 'b', bank: 'BDI', title: 'Zara', cards: [], categories: [], merchants: ['ZARA'], rate: 0.15, days: [1], from: '2026-01-01', until: '2026-12-31' },
    { id: 'c', bank: 'LAFISE', title: 'Sirena', cards: [], categories: [], merchants: ['SIRENA'], rate: 0.25, days: [], from: '2026-12-11', until: '2026-12-13' }] })).promotions;
  const w = plain(ctx.weekPromotions(promos, '2026-12-07', [BDI, LAFISE]));
  assert.deepEqual(w.map(x => [x.promo.title, x.days]), [['Sirena', 'Fri–Sun'], ['Ruta', 'Thu–Sun'], ['Zara', 'Mon']]);
  assert.equal(plain(ctx.weekPromotions(promos, '2026-12-14', [BDI]))[0].days, 'Thu–Sun');
});

test('the daily email: payments due, the cycle\'s progress, Monday\'s week; empty sections are left out', () => {
  const { ctx } = load();
  const base = { day: new Date(2026, 11, 13, 12), spent: 0, purchases: 0, received: 0, receivedCategories: [], items: [], openTransfers: [],
    mtdOpenCount: 0, recommendations: [], tips: [], last7: [0, 1, 2, 3, 4, 5, 6].map(i => ({ date: new Date(2026, 11, 7 + i, 12), amount: 0 })),
    mtdTop: [], typicalDay: null, historyDays: 0, sporadic: [], mtdPct: null, dayOfMonth: 13, daysInMonth: 31, elapsedPct: 0.4, mtd: 0, projected: 0 };
  const empty = ctx.buildDailySummaryEmail(base, {}).text;
  assert.ok(!/Last 7 days|Transfers to review|Card tips|Card payments due|Card rewards/.test(empty), empty);
  assert.ok(!/Last 7 days/.test(ctx.buildDailySummaryEmail(base, {}).html), 'a week of zeros: no chart');
  const full = ctx.buildDailySummaryEmail(Object.assign({}, base, { dues: [{ tone: 'warn', text: 'BDI card payment due tomorrow' }],
    progress: [{ tone: 'info', text: 'LAFISE · Gym: RD$1,000 of RD$1,500' }], mtdOpenCount: 2, mtdOpenTotal: 300,
    weekPromotions: [{ card: 'BDI Visa Clásica', days: 'Thu–Sun', promo: { rate: 0.2, title: 'Ruta', merchants: [], categories: [], until: '2026-12-31' } }] }), {});
  assert.match(full.text, /Card payments due:\n {2}• BDI card payment due tomorrow/);
  assert.match(full.text, /Card rewards this month:\n {2}• LAFISE · Gym/);
  // v1.1.135 (deliberate): grouped by card and rate, a line per merchant with its days
  assert.match(full.text, /Promotions this week:\n {2}BDI Visa Clásica \(all until Dec 31\):\n {4}20% back\n {6}• Ruta · Thu–Sun/);
  assert.match(full.text, /Transfers to review: none yesterday/, 'still open this month: the section stays');
  assert.ok(full.text.indexOf('Card payments due') < full.text.indexOf('This month') || !/This month/.test(full.text));
});

test('the monthly email: recurring charges and the recommendation on a new or pricier one', () => {
  const { ctx, plain } = load();
  const values = [new Array(15).fill('h')];
  const add = (y, m, d, merchant, amount) => { const r = new Array(15).fill(''); r[0] = new Date(y, m - 1, d, 12); r[1] = 'LAFISE'; r[2] = merchant; r[3] = amount;
    r[4] = 'DOP'; r[5] = 'Subscriptions'; r[11] = 'Transaction'; values.push(r); };
  [8, 9, 10].forEach(m => add(2026, m, 3, 'STREAMING EJEMPLO', 600)); add(2026, 11, 3, 'STREAMING EJEMPLO', 700);
  const m = ctx.computeMonthlySummary(values, { today: new Date(2026, 11, 1, 9), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0, cards: [] });
  assert.deepEqual(plain(m.recurring).map(x => [x.merchant, x.change]), [['STREAMING EJEMPLO', 100]]);
  assert.match(plain(m.recommendations).map(r => r.text).join('|'), /STREAMING EJEMPLO: RD\$600 → RD\$700\. Check that each is still worth it\./);
  assert.match(ctx.buildMonthlySummaryEmail(m, {}).text, /Recurring charges: STREAMING EJEMPLO RD\$700 \(was RD\$600\)/);
});

test('the Dashboard\'s block: written by the build and by each daily run, under its named range', () => {
  const mock = makeServices({ ui: true });
  mock.services.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ version: 1, promotions: [
    { id: 'c', bank: 'LAFISE', title: 'Sirena', cards: [], categories: [], merchants: ['SIRENA'], rate: 0.25, days: [], from: '2026-01-01', until: '2099-12-31', cap: 2000 }] }) }) };
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', JSON.stringify([{ bank: 'LAFISE', product: 'LAFISE_CLASICA', closeDay: 20, dueDay: 12 }])]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  const range = mock.ss.getRangeByName('DASH_PROMOS'), dash = range.getSheet(), r = range.getRow();   // v1.1.109: on the Cards sheet
  assert.equal(dash.getName(), 'Cards');
  // v1.1.106: by month — B card · C promotion · G % · H when · K terms
  assert.deepEqual([2, 3, 7, 8, 11].map(c => dash.getRange(r, c).getValue()), ['LAFISE Clásica Mastercard', 'Sirena', 0.25, 'every day', 'cap RD$2,000']);
  assert.equal(dash.getRange(r + 1, 2).getValue(), '');
  assert.equal(h.ctx.refreshDashboardPromotions([]), 1);
  assert.equal(dash.getRange(r, 2).getValue(), 'No promotion of your cards this month');
  assert.equal(dash.getRange(r, 3).getValue(), '');
});

test('a card statement email keeps what to pay for the daily summary (the whole path)', () => {
  const mock = makeServices(), h = load({ services: mock.services });
  h.ctx.statementPdfText = () => require('./harness').fixture('bdi_estado_tarjeta_pdf');
  const message = { getId: () => 'm1', getFrom: () => 'BDI Estados <estados@bdi.com.do>', getDate: () => h.date(2026, 3, 8, 10),
    getSubject: () => 'Estado de Cuenta BDI VISA CLASICA BDI al corte jueves 5 de marzo de 2026', getPlainBody: () => 'Anexo', getBody: () => '',
    getThread: () => null, getAttachments: () => [{ getContentType: () => 'application/pdf', getName: () => 'a.pdf', copyBlob: () => ({}) }] };
  assert.equal(h.ctx.parseEmailMessage(message, {}, h.ctx.newParseStats()).status, 'ok');
  assert.deepEqual(h.plain(h.ctx.readCardDues()).BDI, { cut: '2026-03-05', due: '2026-03-27', closing: 1580.5, minimum: null });
});
