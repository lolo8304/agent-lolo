import { test } from 'node:test';
import assert from 'node:assert/strict';
import { debugUpdate, parseDebugSnapshot, type DebugSnapshot } from '../../../src/features/sessions/debugger.ts';

const snapshot = (messages: DebugSnapshot['messages']): DebugSnapshot => ({ id: 'id', updatedAt: 'now', messages });
test('debugger identifies saved input, thinking, text, calls and errors without terminal controls', () => {
  const text = debugUpdate(snapshot([
    { role: 'user', content: 'hello\u001b[2J' },
    { role: 'assistant', content: [
      { type: 'thinking', thinking: 'saved reasoning' }, { type: 'text', text: 'reply' },
      { type: 'tool_use', id: 'call', name: 'read_file', input: { path: 'fixture' } },
      { type: 'redacted_thinking', data: 'private' }, { type: 'image', source: {} },
    ] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call', is_error: true, content: 'failed' }] },
  ]), undefined, { verbosity: 2 });
  for (const label of ['USER INPUT', 'AGENT HIDDEN', 'AGENT TEXT', 'TOOL CALL read_file (call)', 'TOOL RESULT (call) ERROR', 'saved reasoning', 'ASSISTANT image']) assert.ok(text.includes(label));
  assert.ok(!text.includes('\u001b'));
  assert.ok(!text.includes('private'));
});
test('debugger suppresses unchanged blocks and detects edits, truncation and role changes', () => {
  const first = snapshot([{ role: 'user', content: 'hello' }]);
  assert.equal(debugUpdate(first, first), '');
  assert.match(debugUpdate(snapshot([{ role: 'user', content: 'edited' }]), first), /edited/);
  assert.match(debugUpdate(snapshot([]), first), /History shortened/);
  assert.match(debugUpdate(snapshot([{ role: 'assistant', content: 'hello' }]), first), /AGENT TEXT/);
  assert.match(debugUpdate(snapshot([{ role: 'user', content: [] }]), first), /blocks removed/);
  assert.match(debugUpdate(snapshot([{ role: 'assistant', content: [null] }]), undefined, { verbosity: 2 }), /unknown/);
});
test('debugger rejects mismatched and malformed snapshots', () => {
  const value = { ...snapshot([]), version: 1 };
  assert.deepEqual(parseDebugSnapshot(JSON.stringify(value), 'id'), value);
  for (const invalid of [null, {}, { ...value, id: 'other' }, { ...value, messages: [null] }, { ...value, messages: [{ role: 'system', content: '' }] }]) {
    assert.throws(() => parseDebugSnapshot(JSON.stringify(invalid), 'id'));
  }
});

const mixed = snapshot([
  { role: 'user', content: 'question' },
  { role: 'assistant', content: [
    { type: 'text', text: 'answer' },
    { type: 'thinking', thinking: 'internal' },
    { type: 'tool_use', name: 'task', id: 'x', input: {} },
  ] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'result' }] },
]);
test('verbosity defaults to text, adds requests at one and all blocks at two', () => {
  for (const verbosity of [0, 1, 2] as const) {
    const text = debugUpdate(mixed, undefined, { verbosity });
    assert.match(text, /USER INPUT/);
    assert.match(text, /AGENT TEXT/);
    assert.equal(text.includes('TOOL CALL'), verbosity >= 1);
    assert.equal(text.includes('TOOL RESULT'), verbosity === 2);
    assert.equal(text.includes('internal'), verbosity === 2);
  }
  assert.ok(!debugUpdate(mixed).includes('TOOL CALL'));
  const before = snapshot([{ role: 'assistant', content: [{ type: 'thinking', thinking: 'old' }] }]);
  const after = snapshot([{ role: 'assistant', content: [{ type: 'thinking', thinking: 'new' }] }]);
  assert.equal(debugUpdate(after, before), '');
  assert.equal(debugUpdate(after, before, { verbosity: 1 }), '');
  assert.match(debugUpdate(after, before, { verbosity: 2 }), /new/);
});
test('trusted colors follow content categories after stripping untrusted controls', () => {
  const text = debugUpdate(mixed, undefined, { verbosity: 2, color: true });
  assert.match(text, /\u001b\[37m\[1.1\] USER INPUT/);
  assert.match(text, /\u001b\[37m\[2.1\] AGENT TEXT/);
  assert.match(text, /\u001b\[33m\[2.3\] TOOL CALL/);
  assert.match(text, /\u001b\[34m\[3.1\] TOOL RESULT/);
  assert.ok(!debugUpdate(mixed, undefined, { verbosity: 2, color: false }).includes('\u001b'));
  assert.ok(!debugUpdate(snapshot([{ role: 'user', content: '\u001b[31munsafe' }]), undefined, { color: true }).includes('\u001b[31m'));
});
