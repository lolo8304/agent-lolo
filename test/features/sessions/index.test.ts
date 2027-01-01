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
  assert.equal(cliOptions(['--profile', 'local-small']).profile, 'local-small');
  assert.equal(cliOptions(['--profile=standard']).profile, 'standard');
  assert.equal(cliOptions([]).streaming, undefined);
  assert.deepEqual(cliOptions(['-v']).verbose, [true]);
  assert.deepEqual(cliOptions(['-vv']).verbose, [true, true]);
  assert.equal(cliOptions(['--streaming', '-vv']).streaming, true);
  assert.deepEqual(cliOptions([]), { __proto__: null });
  const id = '99560fbe-74c4-4f48-a8f6-c3df9f20b5da';
  assert.equal(cliOptions(['-s', id]).session, id);
  for (const args of [['--clean', '--list'], ['--list', '-h'], ['-s', '../bad'], ['--bogus'], ['-s'], ['positional'], ['--profile'], ['--profile', '../bad'], ['--profile', 'unknown']]) assert.throws(() => cliOptions(args));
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

test('the first assistant text checkpoint saves and lists a session before the tool turn finishes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-session-first-text-'));
  try {
    const session = await Session.open({ home, model: 'local' });
    const question = { role: 'user' as const, content: 'Fix ö keyboard shortcuts' };
    const tool = { type: 'tool_use' as const, id: 'pending', name: 'read_file', input: { path: 'fixture' } };
    const path = join(home, 'sessions', session.data.id, 'context.json');
    for (const content of [[], [{ type: 'text' as const, text: ' \n ' }], [tool]]) {
      await session.save([question, { role: 'assistant', content }]);
      assert.deepEqual(await readdir(join(home, 'sessions')), []);
    }
    const history = [question, { role: 'assistant' as const, content: [{ type: 'text' as const, text: 'I will inspect the file.' }, tool] }];
    await session.save(history);
    const saved = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(saved.messages, history);
    assert.equal(saved.title, question.content);
    assert.equal((await listSessions(home))[0].id, session.data.id);
    const reopened = await Session.open({ home, model: 'local', id: session.data.id });
    const recovered = recoverHistory(reopened.data.messages);
    assert.match(JSON.stringify(recovered.at(-1)), /outcome is unknown/);
    await reopened.save(recovered);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).messages, recovered);
    await reopened.completeTurn([...recovered, { role: 'assistant', content: 'Done.' }]);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).title, question.content);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('recovery keeps finished results and adds unknown outcomes only for unfinished tools', () => {
  const assistant = { role: 'assistant' as const, content: [
    { type: 'tool_use' as const, id: 'finished', name: 'read_file', input: {} },
    { type: 'tool_use' as const, id: 'unfinished', name: 'read_file', input: {} },
  ] };
  const completed = { type: 'tool_result' as const, tool_use_id: 'finished', content: 'saved result' };
  const history = [assistant, { role: 'user' as const, content: [completed] }];
  const recovered = recoverHistory(history);
  assert.equal(recovered.length, 2);
  const results = recovered[1].content;
  assert.ok(Array.isArray(results));
  assert.equal(results.length, 2);
  assert.deepEqual(results[0], completed);
  assert.match(JSON.stringify(results[1]), /unfinished.*unknown/);
  assert.deepEqual(recoverHistory(recovered), recovered);
  assert.equal(history[1].content.length, 1);
});

test('CLI accepts an initial command and rejects missing or empty prompts', () => {
  for (const flag of ['--command', '-c']) {
    assert.equal(cliOptions([flag, 'Explain this repository']).command, 'Explain this repository');
    for (const args of [[flag], [flag, ''], [flag, '  '], [flag, 'hello', '--list'], [flag, 'hello', '--clean'], [flag, 'hello', '--help']]) assert.throws(() => cliOptions(args));
  }
  assert.equal(cliOptions(['--command=hello']).command, 'hello');
  assert.equal(cliOptions(['-s', '123e4567-e89b-42d3-a456-426614174000', '-c', 'continue']).command, 'continue');
});

test('telemetry reports accept only a UUID and cannot be combined with execution or session mutation', () => {
  const id = '99560fbe-74c4-4f48-a8f6-c3df9f20b5da';
  assert.equal(cliOptions(['--telemetry', id]).telemetry, id);
  for (const args of [['--telemetry', '../secret'], ['--telemetry', id, '--clean'], ['--telemetry', id, '-s', id], ['--telemetry', id, '-c', 'task'], ['--telemetry', id, '--list']]) assert.throws(() => cliOptions(args));
});

test('task state checkpoints are validated, private, and optional for old sessions', async () => {
  const { TaskProgress } = await import('../../../src/features/task/index.ts');
  const home = await mkdtemp(join(tmpdir(), 'harness-task-'));
  try {
    const session = await Session.open({ model: 'fixture', home });
    const task = new TaskProgress({ requiredTargets: ['unit'] }); task.start('Fix fixture'); task.finish();
    session.setTask(task.snapshot!);
    await session.save([{ role: 'user', content: 'Fix fixture' }]);
    assert.deepEqual(await listSessions(home), []);
    await session.save([{ role: 'user', content: 'Fix fixture' }, { role: 'assistant', content: 'Blocked' }]);
    const restored = await Session.open({ id: session.data.id, model: '', home });
    assert.equal(restored.data.task?.state, 'blocked'); assert.equal(restored.data.task?.checks[0].target, 'unit');
    const copy = task.snapshot!; copy.state = 'completed'; assert.equal(session.data.task?.state, 'blocked');
    assert.throws(() => session.setTask({ ...copy, state: 'invalid' } as never));
  } finally { await rm(home, { recursive: true, force: true }); }
});
