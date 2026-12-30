import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fit, MAX_RESULT } from '../../../src/features/context/fit.ts';

test('preserves short results and bounds long results including a retrieval hint', () => {
  assert.equal(fit('short'), 'short');
  assert.equal(fit('x'.repeat(MAX_RESULT)).length, MAX_RESULT);
  const result = fit('x'.repeat(20000));
  assert.ok(result.length <= MAX_RESULT);
  assert.match(result, /cut: original result has 20000 characters/);
  assert.match(result, /offset\/length/);
  assert.match(result, /startLine\/endLine/);
  assert.throws(() => fit('x', 0), /at least 256/);
});

test('does not split a surrogate pair at the clipping boundary', () => {
  const total = 1000;
  const note = `\n[cut: original result has ${total} characters. Read fewer lines with read_file startLine/endLine (or byte offset/length), or narrow the request.]`;
  const boundary = 256 - note.length;
  const text = 'x'.repeat(boundary - 1) + '🌍' + 'x'.repeat(total - boundary - 1);
  const result = fit(text, 256);
  assert.equal(result.length, 255);
  assert.doesNotMatch(result, /[\uD800-\uDBFF]\n/);
});
