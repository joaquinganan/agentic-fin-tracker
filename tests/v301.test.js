'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.201 (asked): the usual month can start over each January — a tick of the Setup Wizard (usualPerYear), off unless you set it. The
// Dashboard and both emails follow it at once. Everything here is invented.
const RATES = { USD: 60, EUR: 64, COP: 0.015 }, NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** rows: [y, m, day, category, amount]. perYear: what Configuration says (undefined: a setup saved before this version). show: the month chosen. */
function book(rows, perYear, show, size) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  if (size) mock.services.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })]].concat(perYear === undefined ? [] : [['usualPerYear', perYear]]).forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  const tx = mock.ss.getSheetByName('Transactions');
  rows.forEach(([y, m, d, category, amount], i) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(y, m, d), bank: 'LAFISE', merchant: 'M' + i, amount,
    currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type: category ? 'Transaction' : 'Transfer', messageId: 'id' + i })));
  h.ctx.buildOrRefreshDashboard();
  if (show) { mock.ss.getRangeByName('DASH_YEAR').setValue(show[0]); mock.ss.getRangeByName('DASH_MONTH').setValue(NAMES[show[1] - 1]); }
  const year = mock.ss.getSheetByName('Year'), names = {}, values = tx.getDataRange().getValues();
  [...year.cells.entries()].forEach(([k, v]) => { const [r, c] = k.split(',').map(Number); if (c === 2 && r > 4) names[v] = r; });
  // the option as the emails get it: from getConfig(), as their senders pass it
  const opts = (y, m, d) => ({ today: h.date(y, m, d, 7), rates: RATES, netIncomeDop: 100000, cards: [], usualPerYear: h.ctx.getConfig().usualPerYear });
  const dash = (y, m, d) => evaluator(mock.ss, () => new Date(y, m - 1, d, 12));
  return { h, mock, dash,
    year: (y, m, d) => { const ev = evaluator(mock.ss, () => new Date(y, m - 1, d, 12), 'Year'); return name => ev.cellValue(names[name], 16); },
    daily: (y, m, d) => h.plain(h.ctx.computeDailySummary(values, opts(y, m, d))),
    monthly: (y, m, d) => h.plain(h.ctx.computeMonthlySummary(values, opts(y, m, d))),
    monthlyEmail: (y, m, d) => JSON.stringify(h.ctx.buildMonthlySummaryEmail(h.ctx.computeMonthlySummary(values, opts(y, m, d)), { sheetName: 'x', links: {} })),
    // the lines of the Dashboard with this text, computed on a day
    texts: (re, y, m, d) => { const ev = dash(y, m, d); return [...mock.ss.getSheetByName('Dashboard').cells.entries()].filter(([, v]) => re.test(String(v)))
      .map(([k]) => ev.cellValue(...k.split(',').map(Number))); } };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, (msg || '') + ' ' + a + ' / ' + b);
const every = (y, from, to, category, amount, day) => Array.from({ length: to - from + 1 }, (_, i) => [y, from + i, day || 5, category, typeof amount === 'function' ? amount(from + i) : amount]);
const TWO = every(2026, 1, 12, 'Groceries', 6000).concat(every(2026, 1, 12, 'Rent & housing', 15000, 2),
  every(2027, 1, 7, 'Groceries', m => [9000, 7000, 8000, 5000, 5500, 6500, 7500][m - 1]), every(2027, 1, 7, 'Rent & housing', m => (m < 5 ? 15000 : 18000), 2));
const until = (y, m, d) => TWO.filter(r => r[0] * 400 + r[1] * 32 + r[2] <= y * 400 + m * 32 + d);

test('ticked: each January starts over; from April on, nothing changes', () => {
  const both = (perYear, y, m) => { const b = book(until(y, m, 13), perYear), s = b.daily(y, m, 14), t = b.year(y, m, 14);
    return ['Groceries', 'Rent & housing'].map(c => { near(s.usualByCategory[c] || 0, t(c), m + ' ' + c); return Math.round(t(c)); }); };
  assert.deepEqual([1, 2, 3, 4].map(m => both(true, 2027, m)), [[0, 0], [9000, 15000], [8000, 15000], [8000, 15000]]);
  const asBefore = [[6000, 15000], [7000, 15000], [7333, 15000], [8000, 15000]];
  assert.deepEqual([1, 2, 3, 4].map(m => both(false, 2027, m)), asBefore, 'not ticked: the last months of the year before');
  assert.deepEqual([1, 2, 3, 4].map(m => both(undefined, 2027, m)), asBefore, 'a setup saved before this version');
  assert.deepEqual(both(true, 2026, 12), both(false, 2026, 12));
});

test('ticked: a fixed cost takes the amount of its three months before only when they are of the year', () => {
  const rows = [[2026, 12, 2, 'Rent & housing', 15000], [2027, 1, 2, 'Rent & housing', 15100], [2027, 2, 2, 'Rent & housing', 15200]];
  const march = book(rows, true); near(march.year(2027, 3, 14)('Rent & housing'), 15150, 'January and February');
  near(march.daily(2027, 3, 14).usualByCategory['Rent & housing'], 15150);
  near(book(rows, false).year(2027, 3, 14)('Rent & housing'), 15100, 'not ticked: with December');
  // April, seen in August: its rent was still the one of January to March, whatever came later
  [true, false].forEach(on => near(book(TWO, on, [2027, 4]).year(2027, 8, 14)('Rent & housing'), 15000, 'April'));
  const byMonth = {}; TWO.filter(r => r[3] === 'Rent & housing').forEach(([y, m, , c, amount]) => { byMonth[y + '-' + String(m).padStart(2, '0')] = { [c]: amount }; });
  [true, false].forEach(on => near(march.h.ctx.usualMonth(byMonth, '2027-04', '2027-08', on).byCategory['Rent & housing'], 15000, 'April, as the emails compute it'));
  // May: the rent raised in February, in both
  const may = book(every(2027, 1, 4, 'Rent & housing', m => (m < 2 ? 10000 : 15000), 2), true);
  near(may.daily(2027, 5, 14).usualByCategory['Rent & housing'], 15000); near(may.year(2027, 5, 14)('Rent & housing'), 15000);
});

test('ticked: the bills still to come keep counting in the pace of January', () => {
  const rows = until(2026, 12, 31).concat([[2027, 1, 5, 'Groceries', 1300]]), b = book(rows, true), s = b.daily(2027, 1, 14);
  near(s.pendingFixed, 15000);
  near(s.projected, 15000 + 1300 / 13 * 31);
  near(b.dash(2027, 1, 13).cellValue(3, 12), s.projected, 'the Dashboard');
  near(b.dash(2027, 1, 13).cellValue(3, 13), 0, 'and no other month for "vs. average"');
  near(book(rows, false).dash(2027, 1, 13).cellValue(3, 13), 21000);
});

['FHD', 'WIDE'].forEach(size => test(size + ': with no month to compare with, the Dashboard says so, not RD$0; no category in red', () => {
  const RE = /Variable in a usual month/, b = book(until(2027, 1, 13), true, null, size);
  assert.deepEqual(b.texts(RE, 2027, 1, 14), ['Variable in a usual month: no other month this year yet']);
  // a bar is red past its usual month only when Year!F3 says there are months to compare with; "vs. usual" is empty
  const months = (x, m) => evaluator(x.mock.ss, () => new Date(2027, m - 1, 14, 12), 'Year').cellValue(3, 6);
  assert.deepEqual([months(b, 1), months(book(until(2027, 1, 13), false, null, size), 1), months(book(until(2027, 2, 13), true, null, size), 2)], [0, 3, 1]);
  const bars = b.mock.ss.getSheetByName('Dashboard'), red = [...bars.cells.values()].filter(v => /color2",IF\(D\d+>M\d+,/.test(String(v)));
  assert.ok(red.length > 5 && red.every(v => /IF\(Year!\$F\$3=0,/.test(v)));
  assert.deepEqual(book(until(2027, 2, 13), true, null, size).texts(RE, 2027, 2, 14), ['Variable in a usual month: RD$9,000']);
  assert.deepEqual(book(until(2027, 1, 13), false, null, size).texts(RE, 2027, 1, 14), ['Variable in a usual month: RD$6,000']);
  const note = on => book(TWO, on, null, size).mock.ss.getSheetByName('Year').getRange(4, 16).getNote();
  assert.match(note(true), /starts over each January/); assert.doesNotMatch(note(true), /year before complete/);
  assert.match(note(false), /the last months of the year before complete them/); assert.doesNotMatch(note(false), /starts over/);
}));

test('ticked: the monthly email of January has no usual month, and says why; February has one', () => {
  const b = book(TWO, true), jan = b.monthly(2027, 2, 1), feb = b.monthly(2027, 3, 1);
  assert.deepEqual([jan.usualTotal, jan.usualMonths, jan.vsUsual, jan.usualPerDay], [0, 0, null, null]);
  assert.match(b.monthlyEmail(2027, 2, 1), /no other month this year yet/); assert.doesNotMatch(b.monthlyEmail(2027, 2, 1), /no history yet/);
  assert.deepEqual([feb.usualTotal, feb.usualMonths], [24000, 1]);
  near(jan.usualTotal, book(TWO, true, [2027, 1]).year(2027, 2, 1)('TOTAL')); near(feb.usualTotal, book(TWO, true, [2027, 2]).year(2027, 3, 1)('TOTAL'));
  assert.match(book([[2026, 12, 4, 'Groceries', 3100]], false).monthlyEmail(2027, 1, 1), /no history yet/, 'not ticked, a first month');
  assert.equal(book(TWO, false).monthly(2027, 2, 1).usualMonths, 3);
});

test('ticked: the emails and the Year tab agree on months of every kind', () => {
  let seed = 11, compared = 0;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }, CATS = ['Rent & housing', 'Utilities', 'Insurance', 'Groceries', 'Travel', ''];
  for (let k = 0; k < 4; k++) {
    const rows = [], fixed = CATS.map(() => Math.round(rnd() * 9000 + 500));
    for (let i = 0; i < 8; i++) { const y = 2026 + Math.floor((9 + i) / 12), m = (9 + i) % 12 + 1;
      if (rnd() > 0.15) CATS.forEach((c, j) => { if (rnd() < 0.8) rows.push([y, m, 1 + Math.floor(rnd() * 27), c, j < 2 && rnd() < 0.8 ? fixed[j] : Math.round(rnd() * 9000) + 1]); }); }
    for (const [y, m] of [[2027, 1], [2027, 2], [2027, 4], [2027, 5]]) {
      const known = rows.filter(r => r[0] * 400 + r[1] * 32 + r[2] <= y * 400 + m * 32 + 13), now = book(known, true), s = now.daily(y, m, 14), t = now.year(y, m, 14);
      Object.keys(s.usualByCategory).forEach(c => { near(s.usualByCategory[c], t(c === 'Transfers without a category' ? 'Transfers (uncategorized)' : c), k + ' ' + m + ' ' + c); compared++; });
      near(s.projected, now.dash(y, m, 13).cellValue(3, 12), k + ' pace ' + m);
    }
  }
  assert.ok(compared > 50, 'compared ' + compared);
});

/** The Setup Wizard's window: its script on simple elements. → the page, with save(). */
function wizard(h, mock) {
  h.ctx.openSetupWizard();
  const html = mock.ui.dialogs[mock.ui.dialogs.length - 1].html, els = {}, timers = [], page = { html, closed: false };
  const make = () => ({ value: '', checked: false, disabled: false, textContent: '', innerHTML: '', className: '', style: {}, children: [], on: {}, options: [], addEventListener(e, f) { this.on[e] = f; },
    appendChild(x) { this.children.push(x); }, insertBefore() {}, removeChild() {}, setAttribute() {}, getAttribute: () => '', scrollIntoView() {}, querySelector: () => make(), querySelectorAll: () => [] });
  const el = id => els[id] || (els[id] = make());
  const runner = (ok, fail) => new Proxy({}, { get: (_, name) => name === 'withSuccessHandler' ? f => runner(f, fail) : name === 'withFailureHandler' ? f => runner(ok, f)
    : (...args) => { const r = h.ctx[name](...args.map(a => (a === undefined ? a : vm.runInContext('(' + JSON.stringify(a) + ')', h.ctx)))); if (ok) ok(r === undefined ? r : JSON.parse(JSON.stringify(r))); } });
  const box = vm.createContext({ console, setTimeout: f => { timers.push(f); }, clearTimeout() {}, google: { script: { run: runner(), host: { close: () => { page.closed = true; } } } },
    document: { getElementById: el, createElement: make, querySelectorAll: () => [], querySelector: () => make() } });
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach(m => vm.runInContext(m[1], box));
  page.box = el('usualPerYear');
  page.save = () => { el('dedManual').checked = true; el('setupForm').on.submit({ preventDefault() {} }); timers.splice(0).forEach(f => f()); return el('status').textContent + el('status').innerHTML; };
  return page;
}

test('the Setup Wizard: its tick is saved, shown again and followed by the Dashboard at once, and can be taken off', () => {
  assert.deepEqual(['FALSE', 'TRUE', false, true].map(v => book([], v).h.ctx.getConfig().usualPerYear), [false, true, false, true], 'typed as text in Configuration too');
  const b = book(TWO), { h, mock } = b, saved = () => h.plain(h.ctx.getConfig()).usualPerYear, note = () => mock.ss.getSheetByName('Year').getRange(4, 16).getNote();
  let page = wizard(h, mock);
  assert.match(page.html, /<input type="checkbox" id="usualPerYear">/, 'in the window, not ticked');
  assert.deepEqual([page.box.checked, saved()], [false, false]);
  const others = () => { const c = h.plain(h.ctx.getConfig()); delete c.usualPerYear; delete c.setupDate; return c; }, before = others();
  page.box.checked = true;
  const said = page.save();
  assert.deepEqual([page.closed, saved()], [true, true], said);
  assert.match(note(), /starts over each January/);
  page = wizard(h, mock);
  assert.equal(page.box.checked, true, 'opened again');
  page.box.checked = false; page.save();
  assert.equal(saved(), false);
  assert.doesNotMatch(note(), /starts over/);
  ['email', 'monthlyIncome', 'notifyEnabled', 'notifyMonthly'].forEach(k => assert.deepEqual(others()[k], before[k], k));
  assert.equal(others().banksToTrack.LAFISE, true, 'the rest of the setup stays');
});

test('the senders of both emails pass the option on; View Config says it', () => {
  const b = book(TWO, true), { h, mock } = b, got = [];
  ['computeDailySummary', 'computeMonthlySummary'].forEach(name => { const real = h.ctx[name]; h.ctx[name] = (values, opts) => { got.push([name, opts.usualPerYear]); return real(values, opts); }; });
  h.ctx.deliverDailySummary(h.date(2027, 2, 1, 8)); h.ctx.deliverMonthlySummary(h.date(2027, 2, 1, 8));
  assert.deepEqual(got, [['computeDailySummary', true], ['computeMonthlySummary', true]]);
  h.ctx.viewConfig();
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Usual month: starts over each January/);
});
