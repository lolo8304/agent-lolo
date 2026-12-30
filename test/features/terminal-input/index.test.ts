import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputAction } from '../../../src/features/terminal-input/index.ts';

test('terminal packet parser distinguishes iTerm2, Kitty and legacy soft Enter from submit', () => {
  for (const packet of ['\n', '\u001b\r', '\u001b[27;2;13~', '\u001b[13;2u', '\u001b[13;2~']) assert.equal(inputAction(packet), 'newline');
  for (const packet of ['\r', '\u001b[13u', '\u001b[27;1;13~']) assert.equal(inputAction(packet), 'submit');
  assert.equal(inputAction('\u001b[13;2:3u'), 'ignore', 'release events must not insert or submit');
  assert.equal(inputAction('\u001bl'), 'picker');
  assert.equal(inputAction('¬'), 'picker');
  assert.equal(inputAction('hello'), 'edit');
});

test('Ctrl+D exits for legacy and extended terminal packets without treating key release as exit', () => {
  for (const packet of ['\u0004', '\u001b[100;5u', '\u001b[27;5;100~']) assert.equal(inputAction(packet), 'exit');
  assert.equal(inputAction('\u001b[100;5:3u'), 'ignore');
});

test('Ctrl+C is an explicit interrupt, including extended key packets', () => {
  for (const packet of ['\u0003', '\u001b[99;5u', '\u001b[27;5;99~', '\u001b[99;9u']) assert.equal(inputAction(packet), 'interrupt');
  assert.equal(inputAction('\u001b[99;5:3u'), 'ignore');
});

test('Option+M and extended Ctrl+M open models while ordinary Enter still submits', () => {
  for (const packet of ['\u001bm', 'µ', '\u001b[109;5u', '\u001b[27;5;109~']) assert.equal(inputAction(packet), 'model');
  assert.equal(inputAction('\r'), 'submit');
});

test('Option+V cycles verbosity for legacy, composed macOS and extended packets', () => {
  for (const packet of ['\u001bv', '√', '\u001b[118;3u']) assert.equal(inputAction(packet), 'verbosity');
  assert.equal(inputAction('\u0016'), 'edit', 'Ctrl+V retains its existing meaning');
});

test('complete bracketed pastes are classified before embedded controls or shortcut keys', () => {
  for (const content of ['one line', 'first\nsecond', 'one\r\ntwo', '\u0003¬µ√']) {
    assert.equal(inputAction(`\u001b[200~${content}\u001b[201~`), 'paste');
  }
});
