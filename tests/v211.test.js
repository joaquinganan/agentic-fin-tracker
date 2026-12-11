'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.111: the Dashboard in the mock's style, and "Your cards" one line per card (reported: its wrapped two-line cells
// made the category rows beside it tall).
function book(cards) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true, BDI: true })], ['cards', JSON.stringify(cards || [])]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  return { h, mock, dash: mock.ss.getSheetByName('Dashboard') };
}
const CARDS = [{ bank: 'LAFISE', product: 'LAFISE_CLASICA', closeDay: 20, dueDay: 12 }, { bank: 'BDI', product: 'BDI_VISA_CLASICA', closeDay: 9, dueDay: 25 }];
const find = (sheet, pred) => [...sheet.cells.entries()].filter(([, v]) => pred(String(v))).map(([k, v]) => ({ r: +k.split(',')[0], c: +k.split(',')[1], v }));

test('"Your cards": one line per card, clipped — never wrapped (the category rows share them); the long text in a note', () => {
  const { mock, dash } = book(CARDS);
  const range = mock.ss.getRangeByName('DASH_CARDSUM'), r = range.getRow(), c = range.getColumn();
  for (let i = 0; i < 2; i++) assert.ok(!/\n/.test(String(dash.getRange(r + i, c).getValue())) && !/\n/.test(String(dash.getRange(r + i, c + 2).getValue())));
  const clip = dash.styles.filter(s => s.m === 'setWrapStrategy' && s.v === 'CLIP' && s.rect.r1 === r);
  assert.deepEqual(clip.map(s => s.rect.c1).sort(), [c, c + 2]);
  assert.ok(!dash.styles.some(s => s.m === 'setWrap' && s.v === true && s.rect.r1 <= r + 5 && s.rect.r2 >= r && s.rect.c1 >= c), 'no wrap on the cards');
  assert.ok(dash.styles.some(s => s.m === 'setNotes' && s.rect.r1 === r && s.rect.c1 === c + 2), 'notes with the whole text');
});

test('categories: "vs. avg" (this month ÷ its usual month − 1) in F, the bar alone in E; ▲ red, ▼ green; empty categories grey', () => {
  const { dash } = book(CARDS);
  const head = find(dash, v => v === 'vs. avg')[0];
  assert.equal(head.c, 6);
  assert.equal(dash.getRange(head.r + 1, 6).getValue(), '=IF(OR(C' + (head.r + 1) + '=0,G' + (head.r + 1) + '=0),"",C' + (head.r + 1) + '/G' + (head.r + 1) + '-1)');
  assert.ok(!dash.merges.some(m => m.c1 === 5 && m.c2 === 6 && m.r1 >= head.r && m.r1 < head.r + 40), 'E:F no longer merged');
  assert.ok(dash.cfRules.some(x => x.whenNumberGreaterThan === 0.1 && x.setFontColor === '#C00000'));
  assert.ok(dash.cfRules.some(x => x.whenNumberLessThan === -0.1 && x.setFontColor === '#548235'));
  assert.ok(dash.cfRules.some(x => x.whenFormulaSatisfied === '=$C' + (head.r + 1) + '=0'));
});

test('SPENT shows the month\'s pace while it runs; Fixed vs. variable has bars', () => {
  const { dash } = book(CARDS);
  assert.match(String(dash.getRange(9, 3).getValue()), /^=IF\(TEXT\(\$D\$3,"yyyymm"\)=TEXT\(TODAY\(\),"yyyymm"\),"Pace RD\$"&TEXT\(\$C\$\d+\/DAY\(TODAY\(\)\)\*DAY\(EOMONTH\(TODAY\(\),0\)\)/);
  const fixed = find(dash, v => v === 'Fixed (this month)')[0];
  assert.match(String(dash.getRange(fixed.r, 13).getValue()), /^=SPARKLINE\(L\d+,\{"charttype","bar";"max",MAX\(MAX\(\$L\$\d+:\$L\$\d+\),1\)/);
  assert.match(String(dash.getRange(fixed.r, 12).getValue()), /^=INDEX\(/);
});

test('Spending by month: the month on show in the accent, the others grey — two stacked series in hidden Q:R', () => {
  const { dash } = book(CARDS);
  const head = find(dash, v => v === 'Month on show')[0];
  assert.equal(head.c, 18);
  assert.equal(dash.getRange(head.r + 1, 17).getValue(), '=IF(1=$C$3,0,C' + (head.r + 1) + ')');
  assert.equal(dash.getRange(head.r + 1, 18).getValue(), '=IF(1=$C$3,C' + (head.r + 1) + ',0)');
  assert.ok(dash.hidden.includes(17) && dash.hidden.includes(18));
  const chart = dash.charts.find(x => x.cfg.type === 'COLUMN');
  assert.equal(chart.cfg.options.isStacked, true);
  assert.equal(chart.cfg.ranges.length, 2);
});

// v1.1.112 (reported with a screenshot): "#VALUE!" under SPENT and in the income title — TEXT() reads the D of "RD$#,##0" as
// the day of a date; and the right column's titles (Fixed vs. variable, By bank, Not spending) still made a category row tall.
test('no TEXT() with a currency inside its format (the D of RD$ is a day code); the right column\'s titles keep the row\'s height', () => {
  const { mock, dash } = book(CARDS);
  for (const sheet of mock.ss.getSheets()) {
    const bad = [...sheet.cells.values()].map(String).filter(v => /^=/.test(v) && /TEXT\([^"]*"[^"]*RD\$[^"]*"\)/.test(v));
    assert.deepEqual(bad, [], sheet.getName());
  }
  const titles = ['Fixed vs. variable', 'By bank', 'Not spending'].map(t => find(dash, v => v.indexOf('="' + t) === 0)[0]);
  titles.forEach(t => { assert.ok(t && t.c === 10, JSON.stringify(t)); assert.equal(dash.rowHeights[t.r], undefined, 'row ' + t.r); });
  const left = find(dash, v => v.indexOf('="Where the money went') === 0)[0];
  assert.equal(dash.rowHeights[left.r], 28, 'the left column\'s titles keep theirs');
});
