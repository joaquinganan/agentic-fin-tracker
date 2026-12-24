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


// v1.1.116 (deliberate): these tests follow the Dashboard of the approved mock — left B:F, right H:K, the helpers in
// hidden M:R, the year grid on the Year tab. What each protected since v1.1.111 is still checked.
const bg = (sheet, r, c) => sheet.styles.filter(s => (s.m === 'setBackground' || s.m === 'setBackgrounds') && s.rect.r1 <= r &&
  s.rect.r2 >= r && s.rect.c1 <= c && s.rect.c2 >= c).map(s => s.m === 'setBackground' ? s.v : s.v[r - s.rect.r1][c - s.rect.c1]).pop();

test('"Your cards": clipped, never wrapped (the category rows share these rows); a long text whole in its note', () => {
  const { mock, dash } = book(CARDS);
  const range = mock.ss.getRangeByName('DASH_CARDSUM'), r = range.getRow(), c = range.getColumn();
  for (let i = 0; i < 4; i++) assert.ok(!/\n/.test(String(dash.getRange(r + i, c).getValue())) && !/\n/.test(String(dash.getRange(r + i, c + 2).getValue())));
  assert.ok(dash.styles.some(s => s.m === 'setWrapStrategy' && s.v === 'CLIP' && s.rect.r1 === r && s.rect.c1 === c && s.rect.c2 === c + 3));
  assert.ok(!dash.styles.some(s => s.m === 'setWrap' && s.v === true && s.rect.r1 <= r + 11 && s.rect.r2 >= r && s.rect.c1 >= c), 'no wrap on the cards');
});

test('categories: the amount in D from the Year tab, the share in E, "vs. usual" in F (▲ red, ▼ green); empty ones grey', () => {
  const { dash, mock } = book(CARDS);
  const head = find(dash, v => v === 'vs. usual')[0], r = head.r + 2;
  assert.equal(head.c, 6);
  assert.match(String(dash.getRange(r, 4).getValue()), /^=INDEX\(Year!\$C\$\d+:\$N\$\d+,1,\$C\$3\)$/);
  // v1.1.169 (on purpose): in the month running, only what is past the whole usual month (tests/v269)
  assert.equal(dash.getRange(r, 6).getValue(), '=IF(OR(D' + r + '=0,M' + r + '=0),"",IF(AND(TEXT($D$3,"yyyymm")=TEXT(TODAY(),"yyyymm"),ROUND(D' + r + '/M' + r + '-1,2)<=0),"",ROUND(D' + r + '/M' + r + '-1,2)))');
  // v1.1.147 (on purpose): the average of the OTHER months with spending (the month on show left out; tests/v247)
  // v1.1.176 (on purpose): computed once, in the Year tab's "Usual month"; M reads it
  const g = String(dash.getRange(r, 4).getValue()).match(/Year!\$C\$(\d+)/)[1];
  assert.equal(dash.getRange(r, 13).getValue(), '=MAX(0,Year!$P$' + g + ')', 'the usual month, hidden in M');
  // v1.1.177 (on purpose): refunds subtracted. v1.1.181 (on purpose): this row is a fixed category, whose average is what is
  // left when its last three months were not about the same (tests/v281)
  const usual = String(mock.ss.getSheetByName('Year').getRange(Number(g), 16).getValue());
  assert.ok(usual.startsWith('=IF(AND(MIN('), usual);
  assert.ok(usual.endsWith(`,IFERROR((SUMIF($C$4:$N$4,"<"&$J$3,$C$${g}:$N$${g})-$K$3*INDEX($C$${g}:$N$${g},1,$C$3)+$U$${g})/$F$3,0))`), usual);
  assert.ok(dash.hidden.includes(13));
  assert.ok(dash.cfRules.some(x => x.whenNumberGreaterThan === 0.1 && x.setFontColor === '#C00000'));
  assert.ok(dash.cfRules.some(x => x.whenNumberLessThan === -0.1 && x.setFontColor === '#548235'));
  assert.ok(dash.cfRules.some(x => x.whenFormulaSatisfied === '=$D' + (head.r + 1) + '=0'));
});

test('a category\'s bar comes first: this month up to its usual month, then grey to it or red past it', () => {
  const { dash } = book(CARDS);
  const head = find(dash, v => v === 'vs. usual')[0], r = head.r + 2;
  const bar = String(dash.getRange(r, 3).getValue());
  assert.ok(bar.startsWith('=SPARKLINE({MIN(D' + r + ',M' + r + '),ABS(D' + r + '-M' + r + ')},'), bar);
  assert.ok(bar.includes('"color2",IF(D' + r + '>M' + r + ',IF(Year!$F$3=0,"#4472C4","#E9A8A8"),"#DCE3EE")'), bar);   // v1.1.174 (on purpose)
});

test('the look: a grey page, white panels; the month, year and rates inside the navy band', () => {
  const { mock, dash } = book(CARDS);
  assert.equal(bg(dash, 2, 5), '#FFF2CC', 'the month, yellow, in the band');   // v1.1.130: month and year in the middle (FHD)
  assert.equal(bg(dash, 4, 3), '#1F3864');
  assert.equal(bg(dash, 2, 9), '#FFF2CC', 'USD');   // v1.1.130, on purpose: the rates at the far right (I:K, row 2)
  assert.equal(bg(dash, 11, 5), '#EEF2F7', 'the page between blocks');
  assert.equal(bg(dash, 8, 3), '#FFFFFF', 'a white card');
  const named = n => { const x = mock.ss.getRangeByName(n); return [x.getRow(), x.getColumn()]; };
  assert.deepEqual([named('DASH_MONTH'), named('DASH_YEAR'), named('RATE_USD'), named('RATE_EUR'), named('RATE_COP')],
    [[2, 5], [4, 5], [2, 9], [2, 10], [2, 11]]);
});

test('KPIs in the mock\'s order; SPENT against the same days of the month before, with its pace; to review with emails', () => {
  const { dash } = book(CARDS);
  assert.deepEqual([2, 3, 4, 8, 9].map(c => String(dash.getRange(7, c).getValue()).slice(0, 18)),
    ['NET INCOME', '="SPENT  ·  " & UP', '% OF INCOME SPENT', 'REMAINING', 'TO REVIEW']);
  const spent = String(dash.getRange(9, 3).getValue());
  assert.ok(spent.includes('"vs. "&TEXT(EDATE($D$3,-1),"mmm")&" at day "&DAY(TODAY())&": "&IFERROR(TEXT($F$3/$G$3-1,'), spent);
  assert.ok(spent.includes('"  ·  pace RD$"&TEXT('), spent);
  assert.match(String(dash.getRange(3, 6).getValue()), /Transactions!\$A:\$A,">="&\$D\$3,Transactions!\$A:\$A,"<"&\(\$D\$3\+DAY\(TODAY\(\)\)\)/);
  assert.match(String(dash.getRange(3, 7).getValue()), /">="&EDATE\(\$D\$3,-1\)/);
  assert.match(String(dash.getRange(9, 4).getValue()), /^=SPARKLINE\(\{MIN\(MAX\(\$D\$8,0\),1\),.*\$H\$3\+0\.05/, 'the % of the whole income, its color against the month gone (since v1.1.161)');
  assert.match(String(dash.getRange(10, 4).getValue()), /"month "&TEXT\(\$H\$3,"0%"\)&" gone/);
  assert.match(String(dash.getRange(9, 9).getValue()), /COUNTIF\(Unrecognized!\$G:\$G,"New"\)&" emails not read"/);
  assert.ok(dash.cfRules.some(x => x.whenNumberLessThan === 0 && x.ranges[0].getColumn() === 8), 'REMAINING red below 0');
});

// v1.1.112 (reported with a screenshot): "#VALUE!" — TEXT() reads the D of "RD$#,##0" as the day of a date; and the right
// column's titles made a category row tall.
test('no TEXT() with a currency inside its format; the right column\'s titles keep the row\'s height', () => {
  const { mock, dash } = book(CARDS);
  for (const sheet of mock.ss.getSheets()) {
    const bad = [...sheet.cells.values()].map(String).filter(v => /^=/.test(v) && /TEXT\([^"]*"[^"]*RD\$[^"]*"\)/.test(v));
    assert.deepEqual(bad, [], sheet.getName());
  }
  const titles = ['By bank', 'Not spending'].map(t => find(dash, v => v.indexOf('="' + t) === 0)[0]);
  titles.forEach(t => { assert.ok(t && t.c === 8, JSON.stringify(t)); assert.equal(dash.rowHeights[t.r], undefined, 'row ' + t.r); });
  const left = find(dash, v => v.indexOf('="Where the money went') === 0)[0];
  assert.equal(dash.rowHeights[left.r], 28, 'the left column\'s titles keep theirs');
});

test('by bank, largest first (sorted from hidden Q:R); Not spending and fixed vs. variable as bars', () => {
  const { dash } = book(CARDS);
  const lafise = find(dash, v => v === 'LAFISE' )[0];
  assert.equal(lafise.c, 17, 'the bank\'s name in hidden Q');
  assert.match(String(dash.getRange(lafise.r, 18).getValue()), /Transactions!\$B:\$B,"LAFISE"/);
  assert.match(String(dash.getRange(lafise.r, 8).getValue()), /^=INDEX\(SORT\(\$Q\$\d+:\$R\$\d+,2,FALSE\),1,1\)$/);
  assert.match(String(dash.getRange(lafise.r, 9).getValue()), /^=SPARKLINE\(K\d+,/);
  const moved = find(dash, v => v.indexOf('Credit card payments') !== -1)[0];
  assert.match(String(dash.getRange(moved.r, 9).getValue()), /^=SPARKLINE\(K\d+,\{"charttype","bar"/);
  const fv = find(dash, v => v.indexOf('=SPARKLINE({$Q$') === 0)[0];
  assert.equal(fv.c, 8);
  assert.ok(dash.merges.some(m => m.r1 === fv.r && m.c1 === 8 && m.c2 === 11), 'H:K');
  assert.match(String(dash.getRange(fv.r, 17).getValue()), /^=INDEX\(Year!\$C\$\d+:\$N\$\d+,1,\$C\$3\)$/);
});

// v1.1.114 (reported: "Add a series"): a chart skips hidden rows and columns unless told
test('month by month: the chart across the page, drawing hidden data; the table folded under it; the Year tab linked', () => {
  const { mock, dash } = book(CARDS);
  const chart = dash.charts.find(x => x.cfg.type === 'COLUMN');
  assert.equal(chart.cfg.hidden, 'SHOW_BOTH');
  assert.equal(chart.cfg.options.isStacked, true);
  assert.equal(chart.cfg.position.col, 2);
  const table = find(dash, v => v === 'Month')[0];
  assert.equal(table.r - chart.cfg.position.row, 15, 'the chart\'s rows and the table\'s title before it');
  assert.ok(dash.collapsed.has(table.r));
  const show = find(dash, v => v === 'Month on show')[0];
  assert.equal(dash.getRange(show.r + 1, show.c).getValue(), '=IF(1=$C$3,D' + (show.r + 1) + ',NA())');
  assert.ok(dash.hidden.includes(show.c));
  const link = find(dash, v => v.indexOf('=HYPERLINK("#gid=') === 0)[0];
  assert.ok(link.v.includes('#gid=' + mock.ss.getSheetByName('Year').getSheetId()));
});
