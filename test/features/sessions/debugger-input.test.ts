import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { startDebuggerInput } from '../../../src/features/sessions/debugger-input.ts';

test('v cycles live verbosity, Ctrl+C cancels, and cleanup restores raw/paused state', () => {
  const stream = Object.assign(new PassThrough(), {
    isTTY: true, isRaw: false,
    setRawMode(value: boolean) { this.isRaw = value; return this; },
  });
  stream.pause();
  let verbosity = 0;
  const levels: number[] = [];
  let cancelled = false;
  const cleanup = startDebuggerInput(stream, () => { verbosity = (verbosity + 1) % 3; levels.push(verbosity); }, () => { cancelled = true; });
  assert.equal(stream.isRaw, true);
  stream.emit('data', Buffer.from('vvv'));
  stream.emit('data', Buffer.from('\u001b[1;5v'));
  assert.deepEqual(levels, [1, 2, 0]);
  stream.emit('data', Buffer.from('\u0003'));
  assert.equal(cancelled, true);
  cleanup();
  assert.equal(stream.isRaw, false);
  assert.equal(stream.isPaused(), true);
  assert.equal(stream.listenerCount('data'), 0);
});

test('non-TTY input works without raw mode and preserves flowing input', () => {
  const stream = new PassThrough();
  stream.resume();
  let changes = 0;
  const cleanup = startDebuggerInput(stream, () => { changes++; }, () => {});
  stream.emit('data', 'v');
  cleanup();
  assert.equal(changes, 1);
  assert.equal(stream.isPaused(), false);
});

test('cleanup pauses previously unread input so it cannot keep the CLI alive', () => {
  const stream = new PassThrough();
  assert.equal(stream.readableFlowing, null);
  const cleanup = startDebuggerInput(stream, () => {}, () => {});
  cleanup();
  assert.equal(stream.isPaused(), true);
});
