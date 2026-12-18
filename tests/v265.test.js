'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.165 (requested; figures invented): savings accounts in Holdings, apart from the investments, with the minimum you want
// to keep in each. BDI's come from the statements of its "Cuenta Digital", in DOP and USD.
const STATEMENT = fixture('bdi_estado_cuenta_pdf');
function book(size) {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size || 'WIDE');
  const led = rows => { const s = h.ctx.getOrCreateLedgerSheet(); s.getRange(s.getLastRow() + 1, 1, rows.length, 12).setValues(rows); };
  led([[h.date(2026, 3, 1), 'HAPI', 'Snapshot', 'XYZ', 10, 60, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 3, 1), 'Pension fund', 'Valuation', '', '', '', 590000, '', 'DOP', 'manual', '', '']]);
  const read = currency => h.ctx.parseStatementEmail({ getSubject: () => 'Estado de Cuenta Digital BDI ' + currency + ' - Marzo 2026.', getId: () => 'm' + currency,
    getAttachments: () => [{ getContentType: () => 'application/pdf', getName: () => 'e.pdf', copyBlob: () => currency }] }, 'BDI', h.get('BANK_PATTERNS').BDI.statement, {}, h.ctx.newParseStats());
  h.ctx.statementPdfText = c => c === 'USD' ? STATEMENT.replace('AHORRO DIGITAL', 'AHORRO DIGITAL DOLARES') : STATEMENT;
  const accounts = () => mock.ss.getSheetByName('Investment Accounts').getDataRange().getValues();
  const minimum = (name, v) => mock.ss.getSheetByName('Investment Accounts').getRange(accounts().findIndex(r => r[0] === name) + 1, 5).setValue(v);
  const sheet = () => mock.ss.getSheetByName('Holdings');
  const find = re => [...sheet().cells.entries()].filter(([, v]) => typeof v === 'string' && re.test(v)).map(([k]) => k.split(',').map(Number))[0];
  return { mock, h, led, read, accounts, minimum, sheet, find };
}

test('a BDI savings statement gives its closing balance and its day; a checking account or one that does not add up gives none', () => {
  const h = load(), read = t => h.plain(h.ctx.parseBDIAccountStatement(t));
  assert.deepEqual(read(STATEMENT).savings, { cut: '2026-03-31', closing: 2218, currency: 'DOP' });
  assert.equal(read(STATEMENT.replace('AHORRO DIGITAL', 'CORRIENTE')).savings, undefined);
  assert.equal(read(STATEMENT.replace('5,020.00 2', '5,002.00 2')).savings, undefined);
});

test('both statements reach the ledger once, as balances of two Savings accounts, also when read again', () => {
  const { h, mock, read, accounts } = book();
  read('DOP'); read('USD');
  h.ctx.runInvestmentsStep(null);
  read('USD');
  h.ctx.runInvestmentsStep(null);
  const rows = h.ctx.getOrCreateLedgerSheet().getDataRange().getValues().filter(r => /^BDI/.test(r[1]));
  assert.deepEqual(rows.map(r => [h.ctx.normalizeDateForCompare(r[0]), r[1], r[2], r[6], r[8], r[9]]).sort(), [
    ['2026-03-31', 'BDI Savings DOP', 'Valuation', 2218, 'DOP', 'statement'], ['2026-03-31', 'BDI Savings USD', 'Valuation', 2218, 'USD', 'statement']]);
  assert.deepEqual(accounts().filter(r => /^BDI/.test(r[0])).map(r => r[1]), ['Savings', 'Savings']);
  assert.equal(accounts()[0][4], 'Minimum (US$)');
  assert.equal(mock.props.SAVINGS_BALANCES, undefined, 'nothing left waiting');
});

test('never in the investments: not in the total, the returns, the history, the deposits nor the cash', () => {
  const { h, mock, led, read, find, sheet } = book();
  h.ctx.refreshHoldings();
  const history = () => mock.ss.getSheetByName('Portfolio History').getDataRange().getValues().slice(1).map(r => [r[1], r[2]].join('|')).sort();
  const before = history();
  read('USD'); h.ctx.runInvestmentsStep(null);
  led([[h.date(2026, 4, 2), 'BDI Savings USD', 'Deposit', '', '', '', 300, '', 'USD', 'manual', '', '']]);
  const out = h.ctx.refreshHoldings();
  assert.deepEqual(history(), before);
  assert.deepEqual(h.plain(out.valuations.map(v => v.account)), ['Pension fund']);
  assert.deepEqual(h.plain(out.savings.map(v => [v.account, v.value])), [['BDI Savings USD', 2218]]);
  assert.equal(out.totals.contributionsYtd.USD, 0);
  assert.equal(out.cash.some(c => /BDI/.test(c.account)), false);
  assert.equal(out.returns.accounts.some(a => /BDI/.test(a.account)), false);
  const grand = find(/^TOTAL INVESTED$/), total = String(sheet().getRange(grand[0], 29).getValue());
  assert.ok(Number(total.match(/:AC(\d+)\)$/)[1]) < grand[0], 'the total stops before Savings');
});

test('the Savings block, at both sizes: the balance in its currency, US$, its day, the minimum, and a total with the investments', () => {
  ['WIDE', 'FHD'].forEach(size => {
    const { h, read, minimum, sheet, find } = book(size);
    read('DOP'); read('USD'); h.ctx.runInvestmentsStep(null);
    minimum('BDI Savings USD', 2500);
    h.ctx.refreshHoldings();
    const O = h.plain(h.ctx.holdingsLayout(size)).other, at = (r, c) => String(sheet().getRange(r, c).getValue());
    const head = find(/^💵  Savings$/)[0], grand = find(/^TOTAL INVESTED$/)[0], perf = find(/^📐  Performance$/)[0];
    assert.ok(head > grand, size);
    const row = name => [0, 1].map(i => head + 2 + i).find(r => at(r, O.acct) === name), usd = row('BDI Savings USD'), dop = row('BDI Savings DOP');
    assert.deepEqual([at(usd, O.value), at(usd, O.units)].slice(0, 1), ['2218']);
    assert.match(at(usd, O.units), /^=IF\(.*"⚠ US\$"&TEXT\(2500-.*" short".*"✓ min\. US\$2,500".*Mar 31/);
    assert.equal(at(dop, O.units), 'Mar 31');
    assert.match(at(dop, O.usd), /\/IFERROR\(1\*RATE_USD/);
    const total = head + 6;   // v1.1.170 (on purpose): past TOTAL SAVINGS and an empty row
    assert.equal(at(total, O.acct), 'INVESTED + SAVINGS');
    assert.ok(at(total, O.usd).includes(String(grand)) && at(total, O.usd).includes(String(head + 4)));
    if (size === 'WIDE') assert.ok(perf > total, 'Performance under it');
    if (size === 'WIDE') assert.equal(sheet().rowHeights[head], 21, 'it shares its row with a position: not taller');
    sheet().merges.forEach(m => assert.ok(size === 'FHD' || m.c2 < 18 || m.c1 > 23));
  });
});

test('without savings accounts, no block', () => {
  const { h, find } = book();
  h.ctx.refreshHoldings();
  assert.equal(find(/Savings/), undefined);
});

test('Start here: asks for the minimum, warns when the balance is under it, says nothing when it is not', () => {
  const { h, mock, read, minimum } = book();
  const steps = () => Object.fromEntries(h.plain(h.ctx.startHereStatus(h.date(2026, 4, 5, 9))).steps.map(s => [s.id, s]));
  read('USD'); h.ctx.runInvestmentsStep(null);
  assert.deepEqual([steps().savingsMinimum.status, steps().savingsMinimum.action.arg], ['optional', 'Investment Accounts']);
  minimum('BDI Savings USD', 2500);
  const s = steps();
  assert.equal(s.savingsMinimum, undefined);
  assert.deepEqual([s['savings-BDI Savings USD'].status, s['savings-BDI Savings USD'].title], ['warn', 'BDI Savings USD: US$282 under your minimum']);
  minimum('BDI Savings USD', 2000);
  assert.equal(steps()['savings-BDI Savings USD'], undefined);
  assert.equal(h.ctx.openSheetByName('Investment Accounts'), true);
  assert.ok(mock.ss.getSheetByName('Investment Accounts'));
});

test('an Investment Accounts sheet from before: the new column is added, what was there stays', () => {
  const { h, mock, accounts } = book();
  const s = mock.ss.insertSheet('Investment Accounts');
  s.getRange(1, 1, 2, 4).setValues([['Account', 'Kind', 'Deposit keyword', 'Notes'], ['Mine', 'Fund', 'KEY', 'a note']]);
  const list = h.plain(h.ctx.readInvestmentAccounts());
  assert.deepEqual(list, [{ account: 'Mine', kind: 'Fund', keyword: 'KEY', minimum: 0 }]);
  assert.deepEqual(h.plain(accounts()).map(r => r.slice(0, 5)), [['Account', 'Kind', 'Deposit keyword', 'Notes', 'Minimum (US$)'], ['Mine', 'Fund', 'KEY', 'a note', '']]);
});
