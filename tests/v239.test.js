'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.139 (requested, screenshot of the Cards tab): the programs' terms (the notes under "Which card for what") go
// beside "Credit cards" at 2K / 4K — each program's on its card's row, the general notes under them; whatever can't be
// matched to a card stays under the matrix, as before. FHD unchanged.
const CARDS = [{ bank: 'LAFISE', product: 'LAFISE_CLASICA' }, { bank: 'BANESCO', product: 'BANESCO_SUPERCASHBACK' },
  { bank: 'POPULAR', product: 'POPULAR_MILEAGEPLUS' }, { bank: 'BDI', product: 'BDI_VISA_CLASICA' }];
function book(size, cards) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (size) h.ctx.PropertiesService.getScriptProperties().setProperty('DISPLAY_SIZE', size);
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 80000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true })], ['cards', JSON.stringify(cards || CARDS)]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  h.ctx.fetchSharedList = () => ({ promotions: [], banks: {} });
  h.ctx.buildOrRefreshDashboard();
  const sheet = mock.ss.getSheetByName('Cards');
  const find = re => [...sheet.cells.entries()].filter(([, v]) => re.test(String(v))).map(([k]) => k.split(',').map(Number));
  return { h, mock, sheet, find };
}

test('the layout: each program\'s terms on its card\'s row; the general note under them; nothing left below', () => {
  const { ctx, plain, get } = load();
  const P = get('CARD_PROGRAMS');
  const notes = [P.LAFISE_CLASICA.notes[0], P.BANESCO_SUPERCASHBACK.notes[0], P.POPULAR_MILEAGEPLUS.notes[0], P.BDI_VISA_CLASICA.notes[0], 'MCC note'];
  const rows = [['a'], ['b'], ['c'], ['d']];
  const t = plain(ctx.cardTermsLayout({ cards: CARDS }, rows, notes));
  assert.deepEqual(t.beside, notes.slice(0, 4), 'in the cards\' order, not the notes\'');
  assert.deepEqual([t.under, t.below], [['MCC note'], []]);
  // the same program twice: once
  const twice = plain(ctx.cardTermsLayout({ cards: [CARDS[0], CARDS[0]] }, [['a'], ['b']], [notes[0], 'MCC note']));
  assert.deepEqual(twice.beside, [notes[0], '']);
  // rows that aren't the configured cards (an older Dashboard's table): everything stays below
  assert.deepEqual(plain(ctx.cardTermsLayout({ cards: CARDS }, [['x']], notes)).below, notes);
  // no card with a program note: below, as before (the general notes aren't lost)
  assert.deepEqual(plain(ctx.cardTermsLayout({ cards: [{ bank: 'X', product: 'other', cashback: 2 }] }, [['x']], ['MCC note'])).below, ['MCC note']);
  // more general notes than fit under the cards: below
  const many = plain(ctx.cardTermsLayout({ cards: CARDS.slice(0, 1) }, [['a']], [notes[0], 'n1', 'n2', 'n3']));
  assert.deepEqual([many.under, many.below], [[], ['n1', 'n2', 'n3']]);
});

test('2K / 4K: the terms in Q:U on the cards\' rows, the general note under them, none under the matrix', () => {
  const { h, sheet, find } = book('WIDE');
  const P = h.get('CARD_PROGRAMS');
  const [lafiseRow] = find(/^LAFISE · Clásica Mastercard$/)[0];
  const [bdiRow] = find(/^BDI · Visa Clásica$/)[0];
  assert.equal(sheet.getRange(lafiseRow, 17).getValue(), P.LAFISE_CLASICA.notes[0]);
  assert.equal(sheet.getRange(bdiRow, 17).getValue(), P.BDI_VISA_CLASICA.notes[0]);
  assert.ok(sheet.merges.some(m => m.r1 === lafiseRow && m.c1 === 17 && m.c2 === 21));
  const [mccRow, mccCol] = find(/^•  All programs pay by the merchant's MCC/)[0];
  assert.equal(mccCol, 17);
  assert.ok(mccRow < find(/^🧭 {2}Which card for what/)[0][0], 'above the matrix');
  assert.equal(find(/^•  LAFISE 10\/10/).length, 0, 'not repeated under the matrix');
  assert.ok(find(/^📜 {2}Terms of each program$/).length === 1);
});

test('FHD: the notes under the matrix, as before', () => {
  const { h, sheet, find } = book();
  const [mxHead] = find(/^🧭 {2}Which card for what/)[0];
  const notes = find(/^•  /);
  assert.ok(notes.length >= 5 && notes.every(([r, c]) => r > mxHead && c === 2));
  assert.equal(find(/^📜/).length, 0);
});

test('switching to 2K / 4K and back keeps each layout\'s notes in one place', () => {
  const { h, mock } = book();
  h.ctx.setDisplaySizeWide();
  const count = re => [...mock.ss.getSheetByName('Cards').cells.values()].filter(v => re.test(String(v))).length;
  assert.equal(count(/^(•  )?LAFISE 10\/10 —/), 1);
  h.ctx.setDisplaySizeFHD();
  assert.equal(count(/^(•  )?LAFISE 10\/10 —/), 1);
});
