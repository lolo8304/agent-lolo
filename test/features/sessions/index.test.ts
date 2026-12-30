import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session, listSessions, recoverHistory } from '../../../src/features/sessions/index.ts';
import { cliOptions, HELP } from '../../../src/features/sessions/cli.ts';

test('CLI accepts help, list and resume while rejecting ambiguous or unsafe arguments', () => {
  assert.match(HELP, /-s <uuid>/);
  assert.equal(cliOptions(['-h']).help, true);
  assert.equal(cliOptions(['--list']).list, true);
  assert.deepEqual(cliOptions([]), { __proto__: null });
  const id = '99560fbe-74c4-4f48-a8f6-c3df9f20b5da';
  assert.equal(cliOptions(['-s', id]).session, id);
  for (const args of [['--list', '-h'], ['-s', '../bad'], ['--bogus'], ['-s'], ['positional']]) assert.throws(() => cliOptions(args));
});

test('sessions round trip full tool context with UUIDs, metadata and private permissions', async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-session-'));
  try {
    assert.deepEqual(await listSessions(home), []);
    const session = await Session.open({ model: 'local', cwd: '/example/repo', home });
    const history = [
      { role: 'user' as const, content: 'task' },
      { role: 'assistant' as const, content: [{ type: 'tool_use' as const, id: 'call1', name: 'read_file', input: { path: 'hello' } }] },
      { role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: 'call1', content: 'result' }] },
    ];
    await session.save(history);
    const path = join(home, 'sessions', session.data.id, 'context.json');
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).messages, history);
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o700);
    const loaded = await Session.open({ id: session.data.id, model: 'other', home });
    assert.deepEqual(loaded.data.messages, history);
    assert.equal(loaded.data.cwd, '/example/repo');
    await mkdir(join(home, 'sessions', 'ignored'));
    assert.equal((await listSessions(home)).length, 1);
    assert.equal('messages' in (await listSessions(home))[0], false);
    await assert.rejects(Session.open({ id: '../bad', model: '', home }));
    await writeFile(path, JSON.stringify({ ...session.data, id: 'ff8606d1-e9a5-4b70-b06e-a749ebf522e1' }));
    await assert.rejects(Session.open({ id: session.data.id, model: '', home }), /does not match/);
    await writeFile(path, '{}');
    await assert.rejects(Session.open({ id: session.data.id, model: '', home }));
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('interrupted tool calls receive unknown-outcome errors without replay or history loss', () => {
  const history = [{ role: 'assistant' as const, content: [
    { type: 'text' as const, text: 'working', citations: null },
    { type: 'tool_use' as const, id: 'pending', name: 'write_file', input: { path: 'file', content: 'data' } },
  ] }];
  const recovered = recoverHistory(history);
  assert.equal(history.length, 1);
  assert.equal(recovered.length, 2);
  assert.deepEqual(recovered[0], history[0]);
  assert.match(JSON.stringify(recovered[1]), /outcome is unknown/);
  assert.deepEqual(recoverHistory(recovered), recovered);
  assert.deepEqual(recoverHistory([]), []);
  assert.deepEqual(recoverHistory([{ role: 'assistant', content: 'done' }]), [{ role: 'assistant', content: 'done' }]);
  assert.deepEqual(recoverHistory([{ role: 'assistant', content: [{ type: 'text', text: 'done' }] }]), [{ role: 'assistant', content: [{ type: 'text', text: 'done' }] }]);
});
