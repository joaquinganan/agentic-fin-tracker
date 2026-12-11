'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');

// v1.1.81: stock splits. Reported: after a 3-for-1 split of SOXX the daily email listed it at −67.71% (GOOGLEFINANCE's
// "changepct" against the close before the split) while the position stayed at its last known price (the live price
// failed the 50% sanity check). The broker had not updated the shares yet, and the ledger had no way to say "split".
// Numbers below are invented; the shape is the real one (a snapshot holds the close of the day before).

const ledger = (h, rows) => [['Date', 'Account', 'Type', 'Ticker', 'Quantity', 'Price', 'Amount', 'Fee', 'Currency', 'Source', 'Notes', 'Id']]
  .concat(rows.map(r => { const x = r.slice(); x[0] = h.date(...x[0]); while (x.length < 12) x.push(''); return x; }));
const hist = (h, rows) => [['Date', 'Account', 'Ticker', 'Quantity', 'Price (US$)', 'Value (US$)', 'Day change']]
  .concat(rows.map(r => { const x = r.slice(); x[0] = h.date(...x[0]); while (x.length < 7) x.push(''); return x; }));
const row = (d, ticker, qty, price, value, dc) => [[2026, 11, d], 'HAPI', ticker, qty, price, value, dc === undefined ? '' : dc];
const total = (d, v) => [[2026, 11, d], 'TOTAL', '', '', '', v];
const SPLIT_DC = +(98 / 300 - 1).toFixed(6);   // the first split session: 98 against the 300 close before (a −2% day)

test('a change like 1/n reads as a split; ordinary moves do not', () => {
  const h = load();
  const f = h.ctx.splitRatioFromChange;
  assert.equal(f(-0.6771), 3, 'the reported −67.71% is a 3-for-1 split with a −3.1% day');
  assert.equal(f(-0.5), 2);
  assert.equal(f(SPLIT_DC), 3);
  assert.equal(f(9), 0.1, 'a 1-for-10 reverse split');
  assert.equal(f(-0.3), null);
  assert.equal(f(-0.4), null, 'a 40% fall is not a 2-for-1 split');
  assert.equal(f(0.05), null);
  assert.equal(f(''), null);
  assert.equal(h.ctx.splitRatioLabel(3), '3-for-1');
  assert.equal(h.ctx.splitRatioLabel(0.1), '1-for-10 reverse');
  assert.ok(h.get('LEDGER_TYPES').includes('Split'), 'Split is a ledger type (the Type column\'s list comes from it)');
});

test('a Split row multiplies the shares, keeps the cost and puts the last known price in the new shares', () => {
  const h = load();
  const r = h.plain(h.ctx.computeHoldings(ledger(h, [
    [[2026, 10, 1], 'HAPI', 'Snapshot', 'SOXX', 2, 300, 500],
    [[2026, 11, 4], 'HAPI', 'Buy', 'SOXX', 1, 98, 98, 0, 'USD'],        // bought on the ex-date: already in split shares
    [[2026, 11, 4], 'HAPI', 'Split', 'SOXX', 3],
  ]), { year: 2026 }));
  const p = r.positions.find(x => x.ticker === 'SOXX');
  assert.deepEqual([p.qty, p.cost], [7, 598], 'the split applies first on its day: 2 × 3 + 1');
  assert.equal(p.lastPrice, 98, 'the ex-date buy is the last price');
  const noBuy = h.plain(h.ctx.computeHoldings(ledger(h, [
    [[2026, 10, 1], 'HAPI', 'Snapshot', 'SOXX', 2, 300, 500],
    [[2026, 11, 4], 'HAPI', 'Split', 'SOXX', 3],
  ]), { year: 2026 })).positions[0];
  assert.deepEqual([noBuy.qty, noBuy.cost, noBuy.lastPrice, noBuy.lastPriceDay], [6, 500, 100, '2026-10-01'],
    'the last known price is divided (or the live price fails the sanity check); its day stays the trade\'s');
  assert.deepEqual(noBuy.splits, [{ day: '2026-11-04', ratio: 3 }]);
  assert.deepEqual(r.warnings, []);
});

test('a snapshot after the split already has the new shares; a split without ratio or position is said', () => {
  const h = load();
  const r = h.plain(h.ctx.computeHoldings(ledger(h, [
    [[2026, 11, 4], 'HAPI', 'Split', 'SOXX', 3],
    [[2026, 11, 6], 'HAPI', 'Snapshot', 'SOXX', 6, 99, 500],
    [[2026, 11, 5], 'HAPI', 'Split', 'NVDA', ''],
    [[2026, 11, 7], 'HAPI', 'Split', 'AAPL', 4],                        // after the snapshot, which has no AAPL
  ]), { year: 2026 }));
  assert.equal(r.positions.find(x => x.ticker === 'SOXX').qty, 6, 'not split twice');
  assert.equal(r.warnings.length, 2);
  assert.match(r.warnings[0], /HAPI NVDA: split on 2026-11-05 without a ratio/);
  assert.match(r.warnings[1], /HAPI AAPL: split on 2026-11-07 with no position/);
});

test('Holdings: a live price near 1/n of the last known one says "possible split" and the run asks for the Split row', () => {
  const h = load();
  const f = h.plain(h.ctx.holdingPriceFormulas('SOXX', 300, { lastPriceDay: '2026-10-01', today: '2026-11-05' }));
  assert.equal(f.price, '=IFERROR(IF(ABS(GOOGLEFINANCE("SOXX","price")/300-1)>0.5,300,GOOGLEFINANCE("SOXX","price")),300)', 'price unchanged');
  assert.ok(f.source.includes('IF(ABS(300/GOOGLEFINANCE("SOXX","price")/ROUND(300/GOOGLEFINANCE("SOXX","price"))-1)<=0.1,' +
    '"last known — possible "&ROUND(300/GOOGLEFINANCE("SOXX","price"))&"-for-1 split"'), f.source);
  assert.ok(f.source.includes('"last known — possible 1-for-"&ROUND(GOOGLEFINANCE("SOXX","price")/300)&" reverse split"'));
  assert.ok(f.source.includes('"last known — check symbol"'), 'anything else is still a symbol to check');
  const positions = ['A', 'SOXX', 'B', 'C'].map(t => ({ account: 'HAPI', ticker: t }));
  const w = h.plain(h.ctx.splitHintWarnings(positions, ['live', 'last known — possible 3-for-1 split',
    'last known — possible 1-for-10 reverse split', '="last known — possible "&ROUND(1)&"-for-1 split"']));
  assert.equal(w.length, 2, 'only the texts Sheets computed, not a formula');
  assert.match(w[0], /^HAPI SOXX: its price looks like a 3-for-1 split — add a Split row to the Investment Ledger \(Quantity 3,/);
  assert.match(w[1], /^HAPI B: its price looks like a 1-for-10 reverse split — .*\(Quantity 0\.1,/);
});

test('a position with no live price is valued at the history\'s price in today\'s shares (not the old price × new shares)', () => {
  const h = load();
  const positions = [{ account: 'HAPI', ticker: 'SOXX', qty: 6, lastPrice: 100, splits: [{ day: '2026-11-04', ratio: 3 }] },
    { account: 'HAPI', ticker: 'GOOGL', qty: 2, lastPrice: 280 }];
  const latest = h.ctx.latestHistoryPrices(hist(h, [row(4, 'SOXX', 2, 300, 600), row(4, 'GOOGL', 2, 280, 560)]), '2026-11-05', true);
  const prices = h.plain(h.ctx.splitAdjustedPrices(latest, positions));
  assert.deepEqual(prices, { 'HAPI|SOXX': 100, 'HAPI|GOOGL': 280 }, 'the ex-date\'s snapshot is still the close before the split');
  const later = h.plain(h.ctx.splitAdjustedPrices({ 'HAPI|SOXX': { day: '2026-11-05', price: 98 } }, positions));
  assert.deepEqual(later, { 'HAPI|SOXX': 98 }, 'a price recorded after the split is already in new shares');
  const v = h.plain(h.ctx.holdingsValueRows({ positions: positions, cash: [], valuations: [] }, [NaN, 560],
    { live: [false, true], prevPrices: prices }));
  assert.equal(v[0].value, 600, '6 × 100, not 6 × 300');
  assert.deepEqual(h.plain(h.ctx.latestHistoryPrices(hist(h, [row(4, 'SOXX', 2, 300, 600)]), '2026-11-05')), { 'HAPI|SOXX': 300 },
    'without withDay, the old shape (prices only)');
});

// the reported day: no Split row yet, SOXX held at its last known price, GOOGLEFINANCE's change at −67%
const reportedDay = h => hist(h, [
  row(5, 'SOXX', 2, '', 600, SPLIT_DC), row(5, 'GOOGL', 2, 290, 580, 0.0357), row(5, 'NVDA', 1, '', 200, -0.05), total(5, 1380),
  row(4, 'SOXX', 2, 300, 600, 0), row(4, 'GOOGL', 2, 280, 560, 0), row(4, 'NVDA', 1, 200, 200, 0), total(4, 1360)]);

test('the reported day: a possible split counts nowhere and is named; a position without a price is not a move', () => {
  const h = load();
  const b = h.plain(h.ctx.investmentsDailyBrief(reportedDay(h), ledger(h, []), { usdRate: 60 }));
  assert.deepEqual(b.possibleSplits, [{ account: 'HAPI', ticker: 'SOXX', ratio: 3, change: SPLIT_DC }]);
  assert.ok(!b.movers.some(m => m.ticker === 'SOXX'), 'not listed at −67%');
  assert.ok(!b.movers.some(m => m.ticker === 'NVDA'), 'no price this time: not a move (as in the change)');
  assert.deepEqual(b.movers.map(m => m.ticker), ['GOOGL']);
  assert.equal(+b.change.toFixed(2), +(2 * (290 - 290 / 1.0357)).toFixed(2), 'only GOOGL moved');
  const s = h.ctx.computeDailySummary([new Array(15).fill('h')], { today: h.date(2026, 11, 5, 8), rates: { USD: 60, EUR: 64, COP: 0.015 },
    netIncomeDop: 80000, cards: [], investments: h.ctx.investmentsDailyBrief(reportedDay(h), ledger(h, []), { usdRate: 60 }) });
  const mail = h.ctx.buildDailySummaryEmail(s, { sheetName: 'T' });
  const html = mail.html.replace(/&#(\d+);/g, (a, n) => String.fromCodePoint(Number(n)));
  assert.ok(html.includes('SOXX (HAPI): −67.33% looks like a 3-for-1 split, not a market move — left out of the change. ' +
    'Add a Split row to the Investment Ledger (Quantity 3, dated the split day).'), 'said in the email');
  assert.ok(mail.text.includes('⚠️ SOXX (HAPI): −67.33% looks like a 3-for-1 split'), 'and in the text part');
});

test('a possible split priced live (its last known price too old for the sanity check) is not a move either', () => {
  const h = load();
  const b = h.plain(h.ctx.investmentsDailyBrief(hist(h, [row(5, 'SOXX', 2, 98, 196, SPLIT_DC), row(5, 'GOOGL', 2, 290, 580, 0.0357), total(5, 776),
    row(4, 'SOXX', 2, 300, 600, 0), row(4, 'GOOGL', 2, 280, 560, 0), total(4, 1160)]), ledger(h, []), { usdRate: 60 }));
  assert.equal(b.possibleSplits.length, 1);
  assert.deepEqual(b.movers.map(m => m.ticker), ['GOOGL'], 'not listed from its price either (98 against 300)');
  assert.equal(+b.change.toFixed(2), +(2 * (290 - 290 / 1.0357)).toFixed(2), 'no −US$404 loss');
});

test('with the Split row: the split day counts the real move in the new shares, and the next day is a normal day', () => {
  const h = load();
  const L = ledger(h, [[[2026, 11, 4], 'HAPI', 'Split', 'SOXX', 3]]);
  // the row was in the ledger before the run: Holdings has 6 shares, priced live
  const splitDay = h.plain(h.ctx.investmentsDailyBrief(hist(h, [row(5, 'SOXX', 6, 98, 588, SPLIT_DC), total(5, 588),
    row(4, 'SOXX', 2, 300, 600, 0), total(4, 600)]), L, { usdRate: 60 }));
  assert.deepEqual(splitDay.possibleSplits, []);
  assert.equal(+splitDay.change.toFixed(2), -12, '6 shares from 100 (300 ÷ 3) to 98');
  assert.deepEqual(splitDay.movers.map(m => [m.ticker, +m.change.toFixed(4)]), [['SOXX', -0.02]]);
  // the row was added after the reported day: the day before has the old shares and no price
  const next = h.plain(h.ctx.investmentsDailyBrief(hist(h, [row(6, 'SOXX', 6, 99, 594, 0.0102), total(6, 594),
    row(5, 'SOXX', 2, '', 600, SPLIT_DC), total(5, 600)]), L, { usdRate: 60 }));
  assert.equal(+next.change.toFixed(4), +(6 * (99 - 99 / 1.0102)).toFixed(4), 'the day\'s move on 6 shares, not 2');
  // a later day: the Split row is out of its window and nothing is adjusted
  const later = h.plain(h.ctx.investmentsDailyBrief(hist(h, [row(20, 'SOXX', 6, 101, 606, 0.0101), total(20, 606),
    row(19, 'SOXX', 6, 100, 600, 0.01), total(19, 600)]), L, { usdRate: 60 }));
  assert.equal(+later.change.toFixed(4), +(6 * (101 - 101 / 1.0101)).toFixed(4));
  // a new split three weeks later: the old Split row is out of its window and does not hide it
  const again = h.plain(h.ctx.investmentsDailyBrief(hist(h, [row(25, 'SOXX', 6, '', 600, -0.5), total(25, 600),
    row(24, 'SOXX', 6, 100, 600, 0), total(24, 600)]), L, { usdRate: 60 }));
  assert.deepEqual(again.possibleSplits.map(p => p.ratio), [2]);
});

// the wiring in a refresh (Holdings mock: GOOGLEFINANCE never evaluates, so its texts are set by hand)
const { makeServices } = require('./sheets_mock');
function refreshWith(withSplit, source) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  const today = h.ctx.normalizeDateForCompare(new Date()), yesterday = h.ctx.addDaysKey(today, -1);
  const at = k => { const p = k.split('-').map(Number); return h.date(p[0], p[1], p[2]); };
  const rows = [[h.date(2026, 9, 1), 'HAPI', 'Snapshot', 'SOXX', 2, 300, 500, '', 'USD', 'manual', '', '']];
  if (withSplit) rows.push([at(yesterday), 'HAPI', 'Split', 'SOXX', 3, '', '', '', '', 'manual', '', '']);
  h.ctx.getOrCreateLedgerSheet().getRange(2, 1, rows.length, 12).setValues(rows);
  const history = mock.ss.insertSheet('Portfolio History');
  [['Date', 'Account', 'Ticker', 'Quantity', 'Price (US$)', 'Value (US$)', 'Day change'],
    [at(yesterday), 'HAPI', 'SOXX', 2, 300, 600, ''], [at(yesterday), 'TOTAL', '', '', '', 600, '']].forEach(r => history.appendRow(r));
  h.get('Utilities').sleep = () => {
    const s = mock.ss.getSheetByName('Holdings');
    const HC = h.get('HC'), row = s.getDataRange().getValues().findIndex(r => r[HC.ticker - 1] === 'SOXX') + 1;   // v1.1.117
    s.getRange(row, HC.sourceRaw).setValue(source);
  };
  const res = h.plain(h.ctx.refreshHoldings());
  const soxx = h.plain(mock.ss.getSheetByName('Portfolio History').getDataRange().getValues())
    .find(r => r[2] === 'SOXX' && h.ctx.normalizeDateForCompare(r[0]) === today);
  return { res, soxx };
}

test('a refresh: a "possible split" price source becomes a Holdings warning (the run summary shows it)', () => {
  const { res } = refreshWith(false, 'last known — possible 3-for-1 split');
  assert.ok(res.warnings.some(w => /^HAPI SOXX: its price looks like a 3-for-1 split/.test(w)), JSON.stringify(res.warnings));
});

test('a refresh: with the Split row and no live price, the position is 6 × (300 ÷ 3), not 6 × 300', () => {
  const { soxx } = refreshWith(true, 'last known');
  assert.deepEqual([soxx[3], soxx[4], soxx[5]], [6, '', 600]);
});

// v1.1.81: reported Nov 5 — "⚠️ Could not reach IBKR: DNS error: https://gdcdyn.interactivebrokers.com/…GetStatement?t=…&q=…&v=3".
// IBKR named gdcdyn as the server to collect from and Google could not resolve it; the whole URL (token masked) reached the log.
const IB_BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';
const IB_OTHER = 'https://gdcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement';
const IB_TOKEN = 'abc123TOKEN456def789ghi012';
const IB_SEND = IB_BASE + 'SendRequest?t=' + IB_TOKEN + '&q=1234567&v=3';
const IB_GET = IB_BASE + 'GetStatement?t=' + IB_TOKEN + '&q=REF42&v=3';
const IB_OTHER_GET = IB_OTHER + '?t=' + IB_TOKEN + '&q=REF42&v=3';
const ibReference = url => '<FlexStatementResponse timestamp="05 November, 2026 11:23 AM EST">\n<Status>Success</Status>\n' +
  '<ReferenceCode>REF42</ReferenceCode>\n<Url>' + url + '</Url>\n</FlexStatementResponse>';
const IB_XML = '<FlexQueryResponse queryName="T" type="AF"><FlexStatements count="1"><FlexStatement accountId="U0000001" ' +
  'fromDate="20261006" toDate="20261104" period="Last30CalendarDays" whenGenerated="20261105;112300"></FlexStatement></FlexStatements></FlexQueryResponse>';

test('IBKR: a collection server Google cannot reach falls back to the main address; the log never has a URL', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  mock.http.responses[IB_SEND] = { code: 200, body: ibReference(IB_OTHER) };
  mock.http.responses[IB_OTHER_GET] = new Error('DNS error: ' + IB_OTHER_GET);
  mock.http.responses[IB_GET] = { code: 200, body: IB_XML };
  const r = h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: IB_TOKEN });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual(mock.http.requests, [IB_SEND, IB_OTHER_GET, IB_GET]);
  assert.ok(h.logs.some(l => l.includes('IBKR: gdcdyn.interactivebrokers.com could not be reached (DNS error: gdcdyn.interactivebrokers.com) — collecting from ndcdyn.interactivebrokers.com')), h.logs.join('\n'));
  assert.ok(h.logs.every(l => !/https?:|REF42|1234567|TOKEN/.test(l)), 'no URL, reference, query or token in the log');
});

test('IBKR: when the main address fails too, the error names the host only', () => {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  mock.http.responses[IB_SEND] = { code: 200, body: ibReference(IB_BASE + 'GetStatement') };
  mock.http.responses[IB_GET] = new Error('DNS error: ' + IB_GET);
  const r = h.plain(h.ctx.fetchIbkrFlexStatement({ queryId: '1234567', token: IB_TOKEN }));
  assert.equal(r.error, 'Could not reach IBKR: DNS error: ndcdyn.interactivebrokers.com');
  assert.deepEqual(mock.http.requests, [IB_SEND, IB_GET], 'no second try at the same address');
  assert.equal(h.ctx.ibkrErrorText(new Error('Address unavailable: ' + IB_SEND)), 'Address unavailable: ndcdyn.interactivebrokers.com');
});

// v1.1.81: reported Nov 6 — the email said "−US$85.32 (−0.32%)" for a session in which the stocks fell about 2%, and listed
// no stock among the moves. The 6 AM snapshot of the 5th (the close of the 4th) had been replaced by a run after the close of
// the 5th, so the snapshot of the 6th had the same prices: "the price did not move" reads as "no session" and the stocks
// counted 0. A later run of the same day now keeps the stocks' market data of the first one. Numbers invented.
function historyBook() {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  return { mock, h };
}
const stock = (price, dayChange, qty) => ({ account: 'HAPI', ticker: 'AVGO', qty: qty || 2, price: price, value: (qty || 2) * price, dayChange: dayChange });
const cashRow = v => ({ account: 'HAPI', ticker: 'CASH', qty: '', price: '', value: v });
const onDay = (h, key) => h.ctx.readHistory().slice(1).filter(r => r[0] && h.ctx.normalizeDateForCompare(r[0]) === key);
const stockOn = (h, key, ticker) => onDay(h, key).find(r => r[2] === (ticker || 'AVGO'));

test('reported: a run after the close no longer erases the next session from the email', () => {
  const { h } = historyBook();
  h.ctx.recordPortfolioHistory([stock(100, 0.01), cashRow(10)], '2026-11-04');
  h.ctx.recordPortfolioHistory([stock(110, 0.1), cashRow(10)], '2026-11-05');   // 6 AM: the close of the 4th
  h.ctx.recordPortfolioHistory([stock(99, -0.1), cashRow(10)], '2026-11-05');   // after the close of the 5th
  h.ctx.recordPortfolioHistory([stock(99, -0.1), cashRow(10)], '2026-11-06');   // 6 AM: the same close
  const b = h.plain(h.ctx.investmentsDailyBrief(h.ctx.readHistory(), [['h']], {}));
  assert.equal(+b.change.toFixed(2), -22, 'the session of the 5th: 2 × (99 − 110)');
  assert.deepEqual(b.movers.map(m => [m.ticker, m.change]), [['AVGO', -0.1]], 'and it is among the moves');
  assert.equal(b.stocksClosed, false, 'a weekday session is not "no market session"');
});

test('a later run the same day keeps the first market data, and updates quantities, cash and balances', () => {
  const { h } = historyBook();
  h.ctx.recordPortfolioHistory([stock(100, 0.01), cashRow(10), { account: 'Fund', ticker: '', qty: '', price: '', value: 500 },
    { account: 'Wallet', ticker: 'ETHUSD', qty: 1, price: 2000, value: 2000 }], '2026-11-05');
  h.ctx.recordPortfolioHistory([stock(120, 0.2, 1.5), cashRow(40), { account: 'Fund', ticker: '', qty: '', price: '', value: 550 },
    { account: 'Wallet', ticker: 'ETHUSD', qty: 1, price: 2100, value: 2100 },
    { account: 'HAPI', ticker: 'NVDA', qty: 1, price: 50, value: 50, dayChange: 0.02 }], '2026-11-05');
  const r = stockOn(h, '2026-11-05');
  assert.deepEqual([r[3], r[4], r[5], r[6]], [1.5, 100, 150, 0.01], 'the new quantity at the first price and day change');
  assert.equal(onDay(h, '2026-11-05').find(x => x[2] === 'CASH')[5], 40, 'cash follows the sale');
  assert.equal(onDay(h, '2026-11-05').find(x => x[1] === 'Fund')[5], 550, 'a balance follows the last run');
  assert.equal(stockOn(h, '2026-11-05', 'ETHUSD')[4], 2100, 'crypto has no session: the last run');
  assert.equal(stockOn(h, '2026-11-05', 'NVDA')[4], 50, 'a position bought since has its own price');
  assert.equal(onDay(h, '2026-11-05').find(x => x[1] === 'TOTAL')[5], 150 + 40 + 550 + 2100 + 50, 'TOTAL adds up what is written');
  assert.equal(onDay(h, '2026-11-05').length, 6, 'still one set of rows per day');
});

test('a later run takes the new price when the first one had none or a split came between them', () => {
  const { h } = historyBook();
  h.ctx.recordPortfolioHistory([stock('', 0.01)], '2026-11-05');
  h.ctx.recordPortfolioHistory([stock(120, 0.2)], '2026-11-05');
  assert.deepEqual(stockOn(h, '2026-11-05').slice(4, 7), [120, 240, 0.2], 'the first had no live price');
  h.ctx.recordPortfolioHistory([stock(300, 0.01, 2)], '2026-11-06');
  h.ctx.recordPortfolioHistory([stock(101, -0.01, 6)], '2026-11-06');   // a 3-for-1 split with its Split row
  assert.deepEqual(stockOn(h, '2026-11-06').slice(3, 7), [6, 101, 606, -0.01], 'not the old price × the new shares');
  h.ctx.recordPortfolioHistory([stock(300, 0.01, 2)], '2026-11-07');
  h.ctx.recordPortfolioHistory([stock(150, -0.01, 4)], '2026-11-07');   // 2-for-1: exactly the edge of the 50% check
  assert.deepEqual(stockOn(h, '2026-11-07').slice(3, 6), [4, 150, 600], 'a 2-for-1 split too');
});

test('a later run without a live price does not lose the first one', () => {
  const { h } = historyBook();
  h.ctx.recordPortfolioHistory([stock(100, 0.01)], '2026-11-05');
  h.ctx.recordPortfolioHistory([{ account: 'HAPI', ticker: 'AVGO', qty: 2, price: '', value: 180, dayChange: '', stale: true }], '2026-11-05');
  assert.deepEqual(stockOn(h, '2026-11-05').slice(3, 7), [2, 100, 200, 0.01], 'same shares: the first price stays');
  h.ctx.recordPortfolioHistory([{ account: 'HAPI', ticker: 'AVGO', qty: 6, price: '', value: 300, dayChange: '', stale: true }], '2026-11-05');
  assert.deepEqual(stockOn(h, '2026-11-05').slice(3, 6), [6, '', 300], 'other shares, maybe a split: the first price can not be used');
});

test('the same run twice on one day changes nothing, and other days are untouched', () => {
  const { h } = historyBook();
  h.ctx.recordPortfolioHistory([stock(100, 0.01)], '2026-11-04');
  h.ctx.recordPortfolioHistory([stock(110, 0.1)], '2026-11-05');
  h.ctx.recordPortfolioHistory([stock(110, 0.1)], '2026-11-05');
  assert.deepEqual(stockOn(h, '2026-11-05').slice(3, 7), [2, 110, 220, 0.1]);
  assert.deepEqual(stockOn(h, '2026-11-04').slice(3, 7), [2, 100, 200, 0.01]);
});
