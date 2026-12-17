'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.132 (reported, screenshot of Holdings at 2K / 4K): grey vertical lines through the cards — "2026 · DIVIDENDS"
// (L|M), the one before it (H|I) and "Where it is" (AA|AB), in rows 5-6. The cards' left and right borders of the FHD
// layout (K:L and M:N) stayed under the wide layout's cards merged over L:N: borders, like number formats (v1.1.122) and
// notes (v1.1.131), outlived the rebuild. Every rebuilt sheet now removes all borders first (clearSheetLeftovers). The
// mock keeps formats through clear(), as the real sheet did, so a rebuild that forgets them leaves the border here.

// the line between (r,c) and (r,c+1) after every setBorder(top, left, bottom, right, vertical, horizontal) — null keeps
// what is there, false removes it, the later call wins → the edges inside a merged cell that still have a line
function innerBorders(sheet) {
  const found = [];
  const edgeV = (r, c) => {
    let on = false;
    sheet.styles.forEach(s => {
      if (s.m !== 'setBorder' || s.rect.r1 > r || s.rect.r2 < r) return;
      const a = s.args, x = s.rect;
      [x.c2 === c ? a[3] : null, x.c1 === c + 1 ? a[1] : null, x.c1 <= c && x.c2 >= c + 1 ? a[4] : null]
        .forEach(v => { if (v === true) on = true; else if (v === false) on = false; });
    });
    return on;
  };
  sheet.merges.forEach(m => { for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c < m.c2; c++) if (edgeV(r, c)) found.push('R' + r + 'C' + c + '|C' + (c + 1)); });
  return found;
}

function holdings() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 3, 12).setValues([
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 25, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 8), 'Pension fund', 'Valuation', '', '', '', 800000, '', 'DOP', 'manual', '', '']]);
  h.ctx.getConfig = () => ({ email: 'user@example.com' });
  return { h, mock, sheet: () => mock.ss.getSheetByName('Holdings') };
}

test('Holdings, FHD then 2K / 4K: no line left inside a card (the screenshot: H|I and L|M in rows 4-6)', () => {
  const { h, sheet } = holdings();
  h.ctx.setDisplaySizeFHD();
  h.ctx.setDisplaySizeWide();
  assert.deepEqual(innerBorders(sheet()), []);
  // the return card (v1.1.154; the dividends one before) is L:N in every row of the card
  [4, 5, 6].forEach(r => assert.ok(sheet().merges.some(m => m.r1 === r && m.c1 === 12 && m.c2 === 14), 'row ' + r));
});

test('Holdings, 2K / 4K then FHD: none either', () => {
  const { h, sheet } = holdings();
  h.ctx.setDisplaySizeWide();
  h.ctx.setDisplaySizeFHD();
  assert.deepEqual(innerBorders(sheet()), []);
});

test('a border an older build left inside "Where it is" (AB|AC since v1.1.154, rows 5-6) is gone after the rebuild', () => {
  const { h, sheet } = holdings();
  h.ctx.setDisplaySizeWide();
  sheet().getRange(5, 28, 2, 1).setBorder(null, null, null, true, null, null, '#EEF2F7', 'SOLID_THICK');
  assert.deepEqual(innerBorders(sheet()), ['R5C28|C29', 'R6C28|C29'], 'fixture: the line is there');
  h.ctx.setDisplaySizeWide();
  assert.deepEqual(innerBorders(sheet()), []);
});

test('the Dashboard, FHD then 2K / 4K: FHD\'s month box (D2|E2) leaves no line inside the subtitle', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', '[]']].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.buildOrRefreshDashboard();
  h.ctx.setDisplaySizeWide();
  ['Dashboard', 'Year', 'Cards'].forEach(n => assert.deepEqual(innerBorders(mock.ss.getSheetByName(n)), [], n));
  h.ctx.setDisplaySizeFHD();
  ['Dashboard', 'Year', 'Cards'].forEach(n => assert.deepEqual(innerBorders(mock.ss.getSheetByName(n)), [], n));
});

test('every rebuild clears the leftovers: Dashboard and Cards, Year, Holdings (source check)', () => {
  const fs = require('fs'), path = require('path');
  const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  assert.match(src('04_sheetsWriter.gs').match(/function resetDashboardSheet[\s\S]*?\n}/)[0], /clearSheetLeftovers\(sheet\)/);
  assert.match(src('04_sheetsWriter.gs'), /sheet\.clear\(\); sheet\.clearFormats\(\); clearSheetLeftovers\(sheet\);/, 'Year');
  assert.match(src('07_investments.gs'), /clearSheetLeftovers\(sheet\);[^\n]*\n\s*sheet\.clear\(\);\n\s*sheet\.clearFormats\(\);/, 'Holdings');
});
