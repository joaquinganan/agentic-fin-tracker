'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.187: the points of the Dec 23 regression that can damage data — who sent an email, texts that are formulas, a bank's
// reply saved again, a broker deposit counted twice, rows lost when a run is cut. Everything is invented.
const NOW = '2026-12-18';
function book(o = {}) {
  const mock = makeServices({ ui: true, threads: o.threads || [] });
  const h = load({ services: mock.services, now: NOW });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BHD":true,"BANESCO":true}'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP']]
    .forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const rows = (name, width) => { const s = mock.ss.getSheetByName(name); return s ? h.plain(s._rows(width)) : []; };
  return { h, mock, rows, day: v => h.ctx.normalizeDateForCompare(v) };
}
const parser = h => (subject, from, body) => h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject, from, body, date: h.date(2026, 12, 3, 18) }), {}, h.ctx.newParseStats()));

/** The run stopped by Apps Script right before its write number k: that one and every later one never happen. */
function cutAt(mock, k, fn) {
  const sheet = mock.ss.sheets[0], R = Object.getPrototypeOf(sheet.getRange(1, 1)), S = Object.getPrototypeOf(sheet);
  const saved = [];
  let n = 0;
  [[R, ['setValues', 'setValue', 'setFormula', 'setFormulas', 'clearContent', 'sort']], [S, ['clear', 'appendRow', 'deleteRow']]].forEach(([proto, names]) => names.forEach(name => {
    const real = proto[name];
    saved.push([proto, name, real]);
    proto[name] = function (...args) { if (n++ >= k) throw new Error('CUT'); return real.apply(this, args); };
  }));
  try { fn(); } catch (error) { if (!/CUT/.test(String(error))) throw error; }
  finally { saved.forEach(([proto, name, real]) => { proto[name] = real; }); }
  return n > k;   // whether it was cut
}
/** Cuts a fresh book's `run` before each of its writes, up to `most`, and checks what is left. */
function atEveryCut(make, run, check, most = 400) {
  let k = 0;
  for (; k < most; k++) {
    const b = make();
    const cut = cutAt(b.mock, k, () => run(b));
    check(b, 'cut before write ' + (k + 1), k);
    if (!cut) break;
  }
  assert.ok(k > 0, 'it was cut at least once');
}

/* ---------- who sent it ---------- */
const BHD = ['Transacciones entre mis productos', fixture('bhd_transfer_self')];

test('an email is a bank\'s only by the domain of its address, never by the name it shows', () => {
  const { h } = book(), parse = parser(h);
  assert.equal(parse(BHD[0], 'BHD <Alertas@bhd.com.do>', BHD[1]).status, 'ok');
  assert.equal(parse(BHD[0], 'Alertas@bhd.com.do', BHD[1]).status, 'ok', 'an address without a name');
  assert.equal(parse(BHD[0], 'BHD <alertas@correo.bhd.com.do>', BHD[1]).status, 'ok', 'a subdomain is the bank\'s too');
  ['"Alertas@bhd.com.do" <someone@example.com>', 'Alertas@bhd.com.do <someone@example.com>', '"BHD <Alertas@bhd.com.do>" <someone@example.com>',
    'BHD <alertas@bhd.com.do.example.com>', 'BHD <alertas@otrobhd.com.do>', 'BHD <bhd.com.do@example.com>', ''].forEach(from => {
    const r = parse(BHD[0], from, BHD[1]);
    assert.deepEqual([r.status, r.items.length], ['skipped', 0], from);
  });
});

test('every address the tracker searches in Gmail is accepted as that bank\'s', () => {
  const { h } = book(), banks = h.get('BANK_PATTERNS');
  let n = 0;
  Object.keys(banks).forEach(b => (banks[b].searchQuery.match(/from:[^\s)]+/g) || []).forEach(f => {
    const a = f.slice(5), address = a.includes('@') ? a : 'avisos@' + a;
    assert.equal(h.ctx.bankOfSender('Un nombre <' + address + '>'), b, address);
    n++;
  }));
  assert.ok(n >= 18, String(n));
});

test('the same for HAPI, the funds, Uber and a statement the bank sends by hand', () => {
  const { h, mock } = book();
  const html = '<p>Order type: Market Buy/Sell: Buy</p>';
  const msg = (id, from, subject) => ({ getId: () => id, getFrom: () => from, getSubject: () => subject, getDate: () => h.date(2026, 12, 10), getPlainBody: () => 'x', getBody: () => html,
    getAttachments: () => [], isUnread: () => true });
  mock.gmail.threads.push(fakeThread('t1', [msg('m1', '"no-reply@hapi.trade" <someone@example.com>', 'Order Executed')]),
    fakeThread('t2', [msg('m2', '"estadodecuenta@afppopular.com.do" <someone@example.com>', 'Notificación de Balance')]),
    fakeThread('t3', [msg('m3', 'Otro <otro@bhd.com.do> notificacionesbhdfondos@bhd.com.do <avisos@bhd.com.do>', 'Extracto')]));
  const range = { start: h.date(2026, 12, 1), endExclusive: h.date(2026, 12, 31) };
  const broker = h.ctx.captureBrokerEmails(range), funds = h.ctx.captureFundStatements(range, new Set(), []);
  assert.deepEqual([broker.unparsed, broker.parsed, funds.unparsed, funds.parsed], [0, 0, 0, 0], 'none of them is read');
  assert.equal(h.ctx.senderIs('HAPI <no-reply@hapi.trade>', 'hapi.trade'), true);
  assert.equal(h.ctx.senderIs('BHD Fondos <NotificacionesBHDFondos@bhd.com.do>', 'notificacionesbhdfondos@bhd.com.do'), true);
  assert.equal(h.ctx.senderIs('Uber Receipts <noreply@uber.com>', 'uber.com'), true);
  assert.equal(h.ctx.senderIs('"uber.com" <someone@example.com>', 'uber.com'), false);
  // by hand: any address of the bank with its PDF, never someone else's
  const byHand = from => h.ctx.isStatementEmail({ getSubject: () => 'RE: Estados de Cuenta - Cuentas Digitales', getFrom: () => from, getAttachments: () => [{ getName: () => 'a.pdf', getContentType: () => 'application/pdf' }] });
  assert.deepEqual([byHand('Ana <aejemplo@bdi.com.do>'), byHand('"aejemplo@bdi.com.do" <someone@example.com>')], [true, false]);
});

/* ---------- a text is never a formula ---------- */
test('a text of an email that starts like a formula is saved as text, in every sheet', () => {
  const { h, mock, rows } = book();
  const item = o => Object.assign({ date: h.date(2026, 12, 3), bank: 'BHD', merchant: 'TIENDA', amount: 100, currency: 'DOP', category: '', description: 'TIENDA', subject: 's',
    timestamp: 't', isCredit: false, isCashback: false, type: 'Transfer', messageId: 'm1_0', txRef: '' }, o);
  const BAD = '=HYPERLINK("http://example.com","PAGO")', SAFE = BAD.slice(1);
  h.ctx.saveTransactions([item({ merchant: BAD, description: BAD, subject: '+IMPORTXML("x")' }), item({ messageId: 'm2_0', merchant: ' \t=A1', description: "'=A1", subject: '-A1' }),
    item({ messageId: 'm3_0', merchant: '@CASA - BAR 1+1=2', description: '@CASA - BAR 1+1=2', amount: -5 })]);
  const tx = rows('Transactions', 15);
  assert.deepEqual(tx.map(r => [r[2], r[6], r[7]]), [[SAFE, SAFE, 'IMPORTXML("x")'], ['A1', 'A1', 'A1'], ['@CASA - BAR 1+1=2', '@CASA - BAR 1+1=2', 's']]);
  assert.equal(tx[2][3], -5, 'a negative amount is a number, not a text');
  h.ctx.recategorizeAllTransactions('user@example.com');
  h.ctx.recordUnrecognized([{ id: 'u1', date: h.date(2026, 12, 3), bank: 'BHD', subject: BAD, reason: 'Amount not found', snippet: ' = 1+1 hola' }], [], h.date(2026, 12, 3));
  h.ctx.saveInvestmentEvents([{ date: h.date(2026, 12, 3), account: 'IBKR', type: 'Fee', amount: 1, notes: BAD, id: 'x1' }, { date: h.date(2026, 12, 3), account: 'IBKR', type: 'Fee', amount: -2, notes: 'ok', id: 'x2' }]);
  const u = rows('Unrecognized', 10)[0];
  assert.deepEqual([u[2], u[4], u[5]], [SAFE, '1+1 hola', '=HYPERLINK("https://mail.google.com/mail/u/0/#all/u1","Open")'], 'its own link stays a link');
  assert.deepEqual(rows('Investment Ledger', 12).map(r => [r[6], r[10]]).sort(), [[-2, 'ok'], [1, SAFE]]);
  const formulas = mock.ss.sheets.filter(s => ['Transactions', 'Bank Transfers', 'Raw_BHD', 'Investment Ledger'].includes(s.getName()))
    .flatMap(s => [...s.cells.values()].filter(v => typeof v === 'string' && /^\s*['=+-]/.test(v)));
  assert.deepEqual(formulas, []);
});

test('nor is a title of the shared promotions list', () => {
  const { h, mock } = book();
  h.ctx.buildOrRefreshDashboard();
  const promo = h.ctx.parsePromotionJson(JSON.stringify({ version: 1, promotions: [{ id: 'p', bank: 'BHD', title: '=IMPORTXML("x")', cards: [], categories: [], merchants: ['TIENDA'],
    rate: 0.2, days: [], from: '2026-12-01', until: '2026-12-31' }] })).promotions;
  const card = mock.ss.getSheetByName('Configuration');
  card.appendRow(['cards', JSON.stringify([{ bank: 'BHD', product: 'other', name: 'Mi tarjeta', cashback: 0.01 }])]);
  assert.ok(h.ctx.refreshDashboardPromotions(promo) > 0);
  const texts = mock.ss.sheets.flatMap(s => [...s.cells.values()]).filter(v => /IMPORTXML/.test(String(v)));
  assert.deepEqual(texts, ['IMPORTXML("x")']);
});

test('Unrecognized: a row not seen in this run keeps its link (Sheets gives back only its text, "Open")', () => {
  const { h, mock, rows } = book();
  h.ctx.recordUnrecognized([{ id: 'u1', date: h.date(2026, 12, 3), bank: 'BHD', subject: 's', reason: 'r', snippet: 'x' },
    { id: 'typed:a', date: h.date(2026, 12, 2), bank: 'Bank Transfers', subject: 's', reason: 'r', snippet: 'x' }], [], h.date(2026, 12, 3));
  mock.ss.getSheetByName('Unrecognized').getRange(2, 6).setValue('Open');   // what getValues() gives for a HYPERLINK
  h.ctx.recordUnrecognized([], [], h.date(2026, 12, 4));
  assert.deepEqual(rows('Unrecognized', 6).map(r => r[5]), ['=HYPERLINK("https://mail.google.com/mail/u/0/#all/u1","Open")', '']);
});

/* ---------- a reply is a conversation ---------- */
test('a bank\'s reply or forward that quotes an alert is not saved again', () => {
  const { h } = book(), parse = parser(h);
  const FROM = 'Banesco <notificaciones@banesco.com.do>', body = fixture('banesco_consumo_hola_plaza');
  assert.equal(parse('Alerta de Consumo Banesco RD', FROM, body).items.length, 1);
  ['RE: Alerta de Consumo Banesco RD', 'Re: Alerta de Consumo Banesco RD', 'RV: Alerta de Consumo Banesco RD', 'Fwd: Alerta de Consumo Banesco RD'].forEach(s => {
    const r = parse(s, FROM, 'Saludos, le confirmamos el consumo.\n' + body);
    assert.deepEqual([r.status, r.items.length], ['filtered', 0], s);
  });
  // v1.1.60 stays: a footer that only mentions a non-transactional phrase doesn't hide a purchase
  const phrase = h.plain(h.get('NON_TRANSACTIONAL_KEYWORDS'))[0];
  assert.equal(parse('Alerta de Consumo Banesco RD', FROM, body + '\n' + phrase).items.length, 1);
});

/* ---------- a broker deposit counts once ---------- */
const deposit = (h, o = {}) => h.ctx.transactionToRow(Object.assign({ date: h.date(2026, 12, 3), bank: 'BHD', merchant: 'OUROSR EJEMPLO', amount: 6000, currency: 'DOP', category: 'Investments & savings',
  description: 'OUROSR EJEMPLO', subject: 's', timestamp: 't', isCredit: false, isCashback: false, type: 'Transfer', messageId: 'm9_0', txRef: '' }, o));

test('a transfer to the broker shared with Split is one deposit, the whole transfer; the parts a version before saved go away', () => {
  const { h, mock, rows } = book();
  mock.ss.getSheetByName('Transactions').getRange(2, 1, 1, 15).setValues([deposit(h)]);
  h.ctx.runInvestmentsStep(null);
  const deposits = () => rows('Investment Ledger', 12).filter(r => r[2] === 'Deposit').map(r => [r[6], r[11]]);
  assert.deepEqual(deposits(), [[6000, 'bank:m9_0']]);
  assert.equal(h.plain(h.ctx.saveSplit('m9_0', [{ category: 'Investments & savings', amount: 4500 }, { category: 'Gifts & donations', amount: 1500 }])).ok, true);
  // the two rows v1.1.186 added, and one typed by hand that must stay
  const led = mock.ss.getSheetByName('Investment Ledger');
  led.getRange(3, 1, 3, 12).setValues([['split:m9_0:1', 4500], ['', 77], ['split:m9_0:2', 1500]].map(([id, amount]) => [h.date(2026, 12, 3), 'HAPI', 'Deposit', '', '', '', amount, '', 'DOP', 'bank', '', id && 'bank:' + id]));
  h.ctx.runInvestmentsStep(null);
  assert.deepEqual(deposits().sort((a, b) => b[0] - a[0]), [[6000, 'bank:m9_0'], [77, '']]);
  assert.ok(h.logs.some(l => /2 deposit row\(s\).*split/i.test(l)));
});

const led = (h, day, account, type, o = {}) => [h.date(2026, 12, day), account, type, o.t || '', o.q || '', o.p || '', o.amount || '', o.fee || '', o.cur || 'USD', o.source || 'manual', o.notes || '', o.id || ''];
function invBook(make) {
  const b = book(), sheet = b.h.ctx.getOrCreateLedgerSheet(), list = make(b.h);
  sheet.getRange(2, 1, list.length, 12).setValues(list);
  return b;
}

test('an account written with other capitals or spaces is the same account: its positions, cash and balance count once', () => {
  const b = invBook(h => [led(h, 1, 'Hapi ', 'Snapshot', { t: 'AAPL', q: 10, p: 100, amount: 900 }), led(h, 1, 'Hapi ', 'Snapshot', { t: 'CASH', amount: 500 }),
    led(h, 5, 'HAPI', 'Buy', { t: 'AAPL', q: 2, p: 110, amount: 220, id: 'gmail:a' }), led(h, 2, 'My Fund', 'Valuation', { amount: 1000 }), led(h, 9, 'my  FUND', 'Valuation', { amount: 1100 })]);
  const { h, rows, mock } = b;
  h.ctx.readInvestmentAccounts();
  const acc = mock.ss.getSheetByName('Investment Accounts');
  acc.getRange(acc.getLastRow() + 1, 1, 1, 5).setValues([['MY fund', 'Fund', '', '', '']]);
  const r = h.plain(h.ctx.refreshHoldings());
  assert.deepEqual(r.positions.map(p => [p.account, p.ticker, p.qty, p.cost]), [['HAPI', 'AAPL', 12, 1120]], 'the tracker\'s own name');
  assert.deepEqual(r.cash.map(c => [c.account, c.amount]), [['HAPI', 280]]);
  assert.deepEqual(r.valuations.map(v => [v.account, v.value]), [['MY fund', 1100]], 'the name in Investment Accounts, the last balance');
  assert.deepEqual(rows('Portfolio History', 7).map(x => [x[1], x[2]]).sort(), [['HAPI', 'AAPL'], ['HAPI', 'CASH'], ['MY fund', ''], ['TOTAL', '']]);
  assert.deepEqual(rows('Investment Ledger', 2).map(x => x[1]).sort(), ['HAPI', 'Hapi ', 'My Fund', 'Hapi ', 'my  FUND'].sort(), 'the rows are not touched');
});

test('… also in the days Portfolio History already has, the deposit notices, IBKR, Start here and the windows', () => {
  const b = invBook(h => [led(h, 1, 'Hapi', 'Snapshot', { t: 'AAPL', q: 10, p: 100, amount: 900 }), led(h, 8, 'Hapi', 'Deposit', { amount: 50 }),
    led(h, 10, 'HAPI', 'Notice', { id: 'gmail:n1' }), led(h, 2, 'Ibkr', 'Snapshot', { t: 'VOO', q: 1, p: 500, amount: 500 })]);
  const { h, mock } = b, header = h.plain(h.get('HISTORY_HEADERS'));
  const sheet = mock.ss.insertSheet('Portfolio History');
  sheet.getRange(1, 1, 5, 7).setValues([header, [h.date(2026, 12, 17), 'Hapi', 'AAPL', 10, 100, 1000, ''], [h.date(2026, 12, 17), 'TOTAL', '', '', '', 1000, ''],
    [h.date(2026, 12, 18), 'HAPI', 'AAPL', 10, 103, 1030, 0.03], [h.date(2026, 12, 18), 'TOTAL', '', '', '', 1030, '']]);
  const brief = h.plain(h.ctx.investmentsReportData('daily', { rates: { USD: 60 } }));
  assert.deepEqual([Math.round(brief.change), brief.added], [30, []], 'the day before had the same account');
  assert.deepEqual(h.plain(h.ctx.checkDepositNotices(h.ctx.readLedger(mock.ss.getSheetByName('Investment Ledger')))).missing, []);
  const values = h.ctx.readLedger(mock.ss.getSheetByName('Investment Ledger'));
  assert.deepEqual([...new Set(h.plain(values).slice(1).map(r => r[1]))].sort(), ['HAPI', 'IBKR']);
  const status = h.plain(h.ctx.startHereStatus());
  assert.doesNotMatch(JSON.stringify(status), /\b(Hapi|Ibkr)\b/);
  h.ctx.openPortfolioPasteDialog();
  const known = mock.ui.dialogs.pop().html;
  assert.ok(known.includes('HAPI') && !known.includes('Hapi"') && !known.includes('Ibkr'));
});

test('a savings account whose name has two spaces in Investment Accounts is still a savings account', () => {
  const { h, mock } = invBook(h => [led(h, 1, 'BDI Savings', 'Valuation', { amount: 1000 }), led(h, 1, 'My Fund', 'Valuation', { amount: 300 })]);
  h.ctx.readInvestmentAccounts();
  const acc = mock.ss.getSheetByName('Investment Accounts');
  acc.getRange(acc.getLastRow() + 1, 1, 1, 5).setValues([['BDI  Savings', 'Savings', '', '', '']]);
  const r = h.plain(h.ctx.refreshHoldings());
  assert.deepEqual([r.savings.map(s => s.value), r.valuations.map(v => v.account)], [[1000], ['My Fund']]);
});

test('an account of yours called Total never touches the history\'s TOTAL rows', () => {
  const { h } = book();
  const names = h.ctx.accountNames([['Date', 'Account'], ['x', 'Total']], []);
  assert.deepEqual(h.plain(h.ctx.sameAccountNames([['Date', 'Account'], ['x', 'TOTAL'], ['x', 'total']], 1, names)).map(r => r[1]), ['Account', 'TOTAL', 'Total']);
});

/* ---------- a run cut anywhere loses nothing ---------- */
test('Portfolio History: cut at any write, every earlier day is still there, once', () => {
  const v = n => Array.from({ length: n }, (_, i) => ({ account: 'HAPI', ticker: 'T' + i, qty: 1, price: 10, value: 10, dayChange: '' }));
  const make = () => { const b = book(); ['2026-12-14', '2026-12-15', '2026-12-16'].forEach(d => b.h.ctx.recordPortfolioHistory(v(3), d)); return b; };
  const count = b => { const c = {}; b.rows('Portfolio History', 7).forEach(r => { const d = b.day(r[0]); c[d] = (c[d] || 0) + 1; }); return c; };
  atEveryCut(make, b => b.h.ctx.recordPortfolioHistory(v(3), '2026-12-17'), (b, at) => {
    const c = count(b);
    assert.deepEqual([c['2026-12-14'], c['2026-12-15'], c['2026-12-16']], [4, 4, 4], at);
  });
  // the same day again, with fewer positions: no row of before is left behind
  atEveryCut(make, b => b.h.ctx.recordPortfolioHistory(v(1), '2026-12-16'), (b, at) => {
    const c = count(b);
    assert.deepEqual([c['2026-12-14'], c['2026-12-15'], c['2026-12-16'] === 4 || c['2026-12-16'] === 2], [4, 4, true], at);
  });
  const b = make(); b.h.ctx.recordPortfolioHistory(v(1), '2026-12-16');
  assert.deepEqual(count(b), { '2026-12-14': 4, '2026-12-15': 4, '2026-12-16': 2 });
});

test('Unrecognized: cut at any write, your "Ignore" is still there', () => {
  const entry = (h, id) => ({ id, date: h.date(2026, 12, 3), bank: 'BHD', subject: 's ' + id, reason: 'r', snippet: 'x' });
  const make = () => { const b = book(); b.h.ctx.recordUnrecognized([entry(b.h, 'a'), entry(b.h, 'b')], [], b.h.date(2026, 12, 4));
    const s = b.mock.ss.getSheetByName('Unrecognized'); s.getRange(b.rows('Unrecognized', 10).findIndex(r => r[9] === 'a') + 2, 7).setValue('Ignore'); return b; };
  atEveryCut(make, b => b.h.ctx.recordUnrecognized([entry(b.h, 'c')], ['b'], b.h.date(2026, 12, 5)), (b, at) => {
    assert.deepEqual(b.rows('Unrecognized', 10).filter(r => r[9] === 'a').map(r => r[6]), ['Ignore'], at);
  });
  const b = make(); b.h.ctx.recordUnrecognized([], ['a', 'b'], b.h.date(2026, 12, 5));
  assert.deepEqual(b.rows('Unrecognized', 10), [], 'and rows read cleanly still go away');
});

const typedBook = () => {
  const b = book();
  b.h.ctx.getOrCreateTransfersSheet('Bank Transfers'); b.h.ctx.getOrCreateTransfersSheet('Incoming Transfers');
  b.mock.ss.getSheetByName('Bank Transfers').getRange(2, 1, 2, 6).setValues([['2026-12-10', 'POPULAR', 'ANA PRUEBA', 'Groceries', 1250, 'DOP'], ['2026-12-11', 'POPULAR', '', '', 90, 'DOP']]);
  b.mock.ss.getSheetByName('Incoming Transfers').getRange(2, 1, 1, 6).setValues([['2026-12-12', 'BANESCO', 'LUIS PRUEBA', '', 700, 'DOP']]);
  return b;
};
const TYPED = [['ANA PRUEBA', 1250, 'Groceries'], ['Added by hand', 90, ''], ['LUIS PRUEBA', -700, '']];

test('transfers typed by hand: cut at any write, the next run has each of them, once', () => {
  atEveryCut(typedBook, b => b.h.ctx.recategorizeAllTransactions('user@example.com'), (b, at) => {
    for (const t = Date.now(); Date.now() - t < 2;);   // the next run is never in the same millisecond (their ids carry it)
    b.h.ctx.recategorizeAllTransactions('user@example.com');
    assert.deepEqual(b.rows('Transactions', 15).map(r => [r[2], r[3], r[5]]).sort(), TYPED.slice().sort(), at);
    assert.deepEqual([b.rows('Bank Transfers', 8).length, b.rows('Incoming Transfers', 8).length], [2, 1], at);
  });
});

test('transfers typed by hand stay in their sheet when saving fails, and when you split another row before the next run', () => {
  const b = typedBook();
  b.h.get('var __save = saveTransactions; saveTransactions = t => ({ success: 0, failed: t.length, duplicates: 0, rows: [] })');
  b.h.ctx.recategorizeAllTransactions('user@example.com');
  assert.deepEqual([b.rows('Bank Transfers', 8).map(r => r[4]), b.rows('Incoming Transfers', 8).map(r => r[4])], [[1250, 90], [700]]);
  b.h.get('saveTransactions = __save');
  b.h.ctx.recategorizeAllTransactions('user@example.com');
  assert.equal(b.rows('Transactions', 15).length, 3, 'saved by the next one');

  const c = typedBook();
  c.mock.ss.getSheetByName('Transactions').getRange(2, 1, 1, 15).setValues([deposit(c.h, { merchant: 'SUPER EJEMPLO', description: 'SUPER EJEMPLO', type: 'Transaction', category: 'Groceries', messageId: 'm7_0' })]);
  assert.equal(c.h.plain(c.h.ctx.saveSplit('m7_0', [{ category: 'Groceries', amount: 4000 }, { category: 'Shopping & home', amount: 2000 }])).ok, true);
  const names = () => c.rows('Bank Transfers', 8).concat(c.rows('Incoming Transfers', 8)).map(r => r[4]).sort((x, y) => x - y);
  assert.deepEqual(names(), [90, 700, 1250], 'after a split');
  assert.deepEqual(c.rows('Bank Transfers', 8).map(r => c.day(r[0])), ['2026-12-11', '2026-12-10'], 'newest first');
  c.mock.ss.getSheetByName('Bank Transfers').getRange(4, 1, 1, 6).setValues([['2026-12-13', 'POPULAR', 'OTRA PRUEBA', '', 33, 'DOP']]);
  assert.equal(c.h.plain(c.h.ctx.removeSplit('m7_0')).ok, true);
  assert.deepEqual(names(), [33, 90, 700, 1250], 'after undoing it');
  c.h.ctx.recategorizeAllTransactions('user@example.com');
  assert.equal(c.rows('Transactions', 15).length, 5);
});

test('Raw_ sheets: cut at any write, the notes you typed are still there after the next run', () => {
  const make = () => {
    const b = book(), buy = (id, day) => deposit(b.h, { date: b.h.date(2026, 12, day), merchant: 'SUPER ' + id, description: 'SUPER ' + id, type: 'Transaction', category: 'Groceries', messageId: id });
    b.mock.ss.getSheetByName('Transactions').getRange(2, 1, 2, 15).setValues([buy('A', 4), buy('B', 3)]);
    b.h.ctx.recategorizeAllTransactions('user@example.com');
    b.mock.ss.getSheetByName('Raw_BHD').getRange(2, 7, 2, 1).setValues([['mi nota'], ['otra']]);
    return b;
  };
  atEveryCut(make, b => b.h.ctx.recategorizeAllTransactions('user@example.com'), (b, at) => {
    b.h.ctx.recategorizeAllTransactions('user@example.com');
    assert.deepEqual(b.rows('Raw_BHD', 8).map(r => [r[2], r[6]]), [['SUPER A', 'mi nota'], ['SUPER B', 'otra']], at);
  });
});

test('Paste a portfolio: cut at any write, the ledger keeps every other row, and a whole snapshot', () => {
  const PASTE = ['GOOGL', '2.5', '$800.00', '+$150.00 (+23.08%)'].join('\n');
  const make = () => invBook(h => [led(h, 5, 'HAPI', 'Buy', { t: 'AAPL', q: 2, p: 110, amount: 220, id: 'gmail:a' }), led(h, 3, 'Fund', 'Valuation', { amount: 1000 }),
    led(h, 10, 'HAPI', 'Snapshot', { t: 'AAPL', q: 2, p: 100, amount: 200 }), led(h, 10, 'HAPI', 'Snapshot', { t: 'MSFT', q: 1, p: 300, amount: 300 })]);
  atEveryCut(make, b => b.h.ctx.savePortfolioPaste({ account: 'HAPI', date: '2026-12-10', text: PASTE }), (b, at) => {
    const rows = b.rows('Investment Ledger', 12);
    assert.deepEqual(rows.filter(r => r[2] !== 'Snapshot').map(r => r[2]).sort(), ['Buy', 'Valuation'], at);
    const snap = rows.filter(r => r[2] === 'Snapshot').map(r => r[3]).sort().join();
    assert.ok(snap === 'AAPL,MSFT' || snap === 'GOOGL', at + ': ' + snap);
  }, 12);
});

test('Setup Wizard: cut at any write, the configuration is the one before or the new one, never none', () => {
  const INPUT = { email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'auto', deductions: { ARS: 0, AFP: 0, ISR: 0, taxRate: 0 },
    banksToTrack: { LAFISE: true, BHD: true }, notify: { enabled: false }, timestamp: '2026-12-18T12:00:00Z' };
  const seen = new Set();
  atEveryCut(book, b => b.h.ctx.saveSetupConfig(INPUT), (b, at) => {
    const c = b.h.ctx.getConfig();
    assert.ok(c && c.email, at);
    const key = c.email + ' ' + c.monthlyIncome;
    assert.ok(['user@example.com 80000', 'owner@example.com 50000'].includes(key), at + ': ' + key);
    seen.add(key);
  }, 10);
  assert.equal(seen.size, 2);
  // a shorter configuration leaves nothing of the longer one
  const b = book(), cfg = b.mock.ss.getSheetByName('Configuration');
  for (let i = 0; i < 40; i++) cfg.appendRow(['old key ' + i, i, 'extra']);
  b.h.ctx.saveSetupConfig(INPUT);
  assert.deepEqual([...cfg.cells.values()].filter(v => /^old key|^extra/.test(String(v))), []);
});

test('Dashboard: cut at any point of a rebuild, the next one has the rates, the month and the cards you typed', () => {
  const { h, mock } = book(), ss = mock.ss, props = mock.services.PropertiesService.getScriptProperties();
  h.ctx.buildOrRefreshDashboard();
  const cell = name => ss.getRangeByName(name), day = () => h.plain(h.ctx.normalizeDateForCompare(cell('RATE_UPDATED').getValue()));
  const note = () => cell(h.get('DASH_NAMES').cards).getValues()[0];
  const type = () => {
    cell('RATE_USD').setValue(55.5); cell('RATE_UPDATED').setValue(h.date(2026, 12, 1)); cell(h.get('DASH_NAMES').month).setValue('March');
    const cards = cell(h.get('DASH_NAMES').cards), rows = cards.getValues();
    rows[0] = ['Mi tarjeta', 0.01, 'Day 5', 'Day 25', 'una nota mía']; cards.setValues(rows);   // typed: none in the Setup Wizard
  };
  type();
  h.ctx.buildOrRefreshDashboard();
  const whole = JSON.stringify([cell('RATE_USD').getValue(), day(), cell(h.get('DASH_NAMES').month).getValue(), note()]);
  assert.ok(/^\[55\.5,"2026-12-01","March",.*una nota mía/.test(whole), whole);
  assert.equal(props.getProperty('DASHBOARD_EDITS'), null, 'nothing is left once it is built');
  let cuts = 0;
  for (let k = 0; k < 5000; k++) {
    if (!cutAt(mock, k, () => h.ctx.buildOrRefreshDashboard())) break;
    cuts++;
    if (cuts % 40 === 0) cutAt(mock, 2, () => h.ctx.buildOrRefreshDashboard());   // and cut again before it is whole
    h.ctx.buildOrRefreshDashboard();
    assert.equal(JSON.stringify([cell('RATE_USD').getValue(), day(), cell(h.get('DASH_NAMES').month).getValue(), note()]), whole, 'cut before write ' + (k + 1));
    assert.match(h.ctx.refreshDashboardRates(), /edited by you/, 'its date is still a date: Google\'s rates do not replace yours');
  }
  assert.ok(cuts > 100, 'cut ' + cuts + ' times');
  // what you type after a cut comes before what was kept
  cutAt(mock, 60, () => h.ctx.buildOrRefreshDashboard());
  cell('RATE_USD').setValue(58);
  h.ctx.buildOrRefreshDashboard();
  assert.equal(cell('RATE_USD').getValue(), 58);
});
