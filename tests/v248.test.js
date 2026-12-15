'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');

// v1.1.148 (reported, a daily email): "1 email couldn't be read" every morning for an email already set to Ignore;
// "Public transport & parking … above your usual month" for one parking; and LAFISE's notice of a transfer between
// your own accounts, whose amount has the currency first. Data invented.

const LAFISE_BANK = 'Banco LAFISE <bancanet@notificaciones.lafise.com>';
const OWN = 'Aviso de transferencia entre cuentas propias';
const parse = (h, body, stats) => h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject: OWN, from: LAFISE_BANK, body,
  date: h.date(2026, 12, 10, 10), id: 'own1' }), {}, stats || h.ctx.newParseStats()));
const summary = t => [t.type, t.currency, t.amount, t.merchant, t.category, t.txRef];

test('LAFISE, between your own accounts: read with its amount and holder, and left out (Exclude)', () => {
  const h = load();
  const r = parse(h, fixture('lafise_aviso_cuentas_propias'));
  assert.deepEqual(r.items.map(summary), [['Transfer', 'USD', 1250, 'MARIA ELENA GOMEZ DIAZ', 'Exclude', 'LAFISE:OUT:100000002']]);
  const pesos = parse(h, fixture('lafise_aviso_cuentas_propias').replace('USD 1,250.00', 'DOP 900.00'));
  assert.deepEqual(pesos.items.map(t => [t.currency, t.amount, t.category]), [['DOP', 900, 'Exclude']]);
});

test('LAFISE, between your own accounts: a failed one is filtered', () => {
  const h = load();
  const stats = h.ctx.newParseStats();
  assert.equal(parse(h, fixture('lafise_aviso_cuentas_propias').replace('Estado: Exitoso', 'Estado: Error'), stats).status, 'filtered');
  assert.equal(stats.declined, 1);
});

function monitor() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', JSON.stringify({ BANESCO: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const statement = id => {   // a statement whose PDF is only its header, as the bank once sent it
    const m = h.fakeMessage({ subject: 'Estado de Cuenta de Ahorros Banesco', from: 'Banesco <estadodecuenta@banesco.com.do>',
      body: 'Queremos compartir contigo el estado de Tus Finanzas.', date: h.date(2026, 12, 4, 22), id });
    m.getAttachments = () => [{ getContentType: () => 'application/pdf', getName: () => 'x.pdf',
      copyBlob: () => ({ getBytes: () => Array.from(Buffer.from('%PDF-1.4\n')) }) }];
    return fakeThread('t-' + id, [m]);
  };
  const threads = mock.gmail.threads;
  threads.push(statement('one'));
  const run = () => { h.ctx.runGmailMonitorForDateRange('2026-12-01', '2026-12-10'); return JSON.parse(mock.props.FT_LAST_RUN); };
  return { h, mock, threads, statement, run };
}

test('an email set to Ignore no longer counts as "couldn\'t be read"; another one still does', () => {
  const { h, mock, threads, statement, run } = monitor();
  const first = run();
  assert.deepEqual([first.unparsed, first.unrecognized, first.errors], [1, 1, 0], 'new: it counts');
  mock.ss.getSheetByName('Unrecognized').getRange(2, 7).setValue('Ignore');
  const second = run();
  assert.deepEqual([second.unparsed, second.unrecognized], [0, 0], 'ignored (it said 1 every morning)');
  assert.equal(h.plain(h.ctx.summaryDataHealth(second, new Date())).tone, 'good');
  threads.push(statement('two'));
  assert.deepEqual([run().unparsed], [1], 'a new one is not hidden by the ignored one');
});

test('unread counts: brokers too; an email saved with an unreadable merchant was read', () => {
  const { h, mock, run } = monitor();
  run();
  mock.ss.getSheetByName('Unrecognized').getRange(2, 7).setValue('Ignore');
  const entries = [{ id: 'one', reason: 'Statement not read' }, { id: 'b', reason: 'Amount not found' }, { id: 'c', reason: 'Saved — merchant unreadable' }];
  assert.deepEqual(h.plain(h.ctx.unreadEmailCounts(entries, ['one', 'z'])), { bank: 1, broker: 1 });
});

test('"above your usual month" needs a difference of RD$500, not only 5%', () => {
  const h = load();
  const above = h.ctx.isAboveUsual;
  assert.equal(above(250, 83), false, 'one parking');
  assert.equal(above(3000, 1700), true);
  assert.equal(above(1500, 1000), true, 'exactly RD$500');
  assert.equal(above(20600, 20000), false, 'over RD$500 but only 3%');
  assert.equal(above(900, 0), false, 'no usual month to compare with');
  const row = (m, d, amount, cat) => { const r = new Array(14).fill(''); r[0] = h.date(2026, m, d); r[1] = 'LAFISE'; r[2] = 'X'; r[3] = amount;
    r[4] = 'DOP'; r[5] = cat; r[11] = 'Transaction'; return r; };
  const P = 'Public transport & parking', H = 'Health & pharmacy';
  const s = h.ctx.computeDailySummary([new Array(14).fill('h'), row(9, 5, 250, P), row(9, 6, 1700, H), row(10, 6, 1700, H), row(11, 6, 1700, H),
    row(12, 13, 250, P), row(12, 12, 3000, H)], { today: h.date(2026, 12, 15), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 100000, cards: [] });
  const flagged = h.plain(s.recommendations).map(r => r.text).filter(t => /above your usual month/.test(t));
  assert.equal(flagged.length, 1);
  assert.match(flagged[0], /^Health & pharmacy: RD\$3,000/);
  const html = h.ctx.buildDailySummaryEmail(s, {}).html;
  assert.equal((html.match(/above usual/g) || []).length, 1, 'the bars agree with the recommendations');
});
