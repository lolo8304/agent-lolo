import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLoopFeature } from '../../../src/features/progress/loops.ts';
import { AgentHarness } from '../../../src/harness.ts';
import { defineTool } from '../../../src/tools/command.ts';
import { z } from 'zod';
import type Anthropic from '@anthropic-ai/sdk';

test('repeated failures stop remaining calls, retain complete blocks and reset only on a manual turn', async () => {
  let executions = 0, requests = 0;
  const feature = createLoopFeature(2);
  const tool = defineTool({ name: 'fail', schema: z.object({}), description: 'Synthetic failure', run() { executions++; throw new Error('failure'); } });
  const harness = new AgentHarness({ model: 'test', tools: [tool], features: [feature], createMessage: async () => {
    requests++;
    return { content: [0, 1, 2].map(index => ({ type: 'tool_use', id: `${requests}-${index}`, name: 'fail', input: {} })), stop_reason: 'tool_use' } as Anthropic.Message;
  } });
  await assert.rejects(harness.run('try'), /repeated tool failure limit/);
  assert.equal(executions, 2);
  assert.equal(requests, 1);
  const results = harness.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
  assert.equal(results.length, 3);
  assert.ok(results.every(result => result.is_error));
  assert.match(results[2].content as string, /limit reached/);
  await assert.rejects(harness.run('try a new approach'), /repeated tool failure limit/);
  assert.equal(executions, 4);
  assert.equal(feature.fork!('phase').pauseReason!(), undefined);
});

test('canonical argument order and timeout changes do not bypass counting; success clears a failure', async () => {
  const feature = createLoopFeature(2);
  const call = (input: unknown) => ({ id: 'x', name: 'bash', input });
  const failed = { type: 'tool_result' as const, tool_use_id: 'x', is_error: true, content: 'denied by guard rails' };
  await feature.onToolEnd!(call({ command: 'check', cwd: '/fixture', timeoutMs: 1 }), failed);
  await feature.onToolEnd!(call({ cwd: '/fixture', timeoutMs: 2, command: 'check' }), { ...failed, is_error: false });
  await feature.onToolEnd!(call({ command: 'check', cwd: '/fixture' }), failed);
  assert.equal(feature.pauseReason!(), undefined);
  await feature.onToolEnd!(call({ cwd: '/fixture', command: 'check', timeoutMs: 3 }), failed);
  assert.match(feature.pauseReason!()!, /limit/);
  await feature.onTurnStart!('new', []);
  for (let index = 0; index < 70; index++) await feature.onToolEnd!(call({ nested: [index, { a: 1 }] }), failed);
  assert.equal(feature.pauseReason!(), undefined);
  assert.throws(() => createLoopFeature(0), /positive/);
});

test('an unknown side-effect outcome pauses immediately instead of allowing model-driven repetition', async () => {
  const feature = createLoopFeature(3);
  await feature.onToolEnd!({ id: 'lost', name: 'write_file', input: {} }, { type: 'tool_result', tool_use_id: 'lost', content: 'Tool completion hook failed (tool may already have executed)', is_error: true });
  assert.match(feature.pauseReason!()!, /outcome is unknown/);
});

test('equivalent npm test spellings and default working directories share a failure counter', async () => {
  const feature = createLoopFeature(2);
  const result = { type: 'tool_result' as const, tool_use_id: 'check', is_error: true, content: 'fixture test failure' };
  await feature.onToolEnd!({ id: 'one', name: 'bash', input: { command: 'npm test' } }, result);
  await feature.onToolEnd!({ id: 'two', name: 'bash', input: { command: ' npm run test ', cwd: '.', timeoutMs: 2000 } }, result);
  assert.match(feature.pauseReason!()!, /limit reached/);
});

test('changing presentation descriptions cannot evade the repeated-failure limit', async () => {
  const feature = createLoopFeature(2);
  const failed = { type: 'tool_result' as const, tool_use_id: 'check', is_error: true, content: 'fixture failure' };
  for (const task_description of ['Running the checks', 'Checking the repair']) {
    await feature.onToolEnd!({ id: task_description, name: 'bash', input: { command: 'npm test', task_description } }, failed);
  }
  assert.match(feature.pauseReason!()!, /repeated tool failure limit/);
});

test('successful edits and changing verification targets cannot renew the repair allowance', async () => {
  const feature = createLoopFeature(3);
  for (const [index, repair] of ['edit_file', 'bash', 'write_file'].entries()) {
    await feature.onToolEnd!({ id: `repair-${index}`, name: repair, input: { path: 'fixture.ts', command: 'python3 fix.py' } },
      { type: 'tool_result', tool_use_id: `repair-${index}`, content: 'changed' });
    await feature.onToolEnd!({ id: `check-${index}`, name: 'run_check', input: { target: `renamed-${index}`, executable: 'npm', args: ['test'] } },
      { type: 'tool_result', tool_use_id: `check-${index}`, is_error: true, content: JSON.stringify({ target: `renamed-${index}`, status: 'failed', exitCode: 1, stdout: 'FAIL', stderr: '' }) });
  }
  assert.match(feature.pauseReason!()!, /repair attempt limit/);
  await feature.onTurnStart!('new approach', []);
  assert.equal(feature.pauseReason!(), undefined);
});

test('legacy npm test variants share the repair cap despite successful interleaved operations', async () => {
  const feature = createLoopFeature(3);
  for (const [index, command] of ['npm test', 'cd /fixture && npm test 2>&1 | head -50', 'npm run test -- --verbose'].entries()) {
    await feature.onToolEnd!({ id: `read-${index}`, name: 'read_file', input: { path: 'fixture.ts' } }, { type: 'tool_result', tool_use_id: `read-${index}`, content: 'source' });
    await feature.onToolEnd!({ id: `run-${index}`, name: 'bash', input: { command } }, { type: 'tool_result', tool_use_id: `run-${index}`, is_error: true, content: '{"exitCode":1,"stdout":"FAIL","stderr":""}' });
  }
  assert.match(feature.pauseReason!()!, /repair attempt limit/);
});

test('denied and unexecuted checks do not consume repair attempts', async () => {
  const feature = createLoopFeature(2);
  for (const content of ['Tool execution denied by guard rails. Do not retry without user permission.', 'Tool batch limit reached before tool execution.']) {
    for (let index = 0; index < 3; index++) await feature.onToolEnd!({ id: 'x', name: 'run_check', input: {} }, { type: 'tool_result', tool_use_id: 'x', is_error: true, content });
  }
  assert.equal(feature.pauseReason!(), undefined);
});

test('switching languages or changing source cannot bypass the failed-script allowance', async () => {
  const feature = createLoopFeature(3);
  for (const [index, name] of ['run_python', 'run_javascript', 'run_python'].entries()) {
    await feature.onToolEnd!({ id: String(index), name, input: { code: `invalid ${index}` } }, { type: 'tool_result', tool_use_id: String(index), is_error: true, content: '{"status":"failed","stage":"syntax","exitCode":1}' });
  }
  assert.match(feature.pauseReason!()!, /repair attempt limit/);
});
