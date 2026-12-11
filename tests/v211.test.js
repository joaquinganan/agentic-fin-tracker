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

test('categories: "vs. usual" (this month ÷ its usual month − 1) in F; ▲ red, ▼ green; empty categories grey', () => {
  const { dash } = book(CARDS);
  const head = find(dash, v => v === 'vs. usual')[0];   // v1.1.113: "vs. avg" became "vs. usual"
  assert.equal(head.c, 6);
  assert.equal(dash.getRange(head.r + 1, 6).getValue(), '=IF(OR(C' + (head.r + 1) + '=0,G' + (head.r + 1) + '=0),"",C' + (head.r + 1) + '/G' + (head.r + 1) + '-1)');
  assert.ok(!dash.merges.some(m => m.c1 === 5 && m.c2 === 6 && m.r1 >= head.r && m.r1 < head.r + 40), 'E:F no longer merged');
  assert.ok(dash.cfRules.some(x => x.whenNumberGreaterThan === 0.1 && x.setFontColor === '#C00000'));
  assert.ok(dash.cfRules.some(x => x.whenNumberLessThan === -0.1 && x.setFontColor === '#548235'));
  assert.ok(dash.cfRules.some(x => x.whenFormulaSatisfied === '=$C' + (head.r + 1) + '=0'));
});

test('SPENT shows the month\'s pace while it runs; Fixed vs. variable is one split bar with the amounts and shares under it', () => {
  const { dash } = book(CARDS);
  assert.match(String(dash.getRange(9, 3).getValue()), /^=IF\(TEXT\(\$D\$3,"yyyymm"\)=TEXT\(TODAY\(\),"yyyymm"\),"Pace RD\$"&TEXT\(\$C\$\d+\/DAY\(TODAY\(\)\)\*DAY\(EOMONTH\(TODAY\(\),0\)\)/);
  const bar = find(dash, v => /^=SPARKLINE\(\{\$Q\$\d+,\$R\$\d+\}/.test(v))[0];   // v1.1.114: the amounts in hidden Q:R
  assert.ok(bar && bar.c === 10, 'v1.1.113: the split bar in J');
  assert.match(String(dash.getRange(bar.r, 17).getValue()), /^=INDEX\(\$C\$\d+:\$N\$\d+,1,\$C\$3\)$/);
  assert.match(String(dash.getRange(bar.r + 1, 10).getValue()), /^="Fixed RD\$"&TEXT\(\$Q\$/);
  assert.match(String(dash.getRange(bar.r + 1, 13).getValue()), /^="Variable RD\$"&TEXT\(\$R\$/);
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

// v1.1.113 (reported: "the Dashboard doesn't look like the mock"): the mock's look — panels on a grey page, the controls
// inside the navy band, the cards in the mock's order, bars against the usual month, the chart first and its table folded.
test('the look: a grey page, white panels, the controls in the navy band', () => {
  const { dash } = book(CARDS);
  const bg = (r, c) => dash.styles.filter(s => s.m === 'setBackground' && s.rect.r1 <= r && s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c).map(s => s.v).pop();
  assert.equal(bg(4, 1), '#1F3864', 'row 4, the controls, inside the band');
  assert.equal(bg(5, 10), '#1F3864');
  assert.equal(bg(4, 3), '#FFF2CC', 'the inputs stay yellow');
  assert.equal(bg(10, 5), '#EEF2F7', 'the page between blocks');
  assert.equal(bg(8, 3), '#FFFFFF', 'a white KPI card');
  assert.equal(bg(11, 3), '#FFFFFF', 'a white section title');
});

test('KPIs in the mock\'s order: net income, spent, % spent against the month gone, remaining, to review with how many', () => {
  const { dash } = book(CARDS);
  assert.deepEqual([2, 6, 9, 12].map(c => String(dash.getRange(7, c).getValue()).slice(0, 20)),
    ['NET INCOME', '="% OF INCOME SPENT"', 'REMAINING', 'TO REVIEW']);
  assert.match(String(dash.getRange(7, 6).getValue()), /MONTH "&TEXT\(MAX\(0,MIN\(1,\(TODAY\(\)-\$D\$3\+1\)\/DAY\(EOMONTH\(\$D\$3,0\)\)\)\),"0%"\)&" GONE/);
  assert.match(String(dash.getRange(9, 6).getValue()), /^=SPARKLINE\(MIN\(MAX\(\$F\$8,0\),1\)/);
  assert.match(String(dash.getRange(9, 12).getValue()), /^=IFERROR\(COUNTIFS\(Transactions!\$L:\$L,"Transfer",Transactions!\$F:\$F,"",/);
  assert.ok(dash.cfRules.some(x => x.whenNumberLessThan === 0 && x.ranges[0].getColumn() === 9), 'REMAINING red below 0, in its new place');
});

test('a category\'s bar: this month up to its usual month, then grey to the usual month or red past it; Type unseen', () => {
  const { dash } = book(CARDS);
  const head = find(dash, v => v === 'vs. usual')[0], r = head.r + 2;
  const bar = String(dash.getRange(r, 5).getValue());
  assert.ok(bar.startsWith('=SPARKLINE({MIN(C' + r + ',G' + r + '),ABS(C' + r + '-G' + r + ')},'), bar);
  assert.ok(bar.includes('"color2",IF(C' + r + '>G' + r + ',"#E9A8A8","#DCE3EE")'), bar);
  assert.ok(['Fixed', 'Variable'].includes(dash.getRange(r, 8).getValue()), 'the type is still there (the fixed/variable sums read it)');
  assert.ok(dash.styles.some(s => s.m === 'setNumberFormat' && s.v === ';;;' && s.rect.c1 === 8 && s.rect.r1 === head.r + 1), '… unseen');
});

test('month by month: the chart first, across the page; the table folded under it; Not spending as bars', () => {
  const { dash } = book(CARDS);
  const chart = dash.charts.find(x => x.cfg.type === 'COLUMN');
  const tableHead = find(dash, v => v === 'Month')[0];
  assert.equal(chart.cfg.position.col, 2);
  assert.equal(tableHead.r - chart.cfg.position.row, 14, 'room for the chart before the table');
  assert.equal(dash.getRowGroupDepth(tableHead.r), 1);
  assert.ok(dash.collapsed.has(tableHead.r), 'the table folded');
  const moved = find(dash, v => v.indexOf('Credit card payments') !== -1)[0];
  assert.match(String(dash.getRange(moved.r, 13).getValue()), /^=SPARKLINE\(L\d+,\{"charttype","bar"/);
});

// v1.1.114 (reported: the month chart said "Add a series"): Sheets leaves hidden rows and columns out of a chart unless
// told — and its months are in the folded table, its series in the hidden Q:R. And the fixed/variable bar spans J:O.
test('the month chart draws hidden data; the fixed/variable bar spans the panel', () => {
  const { dash } = book(CARDS);
  const chart = dash.charts.find(x => x.cfg.type === 'COLUMN');
  assert.equal(chart.cfg.hidden, 'SHOW_BOTH');
  const bar = find(dash, v => v.indexOf('=SPARKLINE({$Q$') === 0)[0];
  assert.ok(dash.merges.some(m => m.r1 === bar.r && m.c1 === 10 && m.c2 === 15), 'J:O');
});
