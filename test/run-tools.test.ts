import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { runTools } from '../src/run-tools.ts';
import { defineTool, ToolFactory } from '../src/tools.ts';

const call = (id: string, name = 'example', input: unknown = {}) =>
  ({ type: 'tool_use', id, name, input } as Anthropic.ToolUseBlock);
const example = defineTool({ name: 'example', description: 'test', schema: z.object({}).strict(), run: () => 'ok' });

test('ignores non-tool blocks and returns exactly one ordered result per call, including errors', async () => {
  const result = await runTools([
    { type: 'text', text: 'before', citations: null }, call('a'), call('b', 'missing'), call('c', 'example', { invalid: true }),
  ], { tools: [example] });
  assert.deepEqual(result.map(r => r.tool_use_id), ['a', 'b', 'c']);
  assert.equal(result[0].content, 'ok');
  assert.equal(result[1].is_error, true);
  assert.equal(result[2].is_error, true);
  assert.deepEqual(await runTools([], { tools: [] }), []);
});

test('awaits each command before starting the next', async () => {
  const events: string[] = [];
  const command = defineTool({ name: 'example', description: 'test', schema: z.object({ value: z.string() }), async run({ value }) {
    events.push(`start:${value}`);
    await new Promise(resolve => setImmediate(resolve));
    events.push(`end:${value}`);
  } });
  await runTools([call('a', 'example', { value: 'a' }), call('b', 'example', { value: 'b' })], { tools: new ToolFactory([command]) });
  assert.deepEqual(events, ['start:a', 'end:a', 'start:b', 'end:b']);
});

test('round-limit rejection skips authorization, hooks, and execution', async () => {
  const result = await runTools([call('a')], { tools: [example], executionAllowed: false, features: [{
    name: 'unexpected', authorizeTool() { assert.fail('Must not authorize'); }, onToolStart() { assert.fail('Must not start'); },
  }] });
  assert.equal(result[0].is_error, true);
  assert.match(result[0].content as string, /round limit/);
});

test('hook errors become results and do not prevent remaining calls', async () => {
  for (const thrown of [new Error('failed'), 'failed']) {
    let executed = 0;
    const command = defineTool({ name: 'example', description: 'test', schema: z.object({}), run() { executed++; return 'ok'; } });
    for (const phase of ['authorizeTool', 'onToolStart', 'onToolEnd'] as const) {
      executed = 0;
      const results = await runTools([call('bad'), call('good')], { tools: [command], features: [{
        name: 'failing', [phase](call: { id: string }) { if (call.id === 'bad') throw thrown; return true; },
      }] });
      assert.equal(results.length, 2);
      assert.equal(results[0].is_error, true);
      assert.match(results[0].content as string, /failed/);
      assert.equal(results[1].content, 'ok');
      assert.equal(executed, phase === 'onToolEnd' ? 2 : 1);
    }
  }
});
