'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.162 (reported): IBKR's token renewed and tested well in Connect IBKR, and Start here still said "the last read failed …
// the token has expired": it showed the failed read from before. Invented token and report.
const BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/', TOKEN = 'abc123TOKEN456def789ghi012';
const SEND = BASE + 'SendRequest?t=' + TOKEN + '&q=1234567&v=3', GET = BASE + 'GetStatement?t=' + TOKEN + '&q=REF42&v=3';
const REFERENCE = '<FlexStatementResponse><Status>Success</Status><ReferenceCode>REF42</ReferenceCode><Url>' + BASE + 'GetStatement</Url></FlexStatementResponse>';
const failure = (code, text) => '<FlexStatementResponse><Status>Fail</Status><ErrorCode>' + code + '</ErrorCode><ErrorMessage>' + text + '</ErrorMessage></FlexStatementResponse>';
const XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'investments', 'ibkr_flex_deposit_only.xml'), 'utf8');
const EXPIRED = { ok: false, pending: false, error: 'IBKR error 1012: the token has expired', report: null };

function sheet() {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const step = () => h.plain(h.ctx.startHereStatus(new Date())).steps.find(s => s.id === 'ibkr');
  const save = (send, get) => {
    mock.http.responses[SEND] = { code: 200, body: send }; mock.http.responses[GET] = [{ code: 200, body: get }];
    return h.ctx.saveIbkrConnection({ queryId: '1234567', token: TOKEN, expires: '' });
  };
  return { h, mock, step, save };
}

test('a connection that works clears the failed read: Start here offers to read it now', () => {
  const { h, step, save } = sheet();
  h.ctx.recordIbkrRead(EXPIRED, 0);
  assert.equal(save(REFERENCE, XML), true);
  assert.deepEqual([step().status, step().title, step().action.fn], ['todo', 'Interactive Brokers: connected', 'refreshInvestmentsNow']);
});

test('IBKR still preparing the report: the token works, so the old failure goes too', () => {
  const { h, step, save } = sheet();
  h.ctx.recordIbkrRead(EXPIRED, 0);
  save(REFERENCE, failure('1019', 'Statement generation in progress.'));
  assert.equal(step().status, 'todo');
});

test('a test that fails shows at once, even after a good read', () => {
  const { h, step, save } = sheet();
  h.ctx.recordIbkrRead({ ok: true, report: null }, 2);
  save(failure('1015', 'Token is invalid.'), XML);
  assert.equal(step().status, 'error');
  assert.match(step().detail, /1015/);
});

test('a good read is kept when the connection is saved again; disconnecting forgets it', () => {
  const { h, step, save } = sheet();
  h.ctx.recordIbkrRead({ ok: true, report: null }, 2);
  save(REFERENCE, XML);
  assert.match(step().title, /^Interactive Brokers: read on /);
  h.ctx.recordIbkrRead(EXPIRED, 0);
  h.ctx.removeIbkrConnection();
  assert.equal(h.ctx.ibkrLastRead(), null);
});
