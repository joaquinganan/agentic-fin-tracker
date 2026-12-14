'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.133 (reported, execution log): "❌ Error during investments: TypeError: all.clearNotes is not a function". v1.1.131
// called Range.clearNotes(), which Apps Script doesn't have (it is clearNote()), and the mock had been given the same
// wrong name, so every test passed. The investments step stopped with Holdings half reset (merges broken, not rebuilt),
// after 3 minutes in which the only new call was a setBorder over the whole sheet. Now: clearNote(), the rows a build
// uses only, and a failure there is logged without stopping the build.
const SRC = fs.readdirSync(path.join(__dirname, '..', 'src')).filter(f => f.endsWith('.gs'))
  .map(f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n');

test('no call to a method Apps Script does not have: clearNotes (it is clearNote)', () => {
  assert.ok(!/\.clearNotes\s*\(/.test(SRC));
  const mock = makeServices();
  const range = mock.ss.insertSheet('X').getRange(1, 1, 2, 2);
  assert.equal(typeof range.clearNote, 'function');
  assert.equal(range.clearNotes, undefined, 'the mock has only the real name');
});

function holdings() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, 2, 12).setValues([
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'GOOGL', 2, 300, 500, '', 'USD', 'manual', '', ''],
    [h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'CASH', '', '', 25, '', 'USD', 'manual', '', '']]);
  h.ctx.getConfig = () => ({ email: 'user@example.com' });
  return { h, mock };
}

test('the clean-up failing does not stop the build: Holdings is rebuilt, the failure is logged', () => {
  const { h, mock } = holdings();
  h.ctx.setDisplaySizeWide();
  const sheet = mock.ss.getSheetByName('Holdings');
  const getRange = sheet.getRange.bind(sheet);
  sheet.getRange = (...a) => { const r = getRange(...a); r.clearNote = () => { throw new TypeError('clearNote is not a function'); }; return r; };
  const logs = [];
  const log = h.ctx.Logger.log;
  h.ctx.Logger.log = m => { logs.push(String(m)); return log(m); };
  h.ctx.setDisplaySizeWide();
  assert.ok(logs.some(l => /Holdings: old borders and notes not cleared — TypeError/.test(l)), logs.join('\n'));
  assert.ok(sheet.merges.some(m => m.r1 === 4 && m.c1 === 12 && m.c2 === 14), 'the dividends card is built');
  assert.ok(logs.some(l => /^⏱ Holdings › old borders and notes: \d+ s$/.test(l)), 'its time is in the log');
});

test('the clean-up covers the rows a build uses, not the whole sheet', () => {
  const mock = makeServices();
  const { ctx } = load({ services: mock.services });
  const sheet = mock.ss.insertSheet('Y');
  sheet.maxRows = 5000;
  sheet.getRange(40, 1).setValue('x');
  sheet.getRange(1, 1, 5000, 26).setNote('');   // a no-op, to compare
  const before = sheet.styles.length;
  ctx.clearSheetLeftovers(sheet);
  const calls = sheet.styles.slice(before).filter(s => s.m === 'setBorder');
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].rect.r2, calls[0].rect.c2], [200, 26], 'at least 200 rows; the last build\'s if longer');
  sheet.getRange(350, 2).setValue('y');
  ctx.clearSheetLeftovers(sheet);
  assert.equal(sheet.styles.filter(s => s.m === 'setBorder').pop().rect.r2, 350);
});
