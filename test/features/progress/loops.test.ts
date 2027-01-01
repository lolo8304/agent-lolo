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
