'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./harness');

// v1.1.98: a BANESCO card with a balance in its owner's favor prints it negative ("Balance anterior: -1,000.00"), and
// the statement went to Unrecognized as if it had no summary.
const STMT = () => fixture('statements/banesco_card');   // previous 5,000.00, closing 5,653.50

test('BANESCO card: a negative previous or closing balance is read, and the chain still has to add up', () => {
  const h = load(), read = (previous, closing) => h.plain(h.ctx.parseBanescoCardStatement(STMT()
    .replace('Balance anterior: 5,000.00', 'Balance anterior: ' + previous).replace('Balance al corte: 5,653.50', 'Balance al corte: ' + closing)));
  const usual = read('5,000.00', '5,653.50');
  [read('-200.00', '453.50'), read('-1,000.00', '-346.50')].forEach(r => {
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.entries, usual.entries);
  });
  assert.match(read('-1,000.00', '346.50').problems.join(), /from -1000\.00 to -346\.50, the statement says 346\.50/);
  assert.match(read('1,000.00', '-346.50').problems.join(), /from 1000\.00 to 1653\.50/);
});
