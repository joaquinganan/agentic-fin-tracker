'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.161: 📘 Start here brought up to date (two of its buttons did nothing), and the menu in groups.
const NOW = [2026, 12, 17, 9];
function configured(banks) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify(banks || { LAFISE: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.createTrigger();
  const steps = () => Object.fromEntries(h.plain(h.ctx.startHereStatus(h.date(...NOW))).steps.map(s => [s.id, s]));
  const ledger = rows => h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  return { h, mock, steps, ledger };
}

test('every action a step can have really runs: the sidebar\'s own script, one by one', () => {
  const { h } = configured();
  const script = h.ctx.startHereHtml().match(/<script>([\s\S]*?)<\/script>/)[1];
  const called = [], run = new Proxy({}, { get: (_, name) => /^with/.test(name) ? () => run : (...args) => called.push([name, ...args]) });
  const el = { style: {} };
  const page = vm.createContext({ document: { getElementById: () => el }, google: { script: { run } }, setTimeout: () => {} });
  vm.runInContext(script, page);
  h.plain(h.get('START_HERE_ACTIONS')).forEach(fn => {
    called.length = 0;
    page.step = { action: { label: 'x', fn, arg: 'Promotions' } };
    vm.runInContext('current = [step]; act(0);', page);
    assert.equal(called.length && called[0][0], fn, fn + ': its button does nothing');
    assert.equal(h.get('typeof ' + fn), 'function');
  });
});

test('every tab a step opens is on the list (Promotions was not)', () => {
  const { h, mock } = configured();
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', '08_startHere.gs'), 'utf8');
  const names = [...src.matchAll(/\bopen\('[^']+', ('[^']+'|[A-Z_]+)\)/g)].map(m => h.get(m[1]));
  assert.ok(names.includes('Promotions') && names.length >= 8);
  names.forEach(n => assert.ok(h.plain(h.get('START_HERE_SHEETS')).includes(n), n));
  mock.ss.insertSheet('Promotions');
  assert.equal(h.ctx.openSheetByName('Promotions'), true);
});

test('locked statements: asked for before one fails, only with a bank that sends them; never counted as pending', () => {
  assert.equal(configured({ LAFISE: true }).steps().pdfSaved, undefined);
  const { h, steps } = configured({ BHD: true, LAFISE: true });
  assert.deepEqual([steps().pdfSaved.status, steps().pdfSaved.action.fn], ['optional', 'openSetupWizard']);
  assert.match(steps().pdfSaved.detail, /^BHD \(and/);
  h.ctx.savePdfPassword({ value: '00000000000' });
  const saved = steps().pdfSaved;
  assert.deepEqual([saved.status, saved.action], ['done', null]);
  assert.doesNotMatch(JSON.stringify(saved), /0000/, 'never the password');
});

test('the screen size: offered until one is chosen', () => {
  const { h, steps } = configured();
  assert.deepEqual([steps().display.status, steps().display.action.fn], ['optional', 'setDisplaySizeWide']);
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', 'FHD');
  assert.equal(steps().display, undefined);
});

test('investments: IBKR offered while not connected; a balance read from statements does not ask to type them', () => {
  const { h, steps, ledger } = configured();
  assert.deepEqual([steps().ibkr.status, steps().ibkr.action.fn], ['optional', 'openIbkrDialog']);
  ledger([[h.date(2026, 11, 30), 'Pension A', 'Valuation', '', '', '', 1000, '', 'DOP', 'statement', '', 'afp:2026-11-30'],
    [h.date(2026, 11, 30), 'Fund B', 'Valuation', '', '', '', 1000, '', 'DOP', 'manual', '', ''],
    [h.date(2026, 9, 30), 'Pension C', 'Valuation', '', '', '', 1000, '', 'DOP', 'statement', '', 'afp:2026-09-30']]);
  const s = steps();
  assert.equal(s.ibkr.status, 'optional');
  assert.match(s['balance-Pension A'].detail, /^Read from its emailed statements/);
  assert.match(s['balance-Fund B'].detail, /Add each new statement/);
  assert.equal(s['balance-Pension C'].status, 'warn');
  assert.match(s['balance-Pension C'].detail, /^78 days ago — its statements are read when they arrive/);
});

test('a possible split warns; a sale with no known cost is only said', () => {
  const { h, mock, steps, ledger } = configured();
  ledger([[h.date(2026, 3, 1), 'HAPI', 'Sell', 'GONE', 2, 80, 160, '', 'USD', 'email', '', ''],
    [h.date(2026, 6, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', '']]);
  assert.equal(steps().splitHint, undefined);
  assert.deepEqual([steps().salesNoCost.status, steps().salesNoCost.title], ['optional', '1 sale(s) this year with no known cost']);
  const HC = h.plain(h.get('HC')), sheet = mock.ss.insertSheet('Holdings');
  sheet.getRange(10, HC.ticker).setValue('XYZ'); sheet.getRange(10, HC.account).setValue('HAPI');
  sheet.getRange(10, HC.sourceRaw).setValue('last known — possible 3-for-1 split');
  assert.equal(steps().splitHint.status, 'warn');
  assert.match(steps().splitHint.detail, /^HAPI XYZ: its price looks like a 3-for-1 split — add a Split row/);
});

test('the menu: in groups, nothing lost, Start here first and Reset System last and apart', () => {
  const { h, mock } = configured();
  h.ctx.onOpen();
  const items = mock.ui.menus[0].items, groups = [[]];
  items.forEach(i => i.separator ? groups.push([]) : groups[groups.length - 1].push(i.sub ? i.sub.caption : i.fn));
  assert.deepEqual(groups, [['openStartHere'],
    ['runGmailMonitor', 'openDateRangeDialog', 'recategorizeAllTransactionsPrompt', 'openSplitDialog'],
    ['openDashboard', 'openPromotions'],
    ['refreshInvestmentsNow', 'openValuationDialog', 'openPortfolioPasteDialog', 'openIbkrDialog'],
    ['sendDailySummaryNow', 'sendMonthlySummaryNow', 'sendYearlySummaryNow'],
    ['openSetupWizard', '🖥️ Display size', 'toggleSettingsTabs', 'viewConfig'],
    ['resetSystem']]);
});

// reported (screenshot): the bar of "% of income spent" ended at the part of the month gone, so it stayed at the left
test('% of income spent: its bar fills the card (spent, then the rest of the income), in the color its line says', () => {
  const { h, mock } = configured();
  h.ctx.buildOrRefreshDashboard();
  const sheet = mock.ss.getSheetByName('Dashboard');
  const bar = String(sheet.getRange(9, 4).getValue()), line = String(sheet.getRange(10, 4).getValue());
  const parts = spent => bar.match(/^=SPARKLINE\(\{(.+?)\},\{"charttype"/)[1].split(/,(?=1-)/)
    .map(f => Number(vm.runInNewContext(f.replace(/\$D\$8/g, String(spent)).replace(/\b(MIN|MAX)\b/g, m => 'Math.' + m.toLowerCase())).toFixed(4)));
  assert.deepEqual([parts(0), parts(0.27), parts(1.3)], [[0, 1], [0.27, 0.73], [1, 0]]);
  assert.match(bar, /"max",1;/);
  const limit = s => s.match(/\$D\$8<=(.+?)\+0\.05/)[1];
  assert.equal(limit(bar), limit(line), 'the same limit as "on track"');
});
