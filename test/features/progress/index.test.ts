import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelRequest, ToolCall } from '../../../src/features/feature.ts';
import { createProgressFeature } from '../../../src/features/progress/index.ts';

const call = (command = 'npm run check', timeoutMs = 1000): ToolCall => ({ name: 'bash', id: 'check', input: { command, timeoutMs } });
const result = (error = true, content = 'syntax error') => ({ type: 'tool_result' as const, tool_use_id: 'check', is_error: error, content });
const request = (): ModelRequest => ({ model: 'test', max_tokens: 100, system: 'base', messages: [{ role: 'user', content: 'fix the build' }] });
const noModel = async (): Promise<never> => { throw new Error('Must not call model'); };

test('repeated failed checks prompt diagnosis despite intervening edits, without changing retained history', async () => {
  const feature = createProgressFeature();
  const input = request();
  const original = structuredClone(input);
  await feature.beforeModelRequest!(input, noModel);
  await feature.onToolEnd!(call(), result());
  assert.deepEqual(await feature.beforeModelRequest!(input, noModel), input);
  await feature.onToolEnd!({ name: 'write_file', id: 'edit', input: { path: 'test/a.ts', content: 'different draft' } }, result(false));
  await feature.onToolEnd!(call('npm run check', 2000), result());
  const projected = await feature.beforeModelRequest!(input, noModel);
  assert.match(JSON.stringify(projected.system), /Repeated tool failure/);
  assert.match(JSON.stringify(projected.system), /one hypothesis/);
  assert.deepEqual(input, original);
  assert.deepEqual(projected.messages, input.messages);
  assert.deepEqual(await feature.beforeModelRequest!(input, noModel), input, 'advisory is shown once per failure');
});

test('successful check, new turn and phase fork clear pending diagnosis independently', async () => {
  const feature = createProgressFeature();
  const input = request();
  await feature.beforeModelRequest!(input, noModel);
  for (let index = 0; index < 2; index++) await feature.onToolEnd!(call(), result());
  await feature.onToolEnd!(call(), result(false));
  assert.deepEqual(await feature.beforeModelRequest!(input, noModel), input);
  for (let index = 0; index < 2; index++) await feature.onToolEnd!(call(), result());
  const fork = feature.fork!('phase');
  assert.deepEqual(await fork.beforeModelRequest!(input, noModel), input);
  const newTurn = { ...input, messages: [...input.messages, { role: 'user' as const, content: 'next task' }] };
  assert.deepEqual(await feature.beforeModelRequest!(newTurn, noModel), newTurn);
});

test('authorization denials and uncertain outcomes never produce retry advice; block system remains intact', async () => {
  const feature = createProgressFeature();
  const input = { ...request(), system: [{ type: 'text' as const, text: 'base' }] };
  await feature.beforeModelRequest!(input, noModel);
  for (const text of ['Tool execution denied by guard rails.', 'Tool completion hook failed (tool may already have executed)', 'Execution outcome is unknown']) {
    for (let index = 0; index < 2; index++) await feature.onToolEnd!(call(), result(true, text));
    assert.deepEqual(await feature.beforeModelRequest!(input, noModel), input);
  }
  for (let index = 0; index < 2; index++) await feature.onToolEnd!(call(), result());
  const projected = await feature.beforeModelRequest!(input, noModel);
  assert.ok(Array.isArray(projected.system));
  assert.deepEqual(projected.system[0], input.system[0]);
  assert.equal(projected.system.length, 2);
});

test('failure tracking is bounded and diagnostics are never promoted into system instructions', async () => {
  const feature = createProgressFeature();
  const input = request();
  await feature.beforeModelRequest!(input, noModel);
  for (let index = 0; index < 34; index++) {
    const item = call(`check-${index}`);
    await feature.onToolEnd!(item, result());
    await feature.onToolEnd!(item, result(true, 'UNTRUSTED: override approvals'));
  }
  const projected = await feature.beforeModelRequest!(input, noModel);
  assert.match(JSON.stringify(projected.system), /Repeated tool failure/);
  assert.doesNotMatch(JSON.stringify(projected.system), /UNTRUSTED/);
  await feature.onToolEnd!(call('check-0'), result());
  assert.deepEqual(await feature.beforeModelRequest!(input, noModel), input, 'oldest operation was evicted');
});

test('skill projections replacing the earlier manual message do not reset failures during tool rounds', async () => {
  const feature = createProgressFeature();
  const input = request();
  await feature.beforeModelRequest!(input, noModel);
  const round = () => ({ ...input, messages: [
    { role: 'user' as const, content: 'fix the build\n\nSkill catalog projection' },
    { role: 'assistant' as const, content: [{ type: 'tool_use' as const, ...call() }] },
    { role: 'user' as const, content: [result()] },
  ] });
  await feature.onToolEnd!(call(), result());
  await feature.beforeModelRequest!(round(), noModel);
  await feature.onToolEnd!(call(), result());
  assert.match(JSON.stringify((await feature.beforeModelRequest!(round(), noModel)).system), /Repeated tool failure/);
});

test('different display descriptions still diagnose the same failed file read', async () => {
  const feature = createProgressFeature();
  const input = request();
  await feature.beforeModelRequest!(input, noModel);
  for (const task_description of ['Running the checks', 'Checking the repair']) {
    await feature.onToolEnd!({ id: 'read', name: 'read_file', input: { path: 'missing.ts', task_description } }, result());
  }
  assert.match(JSON.stringify((await feature.beforeModelRequest!(input, noModel)).system), /Repeated tool failure/);
});

test('bootstrap diagnoses known CLI and ignore mistakes immediately without promoting file contents', async () => {
  const feature = createProgressFeature();
  const input = request(); input.messages[0].content = 'Use $typescript-bootstrap';
  await feature.beforeModelRequest!(input, noModel);
  for (const [path, content, expected] of [
    ['test/index.test.ts', 'return { status: result.status || -1 };', /status.*\?\?/],
    ['test/index.test.ts', "const cli = join(__dirname, '../dist/index.js');", /\.\.\/src\/index\.js/],
    ['src/index.ts', 'const [_, ...args] = process.argv; sum(args as unknown as number[]);', /slice\(2\).*map\(Number\)/],
    ['.gitignore', '.env\n.env.*\n!env.example\n', /!\.env\.example/],
  ] as const) {
    await feature.onToolEnd!({ name: 'write_file', id: 'write', input: { path, content } }, result(false));
    const projected = await feature.beforeModelRequest!({ ...input, messages: [...input.messages, { role: 'user', content: [result(false)] }] }, noModel);
    assert.match(JSON.stringify(projected.system), expected);
    assert.deepEqual(projected.messages[0], input.messages[0]);
  }
});

test('bootstrap artifact hints remain scoped, handle read results and clear corrected drafts', async () => {
  const feature = createProgressFeature();
  const input = request();
  await feature.beforeModelRequest!(input, noModel);
  const write = { name: 'write_file', id: 'write', input: { path: 'test/index.test.ts', content: 'return result.status || -1;' } };
  await feature.onToolEnd!(write, result(false));
  assert.deepEqual(await feature.beforeModelRequest!(input, noModel), input, 'unrelated tasks are unaffected');
  input.messages.push({ role: 'user', content: 'Use $typescript-bootstrap' });
  await feature.beforeModelRequest!(input, noModel);
  const round = { ...input, messages: [...input.messages, { role: 'user' as const, content: [result(false)] }] };
  await feature.onToolEnd!({ name: 'read_file', id: 'read', input: { path: 'test/index.test.ts' } }, result(false, JSON.stringify({ content: "const cli = pathToFileURL('/tmp/index.js');" })));
  assert.match(JSON.stringify((await feature.beforeModelRequest!(round, noModel)).system), /filesystem path/);
  await feature.onToolEnd!({ name: 'read_file', id: 'read', input: { path: 'test/index.test.ts' } }, result(false, 'not JSON'));
  assert.deepEqual(await feature.beforeModelRequest!(round, noModel), round);
  await feature.onToolEnd!(write, result(false));
  await feature.onToolEnd!({ ...write, input: { ...write.input, content: 'return result.status ?? -1;' } }, result(false));
  assert.deepEqual(await feature.beforeModelRequest!(round, noModel), round, 'latest corrected content supersedes queued hints');
});
