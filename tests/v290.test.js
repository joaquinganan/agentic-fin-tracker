'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

// v1.1.190: (1) Holdings is drawn whole only when its look changes; otherwise its texts and formulas are written over it.
// (2) A courier paid with BDI on a Wednesday: the promotion counts by category too. (3) The guides name every option of the menu.
// Everything is invented.

/* ---------- (1) Holdings ---------- */
const KEEP = /^set(NumberFormat|FontWeight|FontSize|FontColor|FontFamily|Background|Backgrounds|HorizontalAlignment|VerticalAlignment|Wrap|Border)$/;
// clear() takes the look away, as in Sheets (the mock's log of styles goes on)
const Sheet = Object.getPrototypeOf(makeServices().ss.insertSheet('x')), clear = Sheet.clear;
Sheet.clear = function () { this.styles.push({ m: 'cleared', rect: this.getRange(1, 1)._rect() }); return clear.call(this); };
/** What a sheet holds and how it looks, cell by cell: the last call over a cell is what it shows. */
function shown(sheet) {
  const look = {};
  sheet.styles.slice(sheet.styles.map(s => s.m).lastIndexOf('cleared') + 1).filter(s => KEEP.test(s.m)).forEach(s => {
    for (let r = s.rect.r1; r <= Math.min(s.rect.r2, 120); r++) for (let c = s.rect.c1; c <= s.rect.c2; c++) {
      const x = look[r + ',' + c] = look[r + ',' + c] || {};
      if (s.m === 'setBorder') {
        [r === s.rect.r1, c === s.rect.c1, r === s.rect.r2, c === s.rect.c2].forEach((edge, i) => {
          if (edge && s.args[i] !== null) { if (s.args[i]) x['line' + i] = s.args[6] + s.args[7]; else delete x['line' + i]; }
        });
      } else x[s.m.replace('Backgrounds', 'Background')] = Array.isArray(s.v) ? s.v[r - s.rect.r1][c - s.rect.c1] : s.v;
    }
  });
  Object.keys(look).forEach(k => { if (!Object.keys(look[k]).length) delete look[k]; });
  const sorted = o => Object.keys(o).sort().map(k => [k, o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? sorted(o[k]) : o[k]]);
  const at = r => [r.row, r.col, r.numRows, r.numCols].join();
  // v1.1.196 (deliberate): each refresh asks for the quotes in other capitals, so the words are compared, not their capitals
  const value = v => (v && typeof v.getTime === 'function' ? v.getTime() : String(v).replace(/GOOGLEFINANCE\("[^"]+","\w+"/g, q => q.toUpperCase()) === String(v) ? v
    : String(v).replace(/GOOGLEFINANCE\("[^"]+","\w+"/g, q => q.toUpperCase()));
  return JSON.parse(JSON.stringify({ cells: sorted(Object.fromEntries([...sheet.cells].map(([k, v]) => [k, value(v)]))), notes: sorted(Object.fromEntries(sheet.notes)), look: sorted(look),
    merges: sheet.merges.map(m => [m.r1, m.c1, m.r2, m.c2].join()).sort(), widths: sheet.widths, heights: Object.entries(sheet.rowHeights).filter(([, h]) => h !== 21),
    hidden: [...new Set(sheet.hidden)].sort(), rules: sheet.cfRules.map(r => Object.assign({}, r, { ranges: r.ranges.map(at) })),
    charts: sheet.charts.map(c => Object.assign({}, c.cfg, { ranges: c.cfg.ranges.map(at) })), frozen: sheet.frozenRows,
    groups: [sheet.rowDepth, sheet.colDepth].map(g => Object.entries(g).filter(([, d]) => d)) }));
}
/** A portfolio, and what a new day brings to it. `size`: FHD or WIDE. */
function book(size) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services, now: '2026-12-18' }), S = h.ctx;
  S.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size || 'FHD');
  const row = (m, d, account, type, o = {}) => [h.date(2026, m, d), account, type, o.t || '', o.q || '', o.p || '', o.a || '', o.f || '', o.c || 'USD', 'manual', '', ''];
  const rows = [row(3, 2, 'HAPI', 'Snapshot', { t: 'AAA', q: 3, p: 100, a: 240 }), row(3, 2, 'HAPI', 'Snapshot', { t: 'BBB', q: 5, p: 20, a: 90 }),
    row(3, 2, 'HAPI', 'Snapshot', { t: 'CASH', a: 40 }), row(3, 2, 'IBKR', 'Snapshot', { t: 'CCC', q: 1, p: 70, a: 65 }),
    row(1, 1, 'Fund', 'Valuation', { a: 90000, c: 'DOP' }), row(11, 30, 'Fund', 'Valuation', { a: 98000, c: 'DOP' }), row(11, 30, 'My savings', 'Valuation', { a: 5000, c: 'DOP' })];
  const news = [row(12, 16, 'HAPI', 'Dividend', { t: 'AAA', a: 2.5 }), row(12, 17, 'HAPI', 'Buy', { t: 'BBB', q: 1, p: 22, a: 22, f: 0.15 }), row(12, 15, 'Fund', 'Valuation', { a: 101000, c: 'DOP' })];
  S.readInvestmentAccounts(); S.ensureInvestmentAccount('My savings', 'Savings', '');
  const ledger = list => { const s = S.getOrCreateLedgerSheet(); s.getRange(2, 1, s.getMaxRows() - 1, 12).clearContent(); s.getRange(2, 1, list.length, 12).setValues(list); };
  const history = days => {   // the days recorded before today
    const s = mock.ss.getSheetByName('Portfolio History') || mock.ss.insertSheet('Portfolio History');
    s.clear(); s.appendRow(h.plain(h.get('HISTORY_HEADERS')));
    days.forEach(d => s.appendRow([h.date(2026, 12, d), 'TOTAL', '', '', '', 900 + d, '']));
  };
  const sheet = () => mock.ss.getSheetByName('Holdings');
  const said = () => h.logs.filter(l => /^🎨 Holdings/.test(l)).pop();
  return { h, S, mock, row, rows, news, ledger, history, sheet, said };
}
/** Drawn on a day, and refreshed on the next one with `change`; against the same drawn on a new sheet. */
function nextDay(size, change, before) {
  const b = book(size), fresh = book(size);
  b.ledger(b.rows); b.history([15, 16]); if (before) before(b); b.S.refreshHoldings();
  const day = x => { x.ledger(x.rows.concat(x.news)); x.history([15, 16, 17]); };
  day(b); day(fresh);
  if (change) [b, fresh].forEach(change);
  const from = b.sheet().styles.length;
  b.S.refreshHoldings(); fresh.S.refreshHoldings();
  return { b, fresh, painted: b.sheet().styles.slice(from).filter(s => KEEP.test(s.m) && s.rect.c1 !== 21 && s.rect.c1 !== 22) };   // 21, 22: the chart's data
}

for (const size of ['FHD', 'WIDE']) {
  test(size + ': another day, the same look — nothing is painted, and the sheet is the same as drawn whole', () => {
    const { b, fresh, painted } = nextDay(size);
    assert.match(b.said(), /the same look, only its figures written/);
    assert.deepEqual(painted, []);
    assert.deepEqual(shown(b.sheet()), shown(fresh.sheet()));
    assert.equal(b.sheet().charts.length, 1);
    // a formula written over a cell formatted as plain text stays as text
    const look = Object.fromEntries(shown(b.sheet()).look.map(([at, x]) => [at, Object.fromEntries(x)]));
    const formulas = [...b.sheet().cells].filter(([, v]) => /^=/.test(String(v))).map(([at]) => at);
    assert.ok(formulas.length > 20);
    assert.deepEqual(formulas.filter(at => (look[at] || {}).setNumberFormat === '@'), []);
  });

  test(size + ': the notes under the positions follow their figures', () => {
    const sold = (x, m, t) => x.row(m, 2, 'HAPI', 'Sell', { t, q: 1, p: 5, a: 5 });   // before the Snapshot, of something it doesn't have: no known cost
    const { b, fresh } = nextDay(size, x => x.ledger([sold(x, 1, 'XXX'), sold(x, 2, 'YYY')].concat(x.rows, x.news)), x => x.ledger([sold(x, 1, 'XXX')].concat(x.rows)));
    assert.match(b.said(), /same look/);
    assert.ok([...b.sheet().notes.values()].some(n => /^2 sales with no known cost/.test(n)));
    assert.deepEqual(shown(b.sheet()), shown(fresh.sheet()));
  });

  test(size + ': a new account, a warning, a position gone — drawn whole, and right', () => {
    const changes = {
      account: x => x.ledger(x.rows.concat(x.news, [x.row(12, 17, 'Pension', 'Valuation', { a: 70000, c: 'DOP' })])),
      // more bought than deposited: only known once the returns are, after the first part was written
      warning: x => x.ledger(x.rows.concat(x.news, [x.row(12, 17, 'IBKR', 'Buy', { t: 'CCC', q: 9, p: 70, a: 630 })])),
      // a year more in By year, and nothing else
      year: x => x.ledger([[x.h.date(2025, 6, 2)].concat(x.row(6, 2, 'HAPI', 'Dividend', { t: 'AAA', a: 7 }).slice(1))].concat(x.rows, x.news)),
      sold: x => x.ledger(x.rows.concat(x.news, [x.row(12, 17, 'HAPI', 'Sell', { t: 'AAA', q: 3, p: 100, a: 300 })])),
      dollars: x => x.ledger(x.rows.map(r => (r[1] === 'My savings' ? r.slice(0, 8).concat('USD', r.slice(9)) : r)).concat(x.news))
    };
    Object.keys(changes).forEach(name => {
      const { b, fresh } = nextDay(size, changes[name]);
      assert.match(b.said(), /drawn whole \(its look changed\)/, name);
      assert.deepEqual(shown(b.sheet()), shown(fresh.sheet()), name);
    });
    assert.match(String(nextDay(size, changes.warning).b.sheet().getRange(3, 2).getValue()), /^⚠️ {2}IBKR: purchases since/);
  });
}

test('the warning is said once: in the band, and in the notes with the others', () => {
  const { b } = nextDay('FHD', x => x.ledger(x.rows.concat(x.news, [x.row(12, 17, 'IBKR', 'Buy', { t: 'CCC', q: 9, p: 70, a: 630 })])));
  const texts = [...b.sheet().cells.values()].map(String).filter(v => /IBKR: purchases since/.test(v));
  assert.equal(texts.length, 2);
  assert.ok(!/more under the tables/.test(texts[0]), texts[0]);
  assert.equal(b.S.refreshHoldings().warnings.filter(w => /purchases since/.test(w)).length, 1);
});

test('drawn whole when it must: asked for, another size, another version, rows put in by hand, a new sheet', () => {
  const start = () => { const b = book(); b.ledger(b.rows); b.S.refreshHoldings(); assert.match(b.said(), /the first time/); b.S.refreshHoldings(); assert.match(b.said(), /same look/); return b; };
  let b = start();
  b.S.refreshHoldings(null, { redraw: true });
  assert.match(b.said(), /asked for/);
  b.S.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', 'WIDE'); b.S.refreshHoldings();
  assert.match(b.said(), /its look changed/);
  b = start();
  const props = b.mock.props, version = b.h.get('SCRIPT_VERSION');
  props.SHEET_STYLES = props.SHEET_STYLES.replace('"Holdings":"' + version, '"Holdings":"1.0.0'); b.S.refreshHoldings();
  assert.match(b.said(), /its look changed/, 'after an update');
  b.sheet().maxRows += 1; b.S.refreshHoldings();
  assert.match(b.said(), /its look changed/, 'a row inserted moves everything under it');
  b.S.refreshHoldings();
  assert.match(b.said(), /same look/, 'and only once');
  b.mock.ss.deleteSheet(b.sheet()); b.S.refreshHoldings();
  assert.match(b.said(), /the first time/);
  assert.ok(b.sheet().merges.length > 10);
});

test('the menu\'s Refresh Investments and Display size draw it whole; a daily run does not', () => {
  const b = book(); b.ledger(b.rows);
  b.S.requireConfig = () => ({ email: 'user@example.com' }); b.S.getConfig = b.S.requireConfig; b.S.buildOrRefreshDashboard = () => null; b.S.formatDataSheets = () => {};
  b.S.runInvestmentsStep(null); b.S.runInvestmentsStep(null);
  assert.match(b.said(), /same look/);
  b.S.refreshInvestmentsNow();
  assert.match(b.said(), /asked for/);
  b.S.setDisplaySizeFHD();
  assert.match(b.said(), /asked for/);
});

test('a price is asked for again every time: the formulas are gone, and Sheets knows, before they are written', () => {
  const b = book(); b.ledger(b.rows); b.S.refreshHoldings();
  const seen = [];
  b.S.SpreadsheetApp.flush = () => { seen.push(String(b.sheet().getRange(10, 10).getValue())); };
  b.S.refreshHoldings();
  assert.match(b.said(), /same look/);
  assert.equal(seen[0], '', 'emptied first');
  assert.match(String(b.sheet().getRange(10, 10).getValue()), /GOOGLEFINANCE/);
});

test('a run cut off at any point leaves a Holdings that the next one puts right', () => {
  const whole = () => { const x = book(); x.ledger(x.rows.concat(x.news)); x.history([15, 16, 17]); x.S.refreshHoldings(); return shown(x.sheet()); };
  const right = whole();
  // the sheet's writes and the chart: the run stops before number k of them
  const cut = (b, k, fn) => {
    const R = Object.getPrototypeOf(b.mock.ss.sheets[0].getRange(1, 1)), F = Object.getPrototypeOf(b.mock.ss.sheets[0]), saved = [];
    let n = 0;
    [[R, ['setValues', 'setValue', 'setFormula', 'setFormulas', 'clearContent', 'merge']], [F, ['clear', 'insertChart', 'removeChart']]].forEach(([p, names]) => names.forEach(name => {
      const real = p[name]; saved.push([p, name, real]);
      p[name] = function (...a) { if (this.sheet ? this.sheet.name === 'Holdings' : this.name === 'Holdings') { if (n++ >= k) throw new Error('CUT'); } return real.apply(this, a); };
    }));
    // a cut stops everything: nothing that comes after may run, not even a second try
    try { fn(); } catch (error) { if (!/CUT/.test(String(error))) throw error; } finally { saved.forEach(([p, name, real]) => { p[name] = real; }); }
    return n > k;
  };
  [false, true].forEach(redraw => {
    for (let k = 0, on = true; on && k < 400; k += redraw ? 7 : 1) {
      const b = book(); b.ledger(b.rows); b.history([15, 16]); b.S.refreshHoldings();
      b.ledger(b.rows.concat(b.news)); b.history([15, 16, 17]);
      on = cut(b, k, () => b.S.refreshHoldings(null, { redraw }));
      b.history([15, 16, 17]);   // today's rows, if the cut run had recorded them
      b.S.refreshHoldings();
      assert.deepEqual(shown(b.sheet()), right, (redraw ? 'whole' : 'only its figures') + ', cut before write ' + (k + 1));
    }
  });
});

test('its texts can\'t be written over the look (cells merged by hand, say): drawn whole', () => {
  for (const nth of [1, 2]) {   // the first part, and the one under the positions
    const { b, fresh } = nextDay('FHD', x => {
      if (!x.sheet()) return;
      const name = nth === 1 ? 'writeHoldingsTexts' : 'writeHoldingsLowerTexts';
      x.S[name] = () => { throw new Error('You must select all cells in a merged range'); };
    });
    assert.match(b.said(), /drawn whole \(its texts could not be written over the last look: Error: You must/);
    assert.deepEqual(shown(b.sheet()), shown(fresh.sheet()));
  }
});

test('an error Sheets only tells at the flush: drawn whole; a run that fails leaves the next one to draw it', () => {
  ['writeHoldingsTexts', 'writeHoldingsLowerTexts'].forEach(part => {
    const { b, fresh } = nextDay('FHD', x => {
      if (!x.sheet()) return;
      const real = x.S[part], proto = Object.getPrototypeOf(x.sheet().getRange(1, 1)), setValues = proto.setValues;
      let wrote = false, told = false;   // the write is taken, and the error comes with the next flush
      x.S[part] = (...args) => { proto.setValues = function (v) { wrote = true; return setValues.call(this, v); }; try { return real(...args); } finally { proto.setValues = setValues; } };
      x.S.SpreadsheetApp.flush = () => { if (wrote && !told) { told = true; throw new Error('Service Spreadsheets failed'); } };
    });
    assert.match(b.said(), /drawn whole \(its texts could not be written over the last look: Error: Service/, part);
    assert.deepEqual(shown(b.sheet()), shown(fresh.sheet()), part);
  });
  const b = book(); b.ledger(b.rows); b.S.refreshHoldings();
  const wait = b.S.waitForLivePrices;
  b.S.waitForLivePrices = () => { throw new Error('Service error'); };
  assert.throws(() => b.S.refreshHoldings(), /Service error/);
  b.S.waitForLivePrices = wait; b.S.refreshHoldings();
  assert.match(b.said(), /the last one did not finish/);
});

test('paper has only what the build uses: anything new fails here, not unnoticed', () => {
  const { ctx, plain } = load(), p = ctx.sheetPaper();
  assert.throws(() => p.getRange(1, 1).setFontStyle('italic'), /not a function/);
  assert.throws(() => p.insertRowsAfter(1, 1), /not a function/);
  p.getRange(2, 2, 1, 3).merge().setValue('Title'); p.getRange(2, 6).setValue(1); p.getRange(3, 2, 1, 2).setValues([['a', 'b']]); p.getRange(4, 2, 1, 2).setValues([['c', 'd']]);
  assert.deepEqual(plain(ctx.paperBlocks(p)), [{ row: 2, col: 2, values: [['Title']] }, { row: 2, col: 6, values: [[1]] }, { row: 3, col: 2, values: [['a', 'b'], ['c', 'd']] }],
    'an empty cell that is not under a merge is somebody else\'s');
  p.getRange(2, 5).setValue('x');
  assert.deepEqual(plain(ctx.paperBlocks(p))[0], { row: 2, col: 2, values: [['Title', '', '', 'x', 1]] });
  const look = p.look();
  p.getRange(9, 9).setValue('a text is not a look');
  assert.equal(p.look(), look);
  // each of these, alone on a paper, is another look
  const rule = (q, value, col) => q.setConditionalFormatRules([q.newRule().whenNumberLessThan(value).setRanges([q.getRange(9, col)]).build()]);
  const chart = (q, row) => q.drawChart({ row, c1: 9, c2: 14, rows: 8, totals: [] });
  const looks = [q => q, q => q.getRange(9, 9).setFontWeight('bold'), q => q.getRange(9, 9).setFontWeight('normal'), q => q.getRange(9, 8).setFontWeight('bold'), q => q.setRowHeight(4, 32),
    q => chart(q, 20), q => chart(q, 21), q => rule(q, 0, 9), q => rule(q, 0, 8), q => rule(q, 1, 9), q => q.getRowGroup(5, 1).collapse(), q => q.getColumnGroup(5, 1).collapse()]
    .map(change => { const q = ctx.sheetPaper(); change(q); return q.look(); });
  assert.equal(new Set(looks).size, looks.length);
});

/* ---------- (2) couriers on BDI's Wednesday ---------- */
const COURIERS = 'Couriers & shipping';
const LAFISE = { bank: 'LAFISE', name: 'Clásica Mastercard', product: 'LAFISE_CLASICA' }, BDI = { bank: 'BDI', name: 'Visa Clásica', product: 'BDI_VISA_CLASICA' };
const wednesday = '2026-12-23', thursday = '2026-12-24';
const buy = (bank, merchant, amount, o = {}) => Object.assign({ type: 'Transaction', day: wednesday, bank, merchant, amount, category: COURIERS }, o);
function listWith(over) {
  const data = JSON.parse(read('tests/fixtures/promotions_2026-12.json'));
  Object.assign(data.promotions.find(p => p.id === 'bdi-couriers-wed-2026'), over);
  return JSON.stringify(data);
}

test('reported: a courier whose name does not say so, paid with BDI on a Wednesday — 15% there, no tip to use LAFISE\'s 10%', () => {
  const { ctx, plain } = load(), promos = ctx.parsePromotionJson(listWith({ alsoCategories: [COURIERS] })).promotions;
  const parcel = buy('BDI', 'PAQUETES EJEMPLO', 2000), month = [buy('LAFISE', 'AEROPAQ', 1500, { day: '2026-12-02' }), parcel];
  const tips = (item, day, list) => plain(ctx.dailyCardTips([item], [LAFISE, BDI], month, list || promos, day)).map(t => t.text);
  assert.deepEqual(tips(parcel, wednesday), []);
  assert.match(tips(parcel, wednesday, ctx.parsePromotionJson(listWith({})).promotions)[0], /couriers earn 10% with your LAFISE/, 'as it was: by names only');
  assert.match(tips(parcel, thursday)[0], /couriers earn 10% with your LAFISE/, 'another day, LAFISE does pay more');
  const small = buy('BDI', 'PAQUETES EJEMPLO', 600);
  assert.match(tips(small, wednesday)[0], /couriers earn 10%/, 'under the RD$750 a purchase, BDI pays nothing');
  // the other way round, the tip is BDI's; and the month's cashback counts it
  assert.match(plain(ctx.promotionSummary(promos, thursday, wednesday, [buy('LAFISE', 'PAQUETES EJEMPLO', 2000)], [LAFISE, BDI])).tips[0].text, /gave 15% back with your BDI Visa Clásica/);
  assert.equal(plain(ctx.missedCashback([parcel], [LAFISE, BDI], promos)).earned, 300);
});

test('the live list names the category for couriers, where older versions don\'t look', () => {
  const { ctx } = load(), raw = JSON.parse(read('data/promotions.json')).promotions.filter(p => p.merchants.includes('COURIER'));
  raw.forEach(p => { assert.deepEqual(p.alsoCategories, [COURIERS], p.id); assert.ok(!p.categories.includes(COURIERS), 'before v1.1.183 the whole promotion would be dropped'); });
  ctx.parsePromotionJson(read('data/promotions.json')).promotions.filter(p => raw.some(r => r.id === p.id)).forEach(p => assert.ok(p.categories.includes(COURIERS)));
});

test('a category this version doesn\'t know: read without it, and said; with nothing else, dropped', () => {
  const { ctx, plain } = load(), r = over => plain(ctx.parsePromotionJson(listWith(over)));
  const of = x => x.promotions.find(p => p.id === 'bdi-couriers-wed-2026');
  const some = r({ categories: ['Personal care', 'Tomorrow\'s'] });
  assert.deepEqual(of(some).categories, ['Personal care']);
  assert.deepEqual(some.problems, ['bdi-couriers-wed-2026: read without Tomorrow\'s (unknown category)']);
  assert.deepEqual(r({ alsoCategories: ['Tomorrow\'s', COURIERS, COURIERS] }).problems, []);
  assert.deepEqual(of(r({ alsoCategories: ['Tomorrow\'s', COURIERS, COURIERS] })).categories, [COURIERS]);
  assert.equal(of(r({ categories: ['Tomorrow\'s'], merchants: [] })), undefined);
  assert.deepEqual(r({ categories: ['Tomorrow\'s'], merchants: [] }).problems, ['bdi-couriers-wed-2026: unknown category']);
});

test('a promotion of the card used that the purchase did not reach hides no other one', () => {
  const { ctx, plain } = load(), P = (bank, o) => Object.assign({ bank, title: 'T', cards: [], categories: [COURIERS], merchants: [], days: [3], from: '', until: '2026-12-31', min: null, cap: null }, o);
  const promos = [P('BDI', { rate: 0.15, min: 750, minPer: 'purchase' }), P('LAFISE', { rate: 0.12 })];
  const tip = amount => plain(ctx.promotionSummary(promos, thursday, wednesday, [buy('BDI', 'PAQUETES EJEMPLO', amount)], [LAFISE, BDI])).tips.map(t => t.text);
  assert.match(tip(600)[0], /gave 12% back with your LAFISE/);
  assert.deepEqual(tip(800), []);
});

test('a card whose cap the month reached is not recommended, and the money back is what is left of it', () => {
  const { ctx, plain } = load(), item = buy('BDI', 'PAQUETES EJEMPLO', 2000);
  const tips = (spent, cards) => plain(ctx.dailyCardTips([item], cards || [LAFISE, BDI], [buy('LAFISE', 'AEROPAQ', spent, { day: '2026-12-02' }), item], [], thursday)).map(t => t.text);
  assert.match(tips(1500)[0], /about RD\$200 back\.$/);
  assert.match(tips(4500)[0], /about RD\$50 back\.$/, 'RD$500 a month: RD$450 already earned');
  assert.deepEqual(tips(5000), [], 'nothing left');
  assert.deepEqual(tips(9000), []);
  // a cap without a minimum
  const banesco = { bank: 'BANESCO', name: 'SuperCashBack', product: 'BANESCO_SUPERCASHBACK' }, cut = buy('BDI', 'BARBERIA EJEMPLO', 1000, { category: 'Personal care' });
  const barber = spent => plain(ctx.dailyCardTips([cut], [banesco, BDI], [buy('BANESCO', 'BARBERIA EJEMPLO', spent, { day: '2026-12-02', category: 'Personal care' }), cut], [], thursday)).map(t => t.text);
  assert.match(barber(100)[0], /7% with your BANESCO SuperCashBack card — about RD\$70 back/);
  assert.deepEqual(barber(15000), [], 'RD$1,000 a month at 7%');
  // the card used: its cap, reached before this purchase, leaves it without its rate — another one pays more
  const mine = buy('LAFISE', 'PAQUETES EJEMPLO', 1000, { day: thursday }), other = { bank: 'QIK', name: 'Mastercard', product: '', rate: 0 };
  const qik = Object.assign({}, other, { product: 'QIK_MASTERCARD' });
  const used = before => plain(ctx.dailyCardTips([mine], [LAFISE, qik], [buy('LAFISE', 'AEROPAQ', before, { day: '2026-12-02' }), mine], [], thursday)).map(t => t.text);
  assert.deepEqual(used(1500), []);
  assert.deepEqual(used(4500), [], 'this purchase is the one that reaches it');
  assert.match(used(5000)[0], /with your QIK Mastercard card — about RD\$10 back/);
});

/* ---------- (3) the guides ---------- */
test('every option of the menu is in both guides, and in the menu\'s order in the English one', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.onOpen();
  const options = mock.ui.menus[0].items.filter(i => !i.separator).map(i => (i.sub ? i.sub.caption : i.caption));
  assert.ok(options.length >= 17, options.length);
  const guide = read('docs/USER_GUIDE.md'), section = guide.slice(guide.indexOf('## 🔍 MENU'), guide.indexOf('## 🔧 TECHNICAL NOTES')), es = read('docs/GUIA.md');
  const at = options.map(o => { const i = section.search(new RegExp('(^- |· )\\*\\*' + o.replace(/[/()]/g, '\\$&') + '\\*\\*', 'm')); assert.ok(i >= 0, 'USER_GUIDE, MENU: ' + o); return i; });
  assert.deepEqual(at, at.slice().sort((a, b) => a - b));
  options.forEach(o => assert.ok(es.includes(o), 'GUIA: ' + o));
});

test('the README names every file of src/, and no count of them that goes stale', () => {
  const readme = read('README.md');
  require('../tools/bundle').FILES.forEach(f => assert.ok(readme.includes('  ' + f + ' '), f));
  assert.doesNotMatch(readme, /\b(six|seven|\d+) (`?\.gs`? )?files/i);
  assert.doesNotMatch(read('docs/USER_GUIDE.md'), /Add the file `\d\d_/);
});
