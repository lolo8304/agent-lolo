import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import type { ReadStream, WriteStream } from 'node:tty';
import { pickItem, pickerFrame } from '../../../src/features/picker/index.ts';

function tty() {
  const input = new PassThrough() as unknown as ReadStream;
  const output = new PassThrough() as unknown as WriteStream;
  Object.assign(input, { isTTY: true, isRaw: false, setRawMode(value: boolean) { this.isRaw = value; return this; } });
  Object.assign(output, { isTTY: true, columns: 120, rows: 24 });
  let text = '';
  output.on('data', chunk => { text += chunk; });
  return { input, output, text: () => text, key: (name: string) => input.emit('keypress', '', { name }), close() { input.destroy(); output.destroy(); } };
}
const items = [{ id: 'one', label: 'First' }, { id: 'two', label: 'Second' }];
const tick = () => new Promise(resolve => setImmediate(resolve));

test('deletion needs confirmation, refreshes selection, and ignores repeated Enter while busy', async () => {
  const terminal = tty();
  const deleting = Promise.withResolvers<boolean>();
  let calls = 0;
  const result = pickItem(items, terminal.input, terminal.output, { title: 'Sessions', noun: 'session', onDelete: async id => { assert.equal(id, 'one'); calls++; return deleting.promise; } });
  try {
    terminal.key('backspace');
    assert.equal(calls, 0);
    assert.match(terminal.text(), /Delete selected session/);
    terminal.key('escape');
    terminal.key('delete');
    terminal.key('return'); terminal.key('return');
    assert.equal(calls, 1);
    deleting.resolve(true);
    await tick();
    terminal.key('return');
    assert.equal(await result, 'two');
    assert.equal(terminal.input.isRaw, false);
  } finally { terminal.close(); }
});

test('failed deletion stays in the list and filters terminal controls from errors', async () => {
  const terminal = tty();
  const result = pickItem(items, terminal.input, terminal.output, { title: 'Sessions', noun: 'session', onDelete: async () => { throw new Error('\u001b]52;c;BAD_CLIPBOARD\u0007Permission denied'); } });
  try {
    terminal.key('delete'); terminal.key('return');
    await tick();
    assert.match(terminal.text(), /Permission denied/);
    assert.doesNotMatch(terminal.text(), /BAD_CLIPBOARD/);
    terminal.key('return');
    assert.equal(await result, 'one');
  } finally { terminal.close(); }
});

test('closing during deletion never redraws after restoring the normal screen', async () => {
  const terminal = tty();
  const deleting = Promise.withResolvers<boolean>();
  const result = pickItem(items, terminal.input, terminal.output, { title: 'Sessions', noun: 'session', onDelete: () => deleting.promise });
  try {
    terminal.key('delete'); terminal.key('return');
    terminal.input.emit('keypress', '', { name: 'c', ctrl: true });
    await result;
    const closed = terminal.text();
    deleting.resolve(true);
    await tick();
    assert.equal(terminal.text(), closed);
  } finally { terminal.close(); }
});

test('current item dots follow the text and remain visible when labels are clipped', () => {
  const frame = pickerFrame([{ id: 'one', label: 'long '.repeat(80), current: true }, { id: 'two', label: 'Other' }], 1, 80, 24, false, { title: 'Models', noun: 'model' });
  assert.match(frame, / ●│/);
  const short = pickerFrame([{ id: 'one', label: 'qwen4:4gb', current: true }], 0, 80, 24, false, { title: 'Models', noun: 'model' });
  assert.match(short, /qwen4:4gb ● +│/);
  assert.equal((frame.match(/●/g) ?? []).length, 1);
});
