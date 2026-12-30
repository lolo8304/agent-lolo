import { test } from 'node:test';
import assert from 'node:assert/strict';
import calculate from '../../../src/tools/math/calculate.command.ts';

test('supports every arithmetic operation and rejects nonfinite results', async () => {
  for (const [operation, expected] of [['add', 12], ['subtract', 4], ['multiply', 32], ['divide', 2]] as const) {
    assert.deepEqual(await calculate.run({ operation, a: 8, b: 4 }), { result: expected });
  }
  await assert.rejects(calculate.run({ operation: 'multiply', a: 1e308, b: 1e308 }), /not finite/);
});
