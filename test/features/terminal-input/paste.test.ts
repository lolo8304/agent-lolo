import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PasteStore } from '../../../src/features/terminal-input/paste.ts';

test('multiline pastes get numbered placeholders and expand once on submission', () => {
  const store = new PasteStore();
  assert.equal(store.insert('alpha\nβeta'), '{{insert-1}}');
  assert.equal(store.insert('second\r\nblock'), '{{insert-2}}');
  assert.equal(store.submit('prefix {{insert-1}} between {{insert-2}} suffix'), 'prefix alpha\nβeta between second\r\nblock suffix');
  assert.equal(store.submit('{{insert-1}} {{insert-2}}'), '{{insert-1}} {{insert-2}}', 'old data is cleared on every submit');
  assert.equal(store.insert('next\ncommand'), '{{insert-1}}', 'numbering restarts for the next command');
});

test('single-line pastes stay visible and cannot inject terminal controls or submit', () => {
  const store = new PasteStore();
  assert.equal(store.insert('literal Unicode 🦊 text'), 'literal Unicode 🦊 text');
  assert.equal(store.insert('safe\u001b[2J\u0003\u001b]52;c;payload\u0007done'), 'safedone');
  assert.equal(store.insert('one&#10;two'), 'one two');
  assert.equal(store.insert(''), '');
  assert.equal(store.submit('visible'), 'visible');
  assert.equal(store.insert('carriage\rreturn'), '{{insert-1}}');
  store.clear();
  assert.equal(store.submit('{{insert-1}}'), '{{insert-1}}');
});

test('expansion preserves unknown, edited and nested literal references without recursive substitution', () => {
  const store = new PasteStore();
  store.insert('first\n{{insert-2}}');
  store.insert('second\n{{insert-1}}');
  assert.equal(store.submit('{{insert-1}} {{insert-1}} {{insert-2}} {{insert-99}} {{insert-'),
    'first\n{{insert-2}} first\n{{insert-2}} second\n{{insert-1}} {{insert-99}} {{insert-');
  store.insert('discarded\ntext');
  assert.equal(store.submit(''), '');
  assert.equal(store.submit('{{insert-1}}'), '{{insert-1}}');
});

test('submission reports the expanded prompt once and clears the store before reporting', () => {
  const store = new PasteStore();
  const echoes: string[] = [];
  store.insert('first\nblock');
  store.insert('second\r\nblock');
  const line = store.submit('prefix {{insert-1}} then {{insert-2}}', expanded => {
    echoes.push(expanded);
    assert.equal(store.submit('{{insert-1}}'), '{{insert-1}}');
  });
  assert.equal(line, 'prefix first\nblock then second\r\nblock');
  assert.deepEqual(echoes, [line]);
  store.submit('ordinary text', text => echoes.push(text));
  store.submit('{{insert-1}}', text => echoes.push(text));
  assert.equal(echoes.length, 1);
});
