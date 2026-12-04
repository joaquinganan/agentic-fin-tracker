'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.93: HAPI replaced "Deposit Completed" (no amount) with "Your deposit arrived 🟢", which says how much arrived
// ("USD <amount> is now in your buying power"). The run skipped it as "not an order or a dividend": a deposit made through
// Airtm (no bank transfer to HAPI's collection account) was never recorded, and Holdings reported purchases exceeding the
// deposits. The fixture keeps the structure of the real email; the name and the amount are invented.
const HAPI = 'Hapi App <no-reply@hapi.trade>';
const arrived = (h, date, id) => h.fakeMessage({ subject: 'Your deposit arrived 🟢', from: HAPI,
  body: fixture('investments/hapi_deposit_arrived'), date: date, id: id });
const L = (h, rows) => [['Date', 'Account', 'Type', 'Ticker', 'Quantity', 'Price', 'Amount', 'Fee', 'Currency', 'Source', 'Notes', 'Id']]
  .concat(rows.map(r => { const x = r.slice(); x[0] = h.date(...x[0]); while (x.length < 12) x.push(''); return x; }));

test('"Your deposit arrived" is read with its amount (reported: skipped as not an order or a dividend)', () => {
  const h = load();
  const r = h.plain(h.ctx.parseHapiMessage(arrived(h, h.date(2026, 11, 27, 7), 'm1')));
  assert.equal(r.kind, 'event');
  assert.deepEqual([r.event.type, r.event.account, r.event.amount, r.event.currency, r.event.id], ['Notice', 'HAPI', 275, 'USD', 'gmail:m1']);
  assert.equal(r.event.notes, h.get('HAPI_ARRIVED_NOTE'));
  // HTML only, as HAPI sends it
  const html = { getSubject: () => 'Your deposit arrived 🟢', getFrom: () => HAPI, getPlainBody: () => '', getDate: () => h.date(2026, 11, 27),
    getId: () => 'm2', getBody: () => '<p>Hi Alex,</p><p><span>USD 1,250.50</span> is now in your buying power 💸.</p>' };
  assert.equal(h.plain(h.ctx.parseHapiMessage(html)).event.amount, 1250.5);
  // without an amount it is not guessed
  const bare = arrived(h, h.date(2026, 11, 27), 'm3');
  bare.getPlainBody = () => 'Your deposit arrived. It is now in your buying power.';
  assert.equal(h.plain(h.ctx.parseHapiMessage(bare)).kind, 'unparsed');
  // the old template is unchanged
  const old = h.plain(h.ctx.parseHapiMessage(h.fakeMessage({ subject: 'Deposit Completed 🟢', from: HAPI,
    body: fixture('investments/hapi_deposit'), date: h.date(2026, 9, 8), id: 'm4' })));
  assert.deepEqual([old.event.type, old.event.amount], ['Notice', '']);
});

const amountNotice = (d, id, amount, type) => [d, 'HAPI', type || 'Notice', '', '', '', amount, '', 'USD', 'email', 'HAPI_ARRIVED', 'gmail:' + id];
const fix = (h, rows) => L(h, rows.map(r => r.map(c => c === 'HAPI_ARRIVED' ? h.get('HAPI_ARRIVED_NOTE') : c)));

test('an amount notice with no bank transfer near it becomes the Deposit; one paired with a transfer stays a Notice', () => {
  const h = load();
  const run = rows => h.plain(h.ctx.settleDepositNotices(fix(h, rows)));
  const start = [[2025, 12, 31], 'HAPI', 'Valuation', '', '', '', 4000, '', 'USD', 'manual'];
  const bank = d => [d, 'HAPI', 'Deposit', '', '', '', 30000, '', 'DOP', 'bank', 'BANESCO → OUROSR SRL', 'bank:b' + d.join('')];
  assert.deepEqual(run([start, amountNotice([2026, 11, 27], 'a', 500)]), { toDeposit: ['gmail:a'], toNotice: [] }, 'funded through Airtm');
  assert.deepEqual(run([start, amountNotice([2026, 11, 27], 'a', 500), bank([2026, 11, 25])]), { toDeposit: [], toNotice: [] },
    'the bank transfer already counts it');
  // promoted before the transfer was read: back to a Notice, or it would count twice
  assert.deepEqual(run([start, amountNotice([2026, 11, 27], 'a', 500, 'Deposit'), bank([2026, 11, 26])]), { toDeposit: [], toNotice: ['gmail:a'] });
  assert.deepEqual(run([start, amountNotice([2026, 11, 27], 'a', 500, 'Deposit')]), { toDeposit: [], toNotice: [] }, 'stays a Deposit');
  // one transfer covers one notice; the window is the same as for notices without amount
  assert.deepEqual(run([start, amountNotice([2026, 11, 27], 'a', 500), amountNotice([2026, 11, 28], 'b', 300), bank([2026, 11, 26])]),
    { toDeposit: ['gmail:b'], toNotice: [] });
  assert.deepEqual(run([start, amountNotice([2026, 11, 27], 'a', 500), bank([2026, 11, 19])]), { toDeposit: ['gmail:a'], toNotice: [] }, '8 days before');
  // inside the start value: never a flow
  assert.deepEqual(run([start, amountNotice([2025, 12, 31], 'a', 500)]), { toDeposit: [], toNotice: [] });
  // a Deposit you typed yourself (no marker) is never touched
  const typed = [[2026, 11, 27], 'HAPI', 'Deposit', '', '', '', 500, '', 'USD', 'email', 'Deposit completed', 'gmail:t'];
  assert.deepEqual(run([start, typed, bank([2026, 11, 26])]), { toDeposit: [], toNotice: [] });
});

function book() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BHD":true}'], ['monthlyIncome', 1000], ['incomeCurrency', 'USD']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 2, 12).setValues([
    [h.date(2026, 10, 31), 'HAPI', 'Snapshot', 'CASH', '', '', 20, '', 'USD', 'manual', '', ''],
    [h.date(2026, 11, 28), 'HAPI', 'Buy', 'GOOGL', 1, 250, 250, 0, 'USD', 'email', '', 'gmail:buy']]);
  return { h, mock };
}

test('a run: the arrived email becomes a Deposit, cash and the funding check count it, nothing goes to Unrecognized', () => {
  const { h, mock } = book();
  mock.gmail.threads.push(fakeThread('t-arr', [arrived(h, h.date(2026, 11, 27, 7, 45), 'm-arr')]));
  h.ctx.runGmailMonitorForDateRange('2026-11-01', '2026-11-30');
  const rows = h.plain(mock.ss.getSheetByName('Investment Ledger')._rows(12));
  const dep = rows.find(r => r[11] === 'gmail:m-arr');
  assert.ok(dep, 'saved (reported: skipped)');
  assert.deepEqual([dep[2], dep[6], dep[8]], ['Deposit', 275, 'USD']);
  const hold = h.plain(h.ctx.computeHoldings(mock.ss.getSheetByName('Investment Ledger').getDataRange().getValues(), { year: 2026 }));
  assert.equal(hold.cash.find(c => c.account === 'HAPI').amount, 45, '20 + 275 − 250');
  assert.equal(hold.totals.contributionsYtd.USD, 275);
  const ret = h.plain(h.ctx.computeReturns(mock.ss.getSheetByName('Investment Ledger').getDataRange().getValues(), { HAPI: 300 }, { today: '2026-12-01' }));
  assert.equal(ret.accounts[0].unfunded, 0, 'the purchase is funded by the deposit');
  const un = mock.ss.getSheetByName('Unrecognized');
  assert.ok(!un || !h.plain(un._rows(10)).some(r => r[9] === 'm-arr'));
  // a second run doesn't add it again
  h.ctx.runGmailMonitorForDateRange('2026-11-01', '2026-11-30');
  assert.equal(h.plain(mock.ss.getSheetByName('Investment Ledger')._rows(12)).filter(r => r[11] === 'gmail:m-arr').length, 1);
});

test('a run: when a bank transfer to HAPI is recorded near it, the arrived email stays a Notice (counted once)', () => {
  const { h, mock } = book();
  const tx = new Array(14).fill('');
  tx[0] = h.date(2026, 11, 26); tx[1] = 'BANESCO'; tx[2] = 'OUROSR SRL'; tx[3] = 16500; tx[4] = 'DOP'; tx[5] = 'Exclude'; tx[11] = 'Transfer'; tx[12] = 'bank-1';
  mock.ss.getSheetByName('Transactions').getRange(2, 1, 1, 14).setValues([tx]);
  mock.gmail.threads.push(fakeThread('t-arr', [arrived(h, h.date(2026, 11, 27, 7, 45), 'm-arr')]));
  h.ctx.runGmailMonitorForDateRange('2026-11-01', '2026-11-30');
  const rows = h.plain(mock.ss.getSheetByName('Investment Ledger')._rows(12));
  assert.equal(rows.find(r => r[11] === 'gmail:m-arr')[2], 'Notice');
  assert.equal(rows.filter(r => r[2] === 'Deposit').length, 1, 'only the bank transfer');
  const un = mock.ss.getSheetByName('Unrecognized');
  assert.ok(!un || !h.plain(un._rows(10)).some(r => r[9] === 'm-arr'), 'paired: not flagged');
});
