'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.196 (reported): Holdings' prices stood still between runs, and "✓ live" didn't say how old they were. Every figure is invented.
const serial = d => (d.getTime() - d.getTimezoneOffset() * 60000) / 86400000 + 25569;
const CELL = /^\$?([A-Z]+)\$?(\d+)$/;
/** The few functions the prices' formulas use, worked out as Sheets does. `cell(ref)`, `quote(symbol, attribute)`, `now`: a Date. */
function work(formula, cell, quote, now) {
  const t = formula.slice(1).match(/"(?:[^"]|"")*"|[A-Z]+(?=\()|\$?[A-Z]+\$?\d+|\d+(?:\.\d+)?|<=|>=|<>|[-+*\/&=<>(),]/g);
  let i = 0;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], pad = n => String(n).padStart(2, '0');
  const text = (x, f) => { const d = new Date(Math.round((x - 25569) * 86400000)); return f === 'HH:mm' ? pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) : f === 'mmm d' ? MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() : assert.fail(f); };
  const bad = () => { throw new Error('#VALUE!'); };
  const F = { ABS: a => Math.abs(a()), ROUND: a => Math.round(a()), INT: a => Math.floor(a()), TODAY: () => Math.floor(serial(now)), TEXT: (a, b) => text(a(), b()),
    LEFT: (a, b) => String(a()).slice(0, b()), RIGHT: (a, b) => String(a()).slice(-b()), MID: (a, b, c) => String(a()).substr(b() - 1, c()), SUBSTITUTE: (a, b, c) => String(a()).split(b()).join(c()),
    DATEVALUE: a => (/^\d{4}-\d\d-\d\d$/.test(a()) ? Date.parse(a()) / 86400000 + 25569 : bad()), TIMEVALUE: a => { const m = /^(\d\d):(\d\d)$/.exec(a()) || bad(); return (m[1] * 60 + +m[2]) / 1440; },
    IF: (a, b, c) => (a() ? b() : c()), IFERROR: (a, b) => { try { return a(); } catch (e) { return b(); } }, ISERROR: a => { try { a(); return false; } catch (e) { return true; } }, GOOGLEFINANCE: (a, b) => quote(a(), b()) };
  const OPS = [['=', '<', '>', '<=', '>=', '<>'], ['&'], ['+', '-'], ['*', '/']];
  const run = { '=': (a, b) => a === b, '<>': (a, b) => a !== b, '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b, '&': (a, b) => String(a) + b, '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b };
  const level = k => { if (k === OPS.length) return atom(); let a = level(k + 1); while (OPS[k].includes(t[i])) { const op = run[t[i++]], x = a, y = level(k + 1); a = () => op(x(), y()); } return a; };
  const atom = () => {
    const x = t[i++];
    if (x === '-') { const y = atom(); return () => -y(); }
    if (x === '(') { const y = level(0); i++; return y; }
    if (x[0] === '"') return () => x.slice(1, -1).replace(/""/g, '"');
    if (/^\d/.test(x)) return () => Number(x);
    if (t[i] !== '(') return () => cell(x);
    if (!F[x]) throw new Error('no ' + x);
    const args = []; i++;
    while (t[i] !== ')') { args.push(level(0)); if (t[i] === ',') i++; }
    i++; return () => F[x](...args);
  };
  return level(0)();
}

const ZONE = { XYZ: 'America/New_York', FUND: 'Europe/London' };
const inZone = (d, zone) => new Date(d.toLocaleString('sv-SE', { timeZone: zone }).replace(' ', 'T'));
/**
 * Holdings with a stock (XYZ), an ETF of London (FUND) and a crypto, and a market that moves with `clock`. Like Sheets in the reported
 * case, a quote asked with the same words gets the answer it got before; `tz` is the sheet's (and Node's, in the harness).
 */
function market(at, o = {}) {
  const mock = makeServices({ ui: true });
  if (o.lock) mock.services.LockService = { getScriptLock: () => o.lock(mock.lock) };
  const h = load({ services: mock.services, now: at }), S = h.ctx, clock = { now: new Date(at) }, asked = new Map();
  // the harness adds its shift to whatever the clock says: read with the clock at 0, and taken away
  const D = h.get('Date'); D.now = () => 0; const shift = D.now(); D.now = () => clock.now.getTime() - shift;
  S.Utilities.formatDate = (d, tz, f) => {
    const p = inZone(new Date(d.getTime()), tz), n = x => String(x).padStart(2, '0');
    const minutes = Math.round((p - inZone(new Date(d.getTime()), 'UTC')) / 60000);
    return f === 'Z' ? (minutes < 0 ? '-' : '+') + n(Math.floor(Math.abs(minutes) / 60)) + n(Math.abs(minutes) % 60) : f === 'EEE' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][p.getDay()]
      : f.replace('yyyy', p.getFullYear()).replace('MM', n(p.getMonth() + 1)).replace('dd', n(p.getDate())).replace('HH', n(p.getHours())).replace('mm', n(p.getMinutes()));
  };
  const price = { XYZ: 100, FUND: 50 }, traded = {}, spot = { ETHUSD: 2000 };
  Object.keys(ZONE).forEach(t => { traded[t] = new Date(at); });
  const live = (symbol, attribute) => {
    const key = symbol + '|' + attribute, s = symbol.toUpperCase(), a = attribute.toLowerCase();
    if (!asked.has(key)) asked.set(key, o.down && o.down() ? null : a === 'price' ? price[s] : a === 'changepct' ? +((price[s] / (s === 'XYZ' ? 98 : 50) - 1) * 100).toFixed(2) : serial(inZone(traded[s], ZONE[s])));
    if (asked.get(key) === null) throw new Error('#N/A');
    return asked.get(key);
  };
  const row = (t, q, p) => [h.date(2026, 12, 1), 'HAPI', 'Snapshot', t, q, p, p * q, '', 'USD', 'manual', '', ''];
  const rows = o.rows || [row('XYZ', 10, 95), row('FUND', 10, 49), row('ETHUSD', 0.1, 1900)];
  if (rows.length) S.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  S.fetchCryptoPrices = ts => Object.fromEntries(ts.filter(t => spot[t]).map(t => [t, spot[t]]));
  S.fetchCryptoDaily = ts => Object.fromEntries(ts.filter(t => t === 'ETHUSD' && spot[t]).map(t => [t, { closes: [1500, 1600], prevClose: 1600 }]));
  const sheet = () => mock.ss.getSheetByName('Holdings');
  const alive = () => { sheet().shows = (f, r, c) => { try { return work(f, ref => { const m = CELL.exec(ref); return sheet().getRange(Number(m[2]), m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)).getValue(); }, live, clock.now); } catch (e) { return undefined; } }; };
  const real = S.buildHoldingsSheet; S.buildHoldingsSheet = (...a) => { const r = real(...a); if (!a[2]) alive(); return r; };
  const see = () => Object.fromEntries(h.plain(S.holdingPriceRows(sheet())).map(r => [r.ticker, [r.price, r.source, typeof r.change === 'number' ? +r.change.toFixed(4) : r.change]]));
  const later = (minutes, set) => { clock.now = new Date(clock.now.getTime() + minutes * 60000); if (set) set(); };
  const trade = (t, p) => { price[t] = p; traded[t] = clock.now; };
  return { mock, h, S, sheet, see, later, trade, spot, clock, price, traded, said: () => h.logs.filter(l => /^💹/.test(l)).pop() };
}
const WEDNESDAY = '2026-12-16T11:01:00';   // 10:01 in New York, 15:01 in London

test('reported: ten minutes later nothing had moved. A turn brings the prices of now, their time and the day\'s change', () => {
  const m = market(WEDNESDAY); m.S.refreshHoldings();
  assert.deepEqual(m.see(), { XYZ: [100, '✓ 11:01', 0.0204], FUND: [50, '✓ 11:01', 0], ETHUSD: [2000, '✓ 11:01', 0.25] });
  m.later(10, () => { m.trade('XYZ', 103); m.trade('FUND', 51); m.spot.ETHUSD = 2080; });
  assert.deepEqual(m.see().XYZ, [100, '✓ 11:01', 0.0204], 'by itself, it stays');
  m.S.updateLivePrices();
  assert.deepEqual(m.see(), { XYZ: [103, '✓ 11:11', 0.051], FUND: [51, '✓ 11:11', 0.02], ETHUSD: [2080, '✓ 11:11', 0.3] });
  assert.match(m.said(), /1 of 1 crypto from Coinbase; 2 stock\(s\) and ETF\(s\) asked again \(XYZ was ✓ 11:01\)/);
  assert.equal(m.mock.lock.held, false);
  assert.equal(m.mock.props.LIVE_PRICES_BUSY, undefined);
});

test('turn after turn, and a refresh too: each asks with other words, 32 in a row', () => {
  const m = market(WEDNESDAY); m.S.refreshHoldings();
  for (let k = 1; k < 32; k++) { m.later(5, () => m.trade('XYZ', 100 + k)); m.S.refreshPrices(m.h.date(2026, 12, 16, 11, 30)); assert.equal(m.see().XYZ[0], 100 + k, 'turn ' + k); }
  const r = market(WEDNESDAY); r.S.refreshHoldings();
  r.later(5, () => r.trade('XYZ', 104)); r.S.refreshHoldings();
  assert.deepEqual(r.see().XYZ.slice(0, 2), [104, '✓ 11:06'], 'Refresh Investments gave the price of before');
  const said = n => r.h.ctx.respellQuotes('=GOOGLEFINANCE("NYSE:XYZ","price")+GOOGLEFINANCE("AB.C","close",1)', n);
  assert.equal(said(0), '=GOOGLEFINANCE("NYSE:XYZ","price")+GOOGLEFINANCE("AB.C","close",1)');
  assert.equal(new Set(Array.from({ length: 32 }, (_, n) => said(n))).size, 32);
  assert.ok(Array.from({ length: 32 }, (_, n) => said(n)).every(x => x.toUpperCase() === said(0).toUpperCase()));
  assert.match(said(31), /"AB\.C","close",1/, 'the 30 days are not asked again');
});

test('while a quote loads, or if Google has none, the last price stays; the check against a wrong symbol keeps its own figure', () => {
  let down = false; const m = market(WEDNESDAY, { down: () => down }); m.S.refreshHoldings();
  const check = () => /-1\)>0\.5,([\d.]+),/.exec(m.sheet().getRange(10, 10).getFormulas()[0][0])[1];
  assert.equal(check(), '95');
  m.later(5, () => m.trade('XYZ', 103)); m.S.updateLivePrices(); assert.equal(m.see().XYZ[0], 103); down = true; m.later(5); m.S.updateLivePrices();
  assert.deepEqual(m.see().XYZ, [103, '⚠ last known', 0.051]);
  assert.equal(check(), '95');
  down = false; m.later(5, () => m.trade('XYZ', 104)); m.S.updateLivePrices();
  assert.deepEqual(m.see().XYZ.slice(0, 2), [104, '✓ 11:16']);
  m.later(5, () => m.trade('XYZ', 147)); m.S.updateLivePrices();
  assert.deepEqual(m.see().XYZ.slice(0, 2), [95, '⚠ check symbol'], 'half as much again: another security');
});

test('a turn writes the prices and nothing else', () => {
  for (const size of ['FHD', 'WIDE']) {
    const m = market(WEDNESDAY); m.mock.props.DISPLAY_SIZE = size; m.S.refreshHoldings();
    const rest = () => { const HC = m.h.plain(m.h.get('HC')), cols = [HC.price, HC.source, HC.sourceRaw, 20].map(String); return [...m.sheet().cells].filter(([k]) => { const [r, c] = k.split(','); return !(r >= 10 && r <= 12 && cols.includes(c)) && k !== '7,23'; }).map(([k, v]) => k + String(v)); };
    const before = rest(), styles = m.sheet().styles.length;
    m.later(5); m.S.updateLivePrices();
    assert.deepEqual(rest(), before, size); assert.equal(m.sheet().styles.length, styles);
  }
});

test('a trade\'s time comes in its exchange\'s: London is learned from a trade "in the future", and kept once it closes', () => {
  const m = market(WEDNESDAY); m.S.refreshHoldings();
  assert.deepEqual(JSON.parse(m.mock.props.LIVE_PRICES).zones, { FUND: 1 });
  m.later(3); m.trade('FUND', 52); m.later(9 * 60); m.S.refreshHoldings();   // 20:04: London's 15:04, as New York's, would be 16:04
  assert.deepEqual([m.see().FUND[1], m.see().XYZ[1]], ['✓ 11:04', '✓ 11:01']);
  m.later(12 * 60); m.S.refreshHoldings();
  assert.deepEqual([m.see().FUND[1], m.see().XYZ[1]], ['✓ Dec 16', '✓ Dec 16'], 'the next morning, before the market opens');
  assert.deepEqual(JSON.parse(m.mock.props.LIVE_PRICES).zones, { FUND: 1 });
});

test('summer time: New York and Santo Domingo have the same time from March to November', () => {
  const { S, h } = market(WEDNESDAY);
  assert.deepEqual([S.quoteShift(0, h.date(2026, 12, 16)), S.quoteShift(0, h.date(2026, 7, 15)), S.quoteShift(1, h.date(2026, 12, 16)), S.quoteShift(1, h.date(2026, 7, 15)), S.quoteShift(undefined, h.date(2026, 7, 15))], [1, 0, -4, -5, 0]);
});

test('with the markets closed only the crypto is written', () => {
  for (const [at, open] of [['2026-12-19T11:00:00', false], ['2026-12-16T18:00:00', false], ['2026-12-16T03:30:00', false], ['2026-12-16T04:30:00', true], ['2026-12-16T17:25:00', true]]) {
    const m = market(at); m.S.refreshHoldings();
    const f = () => m.sheet().getRange(10, 10).getFormulas()[0][0], before = f();
    m.later(5, () => { m.spot.ETHUSD = 2100; }); m.S.updateLivePrices();
    assert.equal(m.see().ETHUSD[0], 2100, at); assert.equal(f() !== before, open, at);
  }
});

test('Coinbase gives nothing, or a price no crypto jumps to in minutes: the cell stays, with its time', () => {
  const m = market(WEDNESDAY); m.S.refreshHoldings(); const was = m.see().ETHUSD;
  m.later(5, () => { m.spot.ETHUSD = 0; }); m.S.updateLivePrices(); assert.deepEqual(m.see().ETHUSD, was);
  m.later(5, () => { m.spot.ETHUSD = 9000; }); m.S.updateLivePrices(); assert.deepEqual(m.see().ETHUSD, was);
  m.S.fetchCryptoDaily = () => ({}); m.spot.ETHUSD = 2040; m.S.updateLivePrices();
  assert.deepEqual(m.see().ETHUSD, [2040, '✓ 11:11', 0.25], 'without the day before\'s close, the change stays');
});

test('never in the way: with a run in progress a turn leaves; a run waits for a turn, but not for another run', () => {
  const m = market(WEDNESDAY); m.S.refreshHoldings(); const before = [...m.sheet().cells].map(String);
  m.mock.lock.held = true; m.later(5, () => m.trade('XYZ', 103)); m.S.updateLivePrices(); m.mock.lock.held = false;
  assert.deepEqual([...m.sheet().cells].map(String), before); assert.match(m.said(), /at the next turn/);
  // the lock is let go by whoever has it only after 1 s
  const waits = [], lock = held => ({ tryLock: ms => { waits.push(ms); if (held.held && ms > 1000) held.held = false; if (held.held) return false; held.held = true; return true; }, releaseLock: () => { held.held = false; } });
  for (const [mark, ran] of [[0, true], [null, false], [361000, false]]) {   // v1.1.197: was 61 s
    const r = market(WEDNESDAY, { lock }); r.mock.lock.held = true;
    if (mark !== null) r.mock.props.LIVE_PRICES_BUSY = String(r.clock.now.getTime() - mark);
    let done = false; r.S.withRunLock(() => { done = true; });
    assert.equal(done, ran, String(mark));
  }
  assert.deepEqual(waits, [1000, 120000, 1000, 1000]);   // v1.1.197: was 30 s
});

test('a turn that fails says so in the log, lets the lock go and never throws (Google would email each failure)', () => {
  const m = market(WEDNESDAY); m.S.refreshHoldings();
  m.S.fetchCryptoPrices = () => { throw new Error('boom'); };
  m.S.updateLivePrices();
  assert.ok(m.h.logs.some(l => /Live prices: .*boom/.test(l))); assert.equal(m.mock.lock.held, false); assert.equal(m.mock.props.LIVE_PRICES_BUSY, undefined);
  const none = market(WEDNESDAY, { rows: [] }); none.S.updateLivePrices(); none.S.refreshHoldings(); none.S.updateLivePrices();
  assert.equal(none.h.logs.filter(l => /⚠️ Live|💹/.test(l)).length, 0, 'without Holdings, or positions, there is nothing to do');
  m.sheet().getRange(8, 2).setValue('Mine'); m.S.fetchCryptoPrices = () => ({ ETHUSD: 1 }); assert.deepEqual(m.h.plain(m.S.holdingPriceRows(m.sheet())), [], 'a sheet that is not the one it draws');
});

test('scheduled by itself once there are positions, once; kept by the Setup Wizard, gone with Reset System', () => {
  const turns = m => m.mock.triggers.filter(t => t.handler === 'updateLivePrices');
  const none = market(WEDNESDAY, { rows: [] }); none.S.runInvestmentsStep(null); assert.equal(turns(none).length, 0);
  const m = market(WEDNESDAY); m.S.runInvestmentsStep(null); m.S.runInvestmentsStep(null);
  assert.deepEqual(turns(m).map(t => t.minutes), [5]); assert.equal(typeof m.S.updateLivePrices, 'function');
  m.S.createTrigger(); assert.equal(turns(m).length, 1); assert.equal(m.mock.triggers.filter(t => t.handler === 'runGmailMonitor').length, 1);
  m.S.deleteSystemTriggers(); assert.equal(m.mock.triggers.length, 0);
});

test('📘 Start here says whether the prices are scheduled, and only with positions', () => {
  const step = m => m.h.plain(m.S.startHereStatus(m.h.date(2026, 12, 16))).steps.find(s => s.id === 'livePrices');
  const m = market(WEDNESDAY); m.S.refreshHoldings();
  assert.deepEqual([step(m).status, step(m).action.fn], ['warn', 'refreshInvestmentsNow']);
  m.S.ensureLivePricesTrigger(); assert.deepEqual([step(m).status, step(m).action], ['done', null]);
  const none = market(WEDNESDAY, { rows: [] }); none.S.refreshHoldings(); assert.equal(step(none), undefined);
});

test('LAST SESSION turns into TODAY with the first trade, at the next turn', () => {
  const m = market('2026-12-16T10:00:00'); ['XYZ', 'FUND'].forEach(t => { m.traded[t] = m.h.date(2026, 12, 15, 17, 0); });
  const day = () => m.sheet().getRange(7, 23).getValue(), today = Math.floor(serial(m.clock.now));
  m.S.refreshHoldings(); assert.equal(day(), today - 1);
  m.later(35, () => m.trade('XYZ', 101)); assert.equal(day(), today - 1);
  m.S.updateLivePrices(); assert.equal(day(), today); assert.deepEqual([m.see().XYZ[1], m.see().FUND[1]], ['✓ 10:35', '✓ Dec 15']);
});
