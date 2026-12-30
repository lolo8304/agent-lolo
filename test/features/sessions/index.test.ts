import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, rm, stat, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session, listSessions, recoverHistory, cleanSessions } from '../../../src/features/sessions/index.ts';
import { cliOptions, HELP } from '../../../src/features/sessions/cli.ts';

test('CLI accepts help, list and resume while rejecting ambiguous or unsafe arguments', () => {
  assert.match(HELP, /-s <uuid>/);
  assert.equal(cliOptions(['-h']).help, true);
  assert.equal(cliOptions(['--list']).list, true);
  assert.equal(cliOptions(['--clean']).clean, true);
  assert.equal(cliOptions(['--streaming']).streaming, true);
  assert.equal(cliOptions([]).streaming, undefined);
  assert.deepEqual(cliOptions(['-v']).verbose, [true]);
  assert.deepEqual(cliOptions(['-vv']).verbose, [true, true]);
  assert.equal(cliOptions(['--streaming', '-vv']).streaming, true);
  assert.deepEqual(cliOptions([]), { __proto__: null });
  const id = '99560fbe-74c4-4f48-a8f6-c3df9f20b5da';
  assert.equal(cliOptions(['-s', id]).session, id);
  for (const args of [['--clean', '--list'], ['--list', '-h'], ['-s', '../bad'], ['--bogus'], ['-s'], ['positional']]) assert.throws(() => cliOptions(args));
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
      { role: 'assistant' as const, content: 'Complete answer' },
    ];
    await session.completeTurn(history);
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

test('sessions stay in memory until a completed Q&A; the first answer saves a stable title', async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-session-title-'));
  try {
    const session = await Session.open({ home, model: 'local' });
    assert.deepEqual(await readdir(join(home, 'sessions')), []);
    await session.save([]);
    await session.save([{ role: 'user', content: ' \n ' }]);
    assert.deepEqual(await readdir(join(home, 'sessions')), []);
    const messages = [{ role: 'user' as const, content: 'Fix ö keyboard shortcuts' }];
    await session.save(messages);
    const path = join(home, 'sessions', session.data.id, 'context.json');
    assert.deepEqual(await readdir(join(home, 'sessions')), []);
    await session.completeTurn([...messages, { role: 'assistant', content: 'Done' }]);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).title, 'Fix ö keyboard shortcuts');
    await session.completeTurn([{ role: 'user', content: 'A later topic' }, { role: 'assistant', content: 'Changed' }]);
    assert.equal((await Session.open({ home, model: '', id: session.data.id })).data.title, 'Fix ö keyboard shortcuts');
    assert.equal((await listSessions(home))[0].title, 'Fix ö keyboard shortcuts');
    // Legacy empty snapshots remain readable but are excluded from session lists.
    await writeFile(path, JSON.stringify({ ...session.data, title: undefined, messages: [] }));
    assert.equal((await Session.open({ home, model: '', id: session.data.id })).data.title, undefined);
    assert.deepEqual(await listSessions(home), []);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('clean requires explicit confirmation and removes only sessions, preserving configuration and tokens', async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-session-clean-'));
  try {
    let confirmations = 0;
    assert.equal(await cleanSessions(async () => { confirmations++; return true; }, home), 0);
    assert.equal(confirmations, 0);
    const session = await Session.open({ home, model: 'local' });
    await session.completeTurn([{ role: 'user', content: 'Question' }, { role: 'assistant', content: 'Answer' }]);
    await writeFile(join(home, '.env'), 'MODEL=local');
    await mkdir(join(home, 'tokens'));
    await writeFile(join(home, 'tokens', 'synthetic'), 'fixture');
    await writeFile(join(home, 'sessions', 'keep-me'), 'unrelated');
    assert.equal(await cleanSessions(async count => { assert.equal(count, 1); return false; }, home), 0);
    assert.equal((await listSessions(home)).length, 1);
    assert.equal(await cleanSessions(async count => { assert.equal(count, 1); return true; }, home), 1);
    assert.deepEqual(await listSessions(home), []);
    assert.equal(await readFile(join(home, '.env'), 'utf8'), 'MODEL=local');
    assert.equal(await readFile(join(home, 'tokens', 'synthetic'), 'utf8'), 'fixture');
    assert.equal(await readFile(join(home, 'sessions', 'keep-me'), 'utf8'), 'unrelated');
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('CLI accepts run-only model and guard-rail overrides and validates their values', () => {
  const options = cliOptions(['--model', 'qwen3.5:9b', '--guard-rails', 'strict', '--streaming', '-vv']);
  assert.equal(options.model, 'qwen3.5:9b');
  assert.equal(options['guard-rails'], 'strict');
  assert.equal(cliOptions(['--model=local:latest', '--guard-rails=off']).model, 'local:latest');
  for (const mode of ['off', 'simple', 'strict']) assert.equal(cliOptions(['--guard-rails', mode])['guard-rails'], mode);
  for (const args of [['--model'], ['--model', ''], ['--model', '  '], ['--guard-rails'], ['--guard-rails', 'invalid']]) assert.throws(() => cliOptions(args));
});

test('deleting one session requires fresh confirmation and preserves all others and config', async () => {
  const { deleteSession } = await import('../../../src/features/sessions/index.ts');
  const home = await mkdtemp(join(tmpdir(), 'harness-delete-one-'));
  try {
    const first = await Session.open({ home, model: 'local' });
    const second = await Session.open({ home, model: 'local' });
    for (const session of [first, second]) await session.completeTurn([{ role: 'user', content: 'Q' }, { role: 'assistant', content: 'A' }]);
    await writeFile(join(home, '.env'), 'MODEL=local');
    assert.equal(await deleteSession(first.data.id, async () => false, home), false);
    assert.equal((await listSessions(home)).length, 2);
    assert.equal(await deleteSession(first.data.id, async () => true, home), true);
    assert.equal((await listSessions(home))[0].id, second.data.id);
    assert.equal(await readFile(join(home, '.env'), 'utf8'), 'MODEL=local');
    await assert.rejects(deleteSession('../tokens', async () => true, home));
    assert.equal(await deleteSession(first.data.id, async () => { throw new Error('missing sessions should not prompt'); }, home), false);
  } finally { await rm(home, { recursive: true, force: true }); }
});
