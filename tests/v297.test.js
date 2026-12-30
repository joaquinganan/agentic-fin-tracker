'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { makeServices } = require('./sheets_mock');

// v1.1.197: a turn of the live prices took 26.6 s in a real sheet, and a run waited for one at most 30.
const S = 1000, MIN = 60 * S;
/** A run that finds the lock taken: by a turn that began `began` ms ago (null: by another run), let go in `left` ms. tryLock waits on the clock. */
function runDuring(began, left) {
  const mock = makeServices({ ui: true }), clock = { at: Date.parse('2026-12-30T10:20:00Z') }, start = clock.at;
  let taken = true;
  mock.services.LockService = { getScriptLock: () => ({
    tryLock: ms => { if (taken && clock.at + ms < start + left) { clock.at += ms; return false; } clock.at = taken ? Math.max(clock.at, start + left) : clock.at; taken = true; return true; },
    releaseLock: () => { taken = false; }
  }) };
  const h = load({ services: mock.services }), D = h.get('Date');
  D.now = () => 0; const shift = D.now(); D.now = () => clock.at - shift;   // GS_NOW adds its own shift
  if (began !== null) mock.props.LIVE_PRICES_BUSY = String(start - began);
  const r = { ran: false, counted: null };
  h.ctx.withRunLock(() => { r.ran = true; r.counted = clock.at - h.get('RUN_STARTED_AT'); });
  return Object.assign(r, { waited: clock.at - start, taken, logs: h.logs });
}

test('a run waits for a slow turn of the prices, up to two minutes, instead of being skipped', () => {
  for (const left of [5 * S, 26.6 * S, 45 * S, 115 * S]) {
    const r = runDuring(0, left);
    assert.deepEqual([r.ran, r.waited, r.taken], [true, left, false], left / S + ' s');
    assert.ok(r.logs.some(l => l === '💹 Waited ' + Math.round(left / S) + ' s for the live prices'), r.logs.join('\n'));
  }
  const never = runDuring(0, 5 * MIN);
  assert.deepEqual([never.ran, never.waited], [false, 121 * S]);
  assert.ok(never.logs.some(l => /skipped/.test(l)));
});

test('a turn is known as one for as long as it can last; another run is not waited for', () => {
  assert.equal(runDuring(90 * S, 20 * S).ran, true, 'one that has been going for a minute and a half');
  assert.deepEqual([runDuring(6 * MIN + S, 20 * S)].map(r => [r.ran, r.waited]), [[false, S]], 'a mark left by a turn that was cut off');
  assert.deepEqual([runDuring(null, 20 * S)].map(r => [r.ran, r.waited]), [[false, S]]);
});

test('the time waited is taken from the run: Google counts it in its 6 minutes', () => {
  assert.equal(runDuring(0, 100 * S).counted, 100 * S);
  const free = runDuring(null, 0); assert.deepEqual([free.ran, free.counted], [true, 0]); assert.ok(!free.logs.some(l => /Waited/.test(l)));
});
