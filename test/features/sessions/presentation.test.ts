import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatSession, sessionTitle } from '../../../src/features/sessions/presentation.ts';

test('titles summarize the first question after the first assistant text and retain Unicode', () => {
  assert.equal(sessionTitle([]), undefined);
  assert.equal(sessionTitle([{ role: 'user', content: 'Fix the ö keyboard shortcut' }]), undefined);
  assert.equal(sessionTitle([{ role: 'user', content: 'Fix the ö keyboard shortcut' }, { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'read_file', input: {} }] }]), undefined);
  assert.equal(sessionTitle([{ role: 'user', content: [{ type: 'text', text: '  Fix the ö\n keyboard shortcut  ' }] }, { role: 'assistant', content: 'Done' }]), 'Fix the ö keyboard shortcut');
  assert.equal(sessionTitle([{ role: 'user', content: 'Fix ö' }, { role: 'assistant', content: [{ type: 'text', text: 'Inspecting.' }, { type: 'tool_use', id: 'x', name: 'read_file', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] }]), 'Fix ö');
  assert.equal(sessionTitle([{ role: 'user', content: '\u001b]52;c;SECRET\u0007\u202eA task' }, { role: 'assistant', content: 'Done' }]), 'A task');
  const title = sessionTitle([{ role: 'user', content: 'A lengthy task '.repeat(20) }, { role: 'assistant', content: 'Done' }])!;
  assert.ok([...title].length <= 64);
  assert.match(title, /…$/);
});

test('session rows show local date, title, parenthesized UUID, model and folder in order', () => {
  const metadata = { id: 'uuid', title: 'Fix ö keyboard', updatedAt: new Date(2027, 3, 16, 12).toISOString(), model: 'local-model', cwd: '/repo' };
  assert.equal(formatSession(metadata), '16.04.2027 - Fix ö keyboard (uuid) local-model /repo');
  assert.match(formatSession({ ...metadata, title: undefined }), /Untitled session/);
  assert.doesNotMatch(formatSession({ ...metadata, title: '\u001b]52;c;SECRET\u0007\nSafe' }), /SECRET|\u001b|\n/);
});

test('session dates use the local timezone rather than the UTC calendar date', () => {
  const previous = process.env.TZ;
  const metadata = { id: 'uuid', updatedAt: '2027-04-15T12:30:00Z', model: 'local', cwd: '/repo' };
  try {
    process.env.TZ = 'Pacific/Kiritimati';
    assert.match(formatSession(metadata), /^16\.04\.2027 -/);
    process.env.TZ = 'America/Los_Angeles';
    assert.match(formatSession(metadata), /^15\.04\.2027 -/);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
