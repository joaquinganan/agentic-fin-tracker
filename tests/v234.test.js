'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');
const { holdingRow } = require('./holdings_rows');

// v1.1.134 (reported, execution log and screenshot of Holdings):
// (1) "investments › holdings table: 195 s", 159 s of it before the clean-up: removing the last build's folded groups
//     asked the depth of every row up to 600 and every column up to 30 (~630 calls). Each build records its groups;
//     the next removes those. With no record, only up to the last used row.
// (2) Positions' rows of uneven height: the right panel's titles (Performance, Value over time) set 28 px on rows they
//     share with positions at 2K / 4K, and row heights of another layout outlived the rebuild.
// (3) "Value over time" a flat line on an axis from 0 to 30000, without US$.
// (4) Crypto without "Day" and "30 days": now from Coinbase (v1.1.185, on purpose: since the last daily close, not 12:00 AM).
function holdings(size, extra) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (size) h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const rows = [
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'MSFT', 1, 400, 380, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 25, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 8), 'Pension fund', 'Valuation', '', '', '', 800000, '', 'DOP', 'manual', '', '']].concat(extra ? extra(h) : []);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  h.ctx.getConfig = () => ({ email: 'user@example.com' });
  const logs = [];
  const log = h.ctx.Logger.log;
  h.ctx.Logger.log = m => { logs.push(String(m)); return log(m); };
  return { h, mock, logs, sheet: () => mock.ss.getSheetByName('Holdings') };
}
const groupCalls = (logs, name) => logs.filter(l => l.startsWith('⏱ ' + name + ' › groups (')).map(l => Number(l.match(/\((\d+) calls\)/)[1]));

/* ---------- (1) groups ---------- */
test('a rebuild removes the groups the last build recorded — a few calls, not ~630', () => {
  const { h, logs, sheet } = holdings();
  h.ctx.refreshHoldings();
  const recorded = h.plain(h.ctx.readSheetGroups()).Holdings;
  assert.ok(recorded && recorded.some(g => g.kind === 'rows') && recorded.some(g => g.kind === 'cols'), JSON.stringify(recorded));
  h.ctx.refreshHoldings(null, { redraw: true });   // v1.1.190: on purpose — over the same look, only the figures are written
  const calls = groupCalls(logs, 'Holdings').pop();
  assert.ok(calls <= 2 * recorded.length, 'calls: ' + calls);
  // and nothing is grouped twice: every grouped row is at depth 1
  const depths = Object.values(sheet().rowDepth).filter(d => d > 0);
  assert.ok(depths.length > 0 && depths.every(d => d === 1), JSON.stringify(sheet().rowDepth));
  assert.ok(Object.values(sheet().colDepth).every(d => d <= 1));
});

test('no record (the first run after updating): only up to the last used row and column', () => {
  const { h, logs, sheet } = holdings();
  h.ctx.refreshHoldings();
  h.ctx.PropertiesService.getScriptProperties().deleteProperty('SHEET_GROUPS');
  h.ctx.refreshHoldings(null, { redraw: true });
  const calls = groupCalls(logs, 'Holdings').pop();
  assert.ok(calls < 120, 'calls: ' + calls + ' (it was ~630)');
  assert.ok(Object.values(sheet().rowDepth).every(d => d <= 1), 'the old groups were found and removed');
});

test('a recorded group that moved (rows inserted by hand) is still found by the scan', () => {
  const { h, sheet } = holdings();
  h.ctx.refreshHoldings();
  const all = h.plain(h.ctx.readSheetGroups());
  all.Holdings = all.Holdings.map(g => Object.assign({}, g, { first: g.first + 40, last: g.last + 40 }));   // not where it is now
  h.ctx.PropertiesService.getScriptProperties().setProperty('SHEET_GROUPS', JSON.stringify(all));
  h.ctx.refreshHoldings(null, { redraw: true });
  assert.ok(Object.values(sheet().rowDepth).every(d => d <= 1), JSON.stringify(sheet().rowDepth));
});

test('the Dashboard records its folded groups and removes them the same way', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', '[]']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  assert.equal(h.plain(h.ctx.readSheetGroups()).Dashboard.length, 2, 'income & deductions, the month table (FHD)');
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard');
  assert.ok(Object.values(dash.rowDepth).every(d => d <= 1), JSON.stringify(dash.rowDepth));
  assert.ok(!/const last = Math\.min\(sheet\.getMaxRows\(\), 600\)/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', '04_sheetsWriter.gs'), 'utf8')));
});

/* ---------- (2) row heights ---------- */
test('2K / 4K: the right panel\'s titles leave the positions\' rows alone; another layout\'s heights are reset', () => {
  const { h, sheet } = holdings();
  h.ctx.setDisplaySizeFHD();   // FHD sets its own heights (Performance under the positions: 28)
  sheet().setRowHeight(12, 34);   // and an older layout's height on what is a position's row now
  h.ctx.setDisplaySizeWide();
  const s = sheet(), first = 10, total = [...s.cells.entries()].find(([k, v]) => /^TOTAL · /.test(String(v)))[0].split(',').map(Number)[0];
  const heights = [];
  for (let r = first; r <= total; r++) heights.push(s.rowHeights[r] === undefined ? 21 : s.rowHeights[r]);
  assert.ok(heights.every(x => x === 21), 'rows ' + first + '–' + total + ': ' + heights.join(','));
  // the Performance and Value over time titles at the right: no height of their own
  const perfRow = [...s.cells.entries()].find(([k, v]) => /Performance/.test(String(v)))[0].split(',').map(Number)[0];
  assert.ok((s.rowHeights[perfRow] || 21) === 21);
});

test('FHD: Performance is under the positions, its title keeps 28 px', () => {
  const { h, sheet } = holdings();
  h.ctx.setDisplaySizeFHD();
  const s = sheet(), perfRow = [...s.cells.entries()].find(([k, v]) => /Performance/.test(String(v)))[0].split(',').map(Number)[0];
  assert.equal(s.rowHeights[perfRow], 28);
});

/* ---------- (3) the value chart ---------- */
test('the value chart\'s axis: a little around the values, round steps, never below 0', () => {
  const { ctx, plain } = load();
  assert.deepEqual(plain(ctx.chartAxisWindow([23700, 24100, 25400, 24500])), { min: 23000, max: 26000 });
  assert.deepEqual(plain(ctx.chartAxisWindow([500, 520])), { min: 480, max: 540 });
  assert.deepEqual(plain(ctx.chartAxisWindow([10, 12])), { min: 9, max: 13 });
  assert.equal(plain(ctx.chartAxisWindow([0, 5])).min, 0);
  assert.deepEqual(plain(ctx.chartAxisWindow([])), { min: 0, max: 1 });
});

test('the chart uses that window, in US$, and its data column is in US$', () => {
  const { h, mock, sheet } = holdings('WIDE');
  h.ctx.refreshHoldings();
  const hist = mock.ss.getSheetByName('Portfolio History');
  const total = hist.getDataRange().getValues().find(r => r[1] === 'TOTAL');
  const earlier = total.slice(); earlier[0] = h.date(2026, 11, 1); earlier[5] = Number(total[5]) * 0.95;
  hist.appendRow(earlier);
  h.ctx.refreshHoldings();
  const chart = sheet().charts[sheet().charts.length - 1].cfg;
  const v = chart.options.vAxis;
  assert.equal(v.format, '"US$"#,##0');
  assert.ok(v.viewWindow.min > 0 && v.viewWindow.max > v.viewWindow.min, JSON.stringify(v.viewWindow));
  const HC = h.plain(h.get('HC'));
  assert.ok(sheet().styles.some(s => s.m === 'setNumberFormat' && s.rect.c1 === HC.history + 1 && s.v === '"US$"#,##0'));
});

/* ---------- (4) crypto: day and 30 days ---------- */
test('Coinbase daily candles → the closes, oldest first; a failure → nothing', () => {
  const mock = makeServices();
  const { ctx, plain, get } = load({ services: mock.services });
  const now = Date.UTC(2026, 11, 14, 16);
  const url = get('CRYPTO_DAILY_URL')('ETH-USD', now);
  mock.http.responses[url] = { code: 200, body: JSON.stringify([[now - 86400000, 1, 1, 1, 2400, 9], [now - 2 * 86400000, 1, 1, 1, 2300, 9], [now - 3 * 86400000, 1, 1, 1, 2350, 9]]) };
  assert.deepEqual(plain(ctx.fetchCryptoDaily(['ETHUSD', 'GOOGL'], now)).ETHUSD.closes, [2350, 2300, 2400]);
  mock.http.responses[url] = { code: 500, body: 'oops' };
  assert.deepEqual(plain(ctx.fetchCryptoDaily(['ETHUSD'], now)), {});
});

test('crypto\'s day against the last daily close; its 30 days as a sparkline of the closes', () => {
  const { ctx } = load();
  assert.ok(Math.abs(ctx.cryptoDayChange(2420, 2200) - 0.1) < 1e-12);
  assert.equal(ctx.cryptoDayChange(2420, undefined), '');
  assert.equal(ctx.cryptoSparkFormula([1, 2.5, 0.00000324], '#123456'), '=SPARKLINE({1,2.5,0.00000324},{"charttype","line";"color","#123456";"linewidth",1.5})');
  assert.equal(ctx.cryptoSparkFormula([1], '#1'), '');
});

test('Holdings: ETHUSD gets its day and its 30 days; Portfolio History keeps no session change for it', () => {
  const { h, mock, sheet } = holdings('WIDE', hh => [[hh.date(2026, 9, 26), 'HAPI', 'Snapshot', 'ETHUSD', 0.5, 2600, 1100, '', 'USD', 'manual', '', '']]);
  mock.http.responses['https://api.coinbase.com/v2/prices/ETH-USD/spot'] = { code: 200, body: JSON.stringify({ data: { amount: '2420' } }) };
  h.ctx.fetchCryptoDaily = () => ({ ETHUSD: { closes: [2300, 2250, 2400], prevClose: 2200 } });
  h.ctx.refreshHoldings();
  const DAY = h.get('DAY_CHANGE_COL');
  const eth = holdingRow(h, sheet(), 'ETHUSD');
  assert.ok(Math.abs(sheet().getRange(eth.row, DAY).getValue() - 0.1) < 1e-9, 'since the last daily close');
  assert.match(String(eth.spark), /^=SPARKLINE\(\{2300,2250,2400\},/);
  const hist = mock.ss.getSheetByName('Portfolio History').getDataRange().getValues().find(r => r[2] === 'ETHUSD');
  assert.equal(hist[6], '', 'no session change recorded for crypto');
  // Coinbase unavailable: both empty, nothing breaks
  h.ctx.fetchCryptoDaily = () => ({});
  h.ctx.refreshHoldings();
  const again = holdingRow(h, sheet(), 'ETHUSD');
  assert.equal(sheet().getRange(again.row, DAY).getValue(), '');
  assert.equal(again.spark, '');
});
