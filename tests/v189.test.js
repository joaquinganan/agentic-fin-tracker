'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.89 (asked): a warning before IBKR's Flex token expires. IBKR's API doesn't give the date (it only answers error
// 1012 once the token has expired), so the date IBKR shows next to the token is typed in Connect IBKR. The fixture is the
// invented deposit-only report of v1.1.80; the token is invented too.

const BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';
const TOKEN = 'abc123TOKEN456def789ghi012';
const SEND = BASE + 'SendRequest?t=' + TOKEN + '&q=1234567&v=3';
const GET = BASE + 'GetStatement?t=' + TOKEN + '&q=REF42&v=3';
const REFERENCE = '<FlexStatementResponse timestamp="03 November, 2026 06:15 AM EST">\n<Status>Success</Status>\n' +
  '<ReferenceCode>REF42</ReferenceCode>\n<Url>' + BASE + 'GetStatement</Url>\n</FlexStatementResponse>';
const DEPOSIT_ONLY = fs.readFileSync(path.join(__dirname, 'fixtures', 'investments', 'ibkr_flex_deposit_only.xml'), 'utf8');

function book(connect) {
  const mock = makeServices({ ui: true });
  const h = load({ services: mock.services });
  if (connect) {
    mock.props.IBKR_FLEX_TOKEN = TOKEN;
    mock.props.IBKR_FLEX_QUERY_ID = '1234567';
    mock.http.responses[SEND] = { code: 200, body: REFERENCE };
    mock.http.responses[GET] = { code: 200, body: DEPOSIT_ONLY };
  }
  return { h, mock };
}
// a day key counted from the real today (sendDailySummaryNow and the run use the clock)
const keyIn = (h, days) => h.ctx.normalizeDateForCompare(new Date(Date.now() + days * 86400000));

test('ibkrTokenNotice: nothing far off; a warning from 14 days before; an error once expired', () => {
  const h = load();
  const n = (exp, today) => h.plain(h.ctx.ibkrTokenNotice(exp, today));
  assert.equal(n('2026-12-31', '2026-11-17'), null);
  assert.equal(n('2026-12-02', '2026-11-17'), null, '15 days: not yet');
  const in14 = n('2026-12-01', '2026-11-17');
  assert.equal(in14.tone, 'warn');
  assert.match(in14.text, /^IBKR's token expires in 14 days \(2026-12-01\): generate a new one in IBKR .*Connect IBKR/);
  assert.match(n('2026-11-18', '2026-11-17').text, /expires tomorrow/);
  assert.match(n('2026-11-17', '2026-11-17').title, /expires today/);
  const gone = n('2026-11-16', '2026-11-17');
  assert.equal(gone.tone, 'error');
  assert.match(gone.text, /expired on 2026-11-16: its report is not read until you generate a new one/);
  assert.equal(n('', '2026-11-17'), null, 'no date saved');
  assert.equal(n('2026-02-30', '2026-01-01'), null, 'not a date');
  assert.equal(h.ctx.isIbkrDateKey('2026-02-28'), true);
  assert.equal(h.ctx.isIbkrDateKey('2026-02-30'), false);
  assert.equal(h.ctx.isIbkrDateKey('17/11/2026'), false);
  assert.ok(/^[\x00-\x7F]*$/.test(gone.text + in14.text), 'ASCII: it goes into the email text');
});

test('Connect IBKR: the expiry date is saved, shown again, replaced, cleared, checked, and forgotten on disconnect', () => {
  const { h, mock } = book(true);
  assert.equal(h.ctx.saveIbkrConnection({ queryId: '1234567', token: TOKEN, expires: '2027-05-20' }), true);
  assert.equal(mock.props.IBKR_FLEX_TOKEN_EXPIRES, '2027-05-20');
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /Token expires on 2027-05-20: you are reminded 14 days before/);
  h.ctx.openIbkrDialog();
  assert.match(mock.ui.dialogs[0].html, /id="expires" type="date" value="2027-05-20"/);

  h.ctx.saveIbkrConnection({ queryId: '1234567', token: '', expires: '' });   // the field emptied: no date
  assert.equal(mock.props.IBKR_FLEX_TOKEN_EXPIRES, undefined);
  assert.equal(mock.props.IBKR_FLEX_TOKEN, TOKEN, 'the token is kept');
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /No expiry date saved/);

  mock.props.IBKR_FLEX_TOKEN_EXPIRES = '2027-05-20';
  assert.equal(h.ctx.saveIbkrConnection({ queryId: '1234567', token: TOKEN, expires: '2027-02-30' }), false);
  assert.match(mock.ui.alerts[mock.ui.alerts.length - 1], /IBKR not connected: The expiry date is the day IBKR shows/);
  assert.equal(mock.props.IBKR_FLEX_TOKEN_EXPIRES, '2027-05-20', 'a wrong date changes nothing');

  h.ctx.removeIbkrConnection();
  assert.equal(mock.props.IBKR_FLEX_TOKEN_EXPIRES, undefined);
});

test('Connect IBKR window: the date goes to the server; its script compiles without backslashes lost', () => {
  const { h, mock } = book(true);
  h.ctx.openIbkrDialog();
  const html = mock.ui.dialogs[0].html;
  assert.match(html, /id="expires" type="date" value=""/);
  assert.match(html, /expires: el\('expires'\)\.value\.trim\(\)/);
  assert.match(html, /14 days before it/);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  assert.doesNotThrow(() => new Function(script));
});

test('Start here: no date → a suggestion; far off → nothing; soon → warning; expired → error; not connected → nothing', () => {
  const now = new Date(2026, 10, 17, 9);
  const rows = (h) => h.plain(h.ctx.startHereStatus(now)).steps.filter(s => s.id === 'ibkrToken');
  const off = book(false);
  assert.deepEqual(rows(off.h), []);
  const { h, mock } = book(true);
  let r = rows(h);
  assert.equal(r.length, 1);
  assert.equal(r[0].status, 'optional');
  assert.equal(r[0].action.fn, 'openIbkrDialog');
  mock.props.IBKR_FLEX_TOKEN_EXPIRES = '2027-05-20';
  assert.deepEqual(rows(h), []);
  mock.props.IBKR_FLEX_TOKEN_EXPIRES = '2026-11-27';
  r = rows(h);
  assert.equal(r[0].status, 'warn');
  assert.match(r[0].title, /expires in 10 days/);
  assert.equal(r[0].action.fn, 'openIbkrDialog');
  mock.props.IBKR_FLEX_TOKEN_EXPIRES = '2026-11-10';
  assert.equal(rows(h)[0].status, 'error');
  assert.ok(h.plain(h.ctx.startHereStatus(now)).steps.some(s => s.id === 'ibkr'), 'the read status is still there');
});

test('daily email: the notice is shown (whatever sections are on), in ASCII; none without it', () => {
  const h = load();
  const base = { today: h.date(2026, 11, 17), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0, cards: [] };
  const notice = h.ctx.ibkrTokenNotice('2026-11-20', '2026-11-17');
  const s = h.ctx.computeDailySummary([[]], Object.assign({ ibkrToken: notice }, base));
  const mail = h.plain(h.ctx.buildDailySummaryEmail(s, { sections: { totals: false, vsAverage: false, transfers: false,
    recommendations: false, cashback: false, investments: false }, sheetName: 'T' }));
  assert.ok(mail.text.includes("IBKR's token expires in 3 days (2026-11-20)"));
  assert.ok(mail.html.includes('expires in 3 days (2026-11-20)'));
  assert.ok(/^[\x00-\x7F]*$/.test(mail.html));
  const expired = h.plain(h.ctx.buildDailySummaryEmail(h.ctx.computeDailySummary([[]],
    Object.assign({ ibkrToken: h.ctx.ibkrTokenNotice('2026-11-10', '2026-11-17') }, base)), { sheetName: 'T' }));
  assert.ok(expired.html.includes('#B91C1C'), 'red once expired');
  const none = h.plain(h.ctx.buildDailySummaryEmail(h.ctx.computeDailySummary([[]], base), { sheetName: 'T' }));
  assert.ok(!/IBKR's token/.test(none.text));
});

test('daily email sent: reads the saved date (wiring)', () => {
  const { h, mock } = book(true);
  mock.ss.insertSheet('Transactions');
  mock.ss.insertSheet('Custom Rules');
  h.ctx.saveSetupConfig({ email: 'owner@example.com', incomeCurrency: 'DOP', monthlyIncome: 50000, deductionMode: 'manual',
    deductions: { ARS: 0, AFP: 0, ISR: 0, taxRate: 0 }, banksToTrack: { BHD: true },
    notify: { enabled: true, email: '', hour: 9, sections: { totals: true } }, timestamp: '2026-09-25T12:00:00Z' });
  mock.props.IBKR_FLEX_TOKEN_EXPIRES = keyIn(h, 5);
  h.ctx.sendDailySummaryNow();
  assert.match(mock.gmail.sent[0].body, /IBKR's token expires in 5 days/);
  mock.props.IBKR_FLEX_TOKEN_EXPIRES = keyIn(h, 60);
  h.ctx.sendDailySummaryNow();
  assert.doesNotMatch(mock.gmail.sent[1].body, /IBKR's token/);
});

test('the run: the notice goes to the update summary and the log; a read that works is still saved', () => {
  const { h, mock } = book(true);
  mock.props.IBKR_FLEX_TOKEN_EXPIRES = keyIn(h, 2);
  const r = h.plain(h.ctx.runInvestmentsStep(null));
  assert.ok(r.warnings.some(w => /IBKR's token expires in 2 days/.test(w)));
  assert.ok(h.logs.some(l => /^⚠️ IBKR's token expires in 2 days/.test(l)));
  assert.equal(r.ibkr.ok, true);
  mock.props.IBKR_FLEX_TOKEN_EXPIRES = keyIn(h, 90);
  assert.ok(!h.plain(h.ctx.runInvestmentsStep(null)).warnings.some(w => /token/.test(w)));
});
