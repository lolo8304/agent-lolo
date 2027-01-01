import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { deduplicateFileReads } from '../../../src/features/context/read-reuse.ts';

const payload = (text = 'unchanged '.repeat(100)) => JSON.stringify({ path: '/project/app.ts', content: text });
function exchange(id: string, content = payload(), name = 'read_file', error = false): Anthropic.MessageParam[] {
  return [
    { role: 'assistant', content: [{ type: 'tool_use', id, name, input: { path: 'app.ts' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(error ? { is_error: true } : {}) }] },
  ];
}

test('repeated successful file reads send one full copy and preserve every call/result and original history', () => {
  const messages = [...exchange('first'), ...exchange('second'), ...exchange('third')];
  const original = structuredClone(messages);
  const projected = deduplicateFileReads(messages);
  assert.equal(projected.length, messages.length);
  assert.equal(JSON.stringify(projected).split('unchanged ').length - 1, 100);
  assert.match(JSON.stringify(projected[1]), /third/);
  assert.match(JSON.stringify(projected[3]), /third/);
  assert.deepEqual(projected.at(-1), original.at(-1));
  assert.deepEqual(messages, original);
  assert.deepEqual(deduplicateFileReads(projected), projected);
});

test('file edits, arbitrary commands, errors and changed contents preserve distinct observations', () => {
  for (const middle of [exchange('edit', 'ok', 'edit_file'), exchange('shell', 'ok', 'bash'), exchange('failed', payload(), 'read_file', true), exchange('changed', payload('different '.repeat(100)))]) {
    const messages = [...exchange('before'), ...middle, ...exchange('after')];
    assert.deepEqual(deduplicateFileReads(messages), messages);
  }
});

test('different paths, ranges, clipped results and small results are not collapsed', () => {
  for (const content of [JSON.stringify({ path: '/project/other.ts', content: 'unchanged '.repeat(100) }), JSON.stringify({ path: '/project/app.ts', content: 'unchanged '.repeat(100), offset: 1, nextOffset: null }), 'clipped output '.repeat(100), payload('short')]) {
    const messages = [...exchange('first'), ...exchange('second', content)];
    assert.deepEqual(deduplicateFileReads(messages), messages);
  }
});

test('identical numbered line pages collapse, with a self-contained latest page after history slicing', () => {
  const content = JSON.stringify({ path: '/project/app.ts', startLine: 20, endLine: 20, nextLine: 21, lines: [{ line: 20, text: 'line '.repeat(150) }] });
  const messages = [...exchange('first', content), ...exchange('last', content)];
  const projected = deduplicateFileReads(messages);
  assert.ok(JSON.stringify(projected).length < JSON.stringify(messages).length);
  assert.deepEqual(projected.slice(2), messages.slice(2));
  assert.deepEqual(deduplicateFileReads(messages.slice(2)), messages.slice(2));
});

test('a different observed version is a barrier even when an earlier version reappears', () => {
  const messages = [...exchange('first'), ...exchange('changed', payload('changed '.repeat(100))), ...exchange('reverted')];
  assert.deepEqual(deduplicateFileReads(messages), messages);
});

test('identical clipped excerpts collapse across read-only inspections and skipped calls', () => {
  const content = 'visible excerpt '.repeat(100) + '[cut: request fewer lines]';
  const messages = [...exchange('first', content), ...exchange('inspection', 'listing', 'list_files'),
    ...exchange('skipped', 'Tool batch limit reached before tool execution.', 'read_file', true), ...exchange('last', content)];
  const projected = deduplicateFileReads(messages, name => ['read_file', 'list_files'].includes(name));
  assert.equal(JSON.stringify(projected).split('visible excerpt ').length - 1, 100);
  assert.deepEqual(projected.at(-1), messages.at(-1));
  assert.deepEqual(projected[5], messages[5]);
});

test('a custom read_file command with write permissions never collapses observations', () => {
  const messages = [...exchange('first'), ...exchange('last')];
  assert.deepEqual(deduplicateFileReads(messages, () => false), messages);
});
