import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withCancellation, cancellationSignal } from '../../../src/features/cancellation/index.ts';

test('cancellation scopes are isolated and propagate to nested asynchronous helpers', async () => {
  const controller = new AbortController();
  assert.equal(cancellationSignal(), undefined);
  await withCancellation(controller.signal, async () => {
    await Promise.resolve();
    assert.equal(cancellationSignal(), controller.signal);
    assert.equal(withCancellation(undefined, cancellationSignal), controller.signal);
  });
  assert.equal(cancellationSignal(), undefined);
});
