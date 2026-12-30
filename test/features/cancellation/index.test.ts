import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withCancellation, cancellationSignal } from '../../../src/features/cancellation/index.ts';
import { runProcess } from '../../../src/tools/shared/process.ts';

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

test('cancelling an agent scope terminates its active subprocess', { timeout: 5000 }, async () => {
  const controller = new AbortController();
  await assert.rejects(withCancellation(controller.signal, () => runProcess(process.execPath, ['-e', 'process.stderr.write("ready"); setInterval(() => {}, 1000)'], {
    onStderr: () => controller.abort(),
  })), { name: 'AbortError' });
});
