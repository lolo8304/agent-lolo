import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import type { ReadStream, WriteStream } from 'node:tty';
import { pickSession, pickerFrame } from '../../../src/features/sessions/picker.ts';

const sessions = Array.from({ length: 30 }, (_, index) => ({ version: 1 as const, id: `session-${index}`, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', cwd: `/repo/${index}`, model: 'local' }));

test('session frame centers, scrolls and filters all untrusted terminal controls', () => {
  const frame = pickerFrame(sessions, 20, 120, 30);
  assert.match(frame, /session-20/);
  assert.doesNotMatch(frame, /session-0\s/);
  assert.match(frame, /21\/30 sessions/);
  assert.match(frame, /┌─/);
  assert.match(pickerFrame([], 0, 80, 24), /No saved sessions/);
  const malicious = [{ ...sessions[0], cwd: '\u001b]52;c;UNTRUSTED\u0007\u001b[2J\u202e\npath' }];
  const filtered = pickerFrame(malicious, 0, 120, 24, true);
  assert.doesNotMatch(filtered, /UNTRUSTED|\u001b\]52|\u202e|\n/);
  assert.match(pickerFrame([], 0, 10, 5), /┌/);
});

test('picker arrows, resize, selection, cancel and empty lists restore terminal state', async () => {
  for (const action of ['select', 'escape', 'ctrl-c', 'end', 'empty'] as const) {
    const input = new PassThrough() as unknown as ReadStream;
    const output = new PassThrough() as unknown as WriteStream;
    Object.assign(input, { isTTY: true, isRaw: false, setRawMode(value: boolean) { this.isRaw = value; return this; } });
    Object.assign(output, { isTTY: true, columns: 120, rows: 24 });
    output.resume();
    let existingKeys = 0;
    const original = () => { existingKeys++; };
    input.on('keypress', original);
    const picking = pickSession(action === 'empty' ? [] : sessions, input, output);
    input.emit('keypress', '', { name: 'up' });
    input.emit('keypress', '', { name: 'down' });
    output.emit('resize');
    if (action === 'escape') input.emit('keypress', '', { name: 'escape' });
    else if (action === 'ctrl-c') input.emit('keypress', '', { name: 'c', ctrl: true });
    else if (action === 'end') input.emit('end');
    else input.emit('keypress', '', { name: 'return' });
    assert.equal(await picking, action === 'select' ? sessions[1].id : undefined);
    assert.equal(input.isRaw, false);
    assert.equal(existingKeys, 0);
    input.emit('keypress', '', { name: 'l' });
    assert.equal(existingKeys, 1);
    assert.equal(output.listenerCount('resize'), 0);
    input.destroy(); output.destroy();
  }
  assert.equal(await pickSession([], { isTTY: false } as ReadStream, {} as WriteStream), undefined);
});

test('picker presents titles before UUIDs and keeps Unicode and box alignment', () => {
  const item = { ...sessions[0], title: 'Fix ö shortcuts 界' };
  const frame = pickerFrame([item], 0, 160, 24);
  assert.match(frame, /\d{2}\.\d{2}\.\d{4} - Fix ö shortcuts 界 \(session-0\) local \/repo\/0/);
  assert.doesNotMatch(frame, /Fix \?/);
});
