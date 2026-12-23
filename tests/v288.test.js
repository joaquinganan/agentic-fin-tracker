'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.188, the rest of the regression that could lose something: a window closed 1.5 s after "Save" even when another run
// held the run lock, and what was typed was gone; unticking a bank deleted its cards; "Balance or deposit" ignored Kind for an
// account already listed; Reset System left sheets and the IBKR token. All the data here is invented.
function book(rows) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services, now: '2026-12-18' });
  const cfg = mock.ss.insertSheet('Configuration');
  (rows || [['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BHD":true,"BANESCO":true}'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'],
    ['deductionMode', 'manual']]).forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  return { h, mock };
}
/** Another run holds the run lock while fn runs. */
function whileAnotherRuns(mock, fn) {
  assert.equal(mock.lock.held, false);
  mock.lock.held = true;
  try { return fn(); } finally { mock.lock.held = false; }
}

/** The last window opened, as a page: its script runs on simple elements, and google.script.run calls the script. */
function openPage(h, mock, values) {
  const html = mock.ui.dialogs[mock.ui.dialogs.length - 1].html, els = {}, page = { closed: false, calls: [], values: els };
  const make = () => ({ value: '', checked: false, disabled: false, textContent: '', innerHTML: '', className: '', style: {}, children: [], on: {}, options: [],
    addEventListener(e, f) { this.on[e] = f; }, appendChild(x) { this.children.push(x); }, insertBefore() {}, removeChild() {}, setAttribute() {}, getAttribute: () => '',
    scrollIntoView() {}, querySelector: () => make(), querySelectorAll: () => [] });
  const el = id => els[id] || (els[id] = make());
  const timers = [];
  const runner = (ok, fail) => new Proxy({}, { get: (_, name) => {
    if (name === 'withSuccessHandler') return f => runner(f, fail);
    if (name === 'withFailureHandler') return f => runner(ok, f);
    return (...args) => {
      page.calls.push(name);
      let r;
      try { r = h.ctx[name](...args.map(a => (a === undefined ? a : vm.runInContext('(' + JSON.stringify(a) + ')', h.ctx)))); } catch (error) { if (fail) fail(String(error)); return; }
      if (ok) ok(r === undefined ? undefined : JSON.parse(JSON.stringify(r)));
    };
  } });
  const box = vm.createContext({ console, setTimeout: f => { timers.push(f); }, google: { script: { run: runner(), host: { close: () => { page.closed = true; } } } },
    document: { getElementById: el, createElement: make, querySelectorAll: () => [], querySelector: q => (/:checked/.test(q) ? { value: values.mode } : make()) } });
  page.fill = v => Object.keys(v).forEach(k => { const e = el(k); if (typeof v[k] === 'boolean') e.checked = v[k]; else e.value = v[k]; });
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach(m => vm.runInContext(m[1], box));
  page.fill(values);
  page.run = code => { vm.runInContext(code, box); timers.splice(0).forEach(f => f()); };
  page.submit = id => { el(id).on.submit({ preventDefault() {} }); timers.splice(0).forEach(f => f()); };
  page.text = id => el(id).textContent + el(id).innerHTML;
  return page;
}

/* ---------- 13: a window never closes before what you typed is saved ---------- */
test('Balance or deposit: with another run in progress the window stays open with what you typed; saved on the next try', () => {
  const { h, mock } = book();
  h.ctx.openValuationDialog();
  const page = openPage(h, mock, { account: 'Fondo de prueba', kind: 'Fund', date: '2026-12-01', mode: 'amount', amount: '1500', currency: 'DOP' });
  const alerts = mock.ui.alerts.length;
  whileAnotherRuns(mock, () => page.run('save()'));
  assert.equal(page.closed, false, 'still open');
  assert.match(page.text('status'), /[Aa]nother run is in progress/);
  assert.equal(page.values.save.disabled, false, 'the button works again');
  assert.equal(mock.ui.alerts.length, alerts, 'no alert over the window: it says it itself');
  assert.equal(mock.ss.getSheetByName('Investment Ledger'), null);
  page.run('save()');
  assert.equal(page.closed, true);
  const rows = h.plain(mock.ss.getSheetByName('Investment Ledger')._rows(12));
  assert.deepEqual(rows.map(r => [r[1], r[2], r[6]]), [['Fondo de prueba', 'Valuation', 1500]]);
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Balance saved/);
  assert.ok(mock.ss.getSheetByName('Holdings'), 'and Holdings was updated');
});

test('Paste a portfolio: the same', () => {
  const { h, mock } = book();
  h.ctx.openPortfolioPasteDialog();
  const text = 'Total assets\n$1,000.00\nTotal money\n$100.00\nAAPL\n5\n$900.00\n+$50.00 (+5.88%)\n';
  const page = openPage(h, mock, { account: 'HAPI', date: '2026-12-10', text });
  const alerts = mock.ui.alerts.length;
  whileAnotherRuns(mock, () => page.run('save()'));
  assert.equal(page.closed, false);
  assert.match(page.text('result'), /[Aa]nother run is in progress/);
  assert.deepEqual([page.values.save.disabled, page.values.preview.disabled, page.values.text.value === text], [false, false, true]);
  assert.equal(mock.ui.alerts.length, alerts);
  page.run('save()');
  assert.equal(page.closed, true);
  assert.deepEqual(h.plain(mock.ss.getSheetByName('Investment Ledger')._rows(12)).map(r => r[3]).sort(), ['AAPL', 'CASH']);
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Snapshot saved/);
});

const WIZARD = { email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: '50000', notifyHour: '8', bank_bhd: true, dedManual: true };
test('Setup Wizard: the same', () => {
  const { h, mock } = book();
  h.ctx.openSetupWizard();
  const page = openPage(h, mock, WIZARD);
  const alerts = mock.ui.alerts.length;
  whileAnotherRuns(mock, () => page.submit('setupForm'));
  assert.equal(page.closed, false);
  assert.match(page.text('status'), /[Aa]nother run is in progress/);
  assert.equal(page.values.saveBtn.disabled, false);
  assert.equal(mock.ui.alerts.length, alerts);
  assert.equal(h.ctx.getConfig().email, 'user@example.com', 'nothing written');
  page.submit('setupForm');
  assert.equal(page.closed, true);
  assert.deepEqual([h.ctx.getConfig().email, h.ctx.getConfig().monthlyIncome], ['owner@example.com', 50000]);
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Configuration saved and Dashboard updated/);
});

test('what the script refuses, or an error, is said in the window, which stays open', () => {
  const { h, mock } = book();
  h.ctx.openValuationDialog();
  const page = openPage(h, mock, { account: 'Fondo de prueba', kind: 'Fund', date: '2027-05-01', mode: 'amount', amount: '1500', currency: 'DOP' });
  page.run('save()');
  assert.equal(page.closed, false, 'a date in the future');
  assert.ok(page.text('status').length > 10 && page.values.save.disabled === false);
  page.fill({ date: '2026-12-01' });
  const real = h.ctx.valuationRow;
  h.ctx.valuationRow = () => { throw new Error('Service Spreadsheets failed'); };
  page.run('save()');
  h.ctx.valuationRow = real;
  assert.equal(page.closed, false);
  assert.match(page.text('status'), /Service Spreadsheets failed/);
  assert.equal(mock.lock.held, false, 'and the run lock is free');
});

test('saved, but another run starts before the sheets are updated: it is said that it is saved, and how to see it', () => {
  const { h, mock } = book();
  const saved = h.plain(h.ctx.addValuationEntry({ account: 'Fondo de prueba', kind: 'Fund', date: '2026-12-01', mode: 'amount', amount: '1500', currency: 'DOP' }));
  assert.equal(saved.ok, true);
  whileAnotherRuns(mock, () => h.ctx.finishInvestmentEntry(saved.message));
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Balance saved[\s\S]*Refresh Investments/);
  assert.equal(h.plain(h.ctx.saveSetupConfig({ email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'auto', deductions: {},
    banksToTrack: { BHD: true }, notify: { enabled: true, hour: 9, sections: { totals: true } } })).ok, true);
  assert.ok(mock.triggers.some(t => t.getHandlerFunction() === 'sendDailySummary'), 'the summary\'s hour is part of what is saved');
  whileAnotherRuns(mock, () => h.ctx.finishSetup());
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Configuration saved[\s\S]*Dashboard/);
  assert.doesNotMatch(mock.ui.alerts[mock.ui.alerts.length - 1], /before starting a new one/);
});

test('Split: a busy run is said in the window only (an alert could close it)', () => {
  const { h, mock } = book();
  const tx = mock.ss.getSheetByName('Transactions'), row = new Array(15).fill('');
  Object.assign(row, { 0: h.date(2026, 12, 1), 1: 'BHD', 2: 'TIENDA', 3: 100, 4: 'DOP', 11: 'Transaction', 12: 'm1' });
  tx.getRange(2, 1, 1, 15).setValues([row]);
  const alerts = mock.ui.alerts.length;
  const parts = [{ category: 'Groceries', amount: 60 }, { category: 'Restaurants', amount: 40 }];
  assert.match(whileAnotherRuns(mock, () => h.ctx.saveSplit('m1', parts)).message, /Another run/);
  assert.match(whileAnotherRuns(mock, () => h.ctx.removeSplit('m1')).message, /Another run/);
  assert.equal(mock.ui.alerts.length, alerts);
  whileAnotherRuns(mock, () => h.ctx.withRunLock(() => 1));
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Another run is already in progress/, 'a menu action still says it with an alert');
});

/* ---------- 18: the cards of a bank you untick, and the Kind of an account ---------- */
const wizardInput = (banks, cards) => ({ email: 'user@example.com', incomeCurrency: 'DOP', monthlyIncome: 80000, deductionMode: 'manual', deductions: {},
  banksToTrack: banks, cards, notify: { enabled: false } });
const BHD_CARD = { bank: 'BHD', product: 'BHD_MIPAIS', closeDay: 5, dueDay: 25 }, BANESCO_CARD = { bank: 'BANESCO', product: 'other', name: 'Mi tarjeta', cashback: 2, closeDay: 10, dueDay: 3 };

test('Setup Wizard: unticking a bank hides its cards and keeps them; ticking it again brings them back with their days', () => {
  const { h, mock } = book();
  const save = (banks, cards) => assert.equal(h.ctx.saveSetupConfig(wizardInput(banks, cards)).ok, true);
  const shown = () => h.plain(h.ctx.getConfig().cards).map(c => c.bank);
  const prefill = () => { h.ctx.openSetupWizard(); return JSON.parse(mock.ui.dialogs.pop().html.match(/const EXISTING = (\{.*\});/)[1]).cards; };
  save({ BHD: true, BANESCO: true }, [BHD_CARD, BANESCO_CARD]);
  assert.deepEqual(shown(), ['BHD', 'BANESCO']);
  save({ BHD: true, BANESCO: false }, [BHD_CARD]);
  assert.deepEqual(shown(), ['BHD'], 'nothing shows a card of a bank you don\'t track');
  assert.deepEqual(prefill().map(c => [c.bank, c.name, c.closeDay, c.dueDay, c.cashback]), [['BHD', '', 5, 25, null], ['BANESCO', 'Mi tarjeta', 10, 3, 2]], 'the Wizard still has it');
  save({ BHD: true, BANESCO: false }, [BHD_CARD]);
  assert.equal(prefill().length, 2, 'also after saving again');
  save({ BHD: true, BANESCO: false }, [BHD_CARD, BANESCO_CARD]);
  assert.equal(prefill().length, 2, 'given with its bank unticked: not doubled');
  save({ BHD: true, BANESCO: true }, [BHD_CARD, BANESCO_CARD]);
  assert.deepEqual(shown(), ['BHD', 'BANESCO']);
  assert.equal(prefill().length, 2, 'once each');
  save({ BHD: true, BANESCO: true }, [BHD_CARD]);
  assert.equal(prefill().length, 1, 'a card you remove with its bank ticked is removed');
});

test('a configuration whose list of banks doesn\'t name a card\'s bank still shows the card', () => {
  const { h } = book([['Key', 'Value'], ['email', 'user@example.com'], ['banksToTrack', '{"BHD":true}'], ['monthlyIncome', 1], ['cards', JSON.stringify([BANESCO_CARD])]]);
  assert.deepEqual(h.plain(h.ctx.getConfig().cards).map(c => c.bank), ['BANESCO']);
});

test('Balance or deposit: the Kind you choose is saved for an account already listed, and the window shows the one it has', () => {
  const { h, mock } = book();
  const add = (o) => h.plain(h.ctx.addValuationEntry(Object.assign({ account: 'Mi cuenta', kind: 'Fund', date: '2026-12-01', mode: 'amount', amount: '1500', currency: 'DOP' }, o)));
  const kinds = () => h.plain(h.ctx.readInvestmentAccounts()).filter(a => /mi\s+cuenta/i.test(a.account)).map(a => a.kind);
  add();
  assert.deepEqual(kinds(), ['Fund']);
  const r = add({ account: 'mi  CUENTA', kind: 'Savings', date: '2026-12-02' });
  assert.deepEqual(kinds(), ['Savings'], 'the same account, not another row');
  assert.match(r.message, /Savings[\s\S]*Fund/, 'and it is said');
  assert.equal(h.ctx.refreshHoldings().savings.length, 1, 'it moves to the savings accounts');
  h.ctx.openValuationDialog();
  const page = openPage(h, mock, { account: 'Mi cuenta', kind: 'Fund', date: '2026-12-03', mode: 'amount', amount: '1600', currency: 'DOP' });
  page.run('accountChosen()');
  assert.equal(page.values.kind.value, 'Savings', 'picking the account picks its Kind, so saving a balance never changes it by itself');
  page.run('save()');
  assert.deepEqual(kinds(), ['Savings']);
  page.fill({ account: 'Otra cuenta', kind: 'Pension' });
  page.run('accountChosen()');
  assert.equal(page.values.kind.value, 'Pension', 'an account not listed keeps what you chose');
});

test('a Kind of your own in Investment Accounts is offered and never replaced by another', () => {
  const { h, mock } = book();
  h.ctx.readInvestmentAccounts();
  const acc = mock.ss.getSheetByName('Investment Accounts');
  acc.getRange(acc.getLastRow() + 1, 1, 1, 5).setValues([['Mi terreno', 'Land', '', '', '']]);
  h.ctx.openValuationDialog();
  const html = mock.ui.dialogs[mock.ui.dialogs.length - 1].html;
  assert.match(html, /<option>Land<\/option>/);
  assert.match(html, /#kindHint \{ height: \d+px/, 'a text appearing on leaving the account moved the button being clicked, and the click was lost (seen in Chromium)');
  const page = openPage(h, mock, { account: 'Mi terreno', kind: 'Fund', date: '2026-12-03', mode: 'amount', amount: '1600', currency: 'DOP' });
  page.run('accountChosen(); save()');
  assert.equal(h.plain(h.ctx.readInvestmentAccounts()).find(a => a.account === 'Mi terreno').kind, 'Land');
  // a statement's balance (BDI savings) never changes the Kind of an account you listed
  h.ctx.ensureInvestmentAccount('mi  terreno', 'Savings', '');
  assert.equal(h.plain(h.ctx.readInvestmentAccounts()).filter(a => /terreno/i.test(a.account)).length, 1);
});

/* ---------- 15: Reset System ---------- */
const SRC = process.env.GS_BUNDLE ? fs.readFileSync(process.env.GS_BUNDLE, 'utf8')
  : fs.readdirSync(process.env.GS_ROOT || path.join(__dirname, '..', 'src')).map(f => fs.readFileSync(path.join(process.env.GS_ROOT || path.join(__dirname, '..', 'src'), f), 'utf8')).join('\n');

test('Reset System leaves only the investment tabs and your own sheets, and forgets everything the script kept', () => {
  const { h, mock } = book();
  mock.ss.insertSheet('Mis apuntes');
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 1, 12).setValues([[h.date(2026, 12, 1), 'HAPI', 'Snapshot', 'AAPL', 10, 100, 900, '', 'USD', 'manual', '', '']]);
  h.ctx.buildOrRefreshDashboard();
  h.ctx.refreshHoldings();
  h.ctx.readInvestmentAccounts();
  h.ctx.openPromotions();
  h.ctx.getOrCreateRawBankSheet('BHD');
  h.ctx.formatDataSheets();
  // every property the source names, with a value (a new one must be in Reset's list, or in KEPT here with its reason)
  const names = [...SRC.matchAll(/^const \w+_PROPERTY = '([^']+)'/gm)].map(m => m[1]);
  assert.ok(names.length >= 15, names.join());
  names.filter(n => !['SHEET_STYLES', 'SHEET_GROUPS', 'PDF_STATEMENT_PASSWORD'].includes(n)).forEach(n => { mock.props[n] = '"x"'; });
  mock.props['COLUMN_FIT:Transactions'] = '{}'; mock.props['COLUMN_FIT:Investment Ledger'] = '{}'; mock.props.YOURS = 'another script of the project';
  mock.props.DISPLAY_SIZE = 'FHD';
  assert.ok('Dashboard' in JSON.parse(mock.props.SHEET_GROUPS));
  h.ctx.resetSystem();
  assert.deepEqual(mock.ss.getSheets().map(s => s.getName()).sort(), ['Holdings', 'Investment Accounts', 'Investment Ledger', 'Mis apuntes', 'Portfolio History']);
  // DISPLAY_SIZE: your screen, not data. SAVINGS_BALANCES: balances on their way to the Investment Ledger, which stays
  const kept = ['Holdings', 'Investment Accounts', 'Investment Ledger', 'Portfolio History'];
  const left = Object.keys(mock.props).sort(), fits = left.filter(k => /^COLUMN_FIT:/.test(k)).map(k => k.slice(11));
  assert.ok(fits.includes('Investment Ledger') && fits.every(n => kept.includes(n)), fits.join());
  assert.deepEqual(left.filter(k => !/^COLUMN_FIT:/.test(k)), ['DISPLAY_SIZE', 'SAVINGS_BALANCES', 'SHEET_GROUPS', 'SHEET_STYLES', 'YOURS']);
  ['SHEET_GROUPS', 'SHEET_STYLES'].forEach(k => assert.deepEqual(Object.keys(JSON.parse(mock.props[k])).filter(n => !kept.includes(n)), [], k));
  assert.ok('Holdings' in JSON.parse(mock.props.SHEET_GROUPS), 'searching for its groups again takes minutes');
  assert.equal(h.ctx.isIbkrConnected(), false);
  const confirm = mock.ui.alerts[mock.ui.alerts.length - 2];
  ['Year', 'Cards', 'Categories', 'Promotions', 'IBKR'].forEach(x => assert.ok(confirm.includes(x), x + ' is named before you confirm'));
});

test('Reset System waits for a run in progress, which would make the sheets again', () => {
  const { h, mock } = book();
  h.ctx.getOrCreateLedgerSheet();
  whileAnotherRuns(mock, () => h.ctx.resetSystem());
  assert.ok(mock.ss.getSheetByName('Configuration') && mock.ss.getSheetByName('Transactions'));
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Another run/);
  h.ctx.resetSystem();
  assert.equal(mock.ss.getSheetByName('Configuration'), null);
});
