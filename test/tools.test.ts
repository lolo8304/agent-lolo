import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { defineTool, runTool } from '../src/tools.ts';

test('serializes string and undefined outputs and catches serialization failures', async () => {
  const circular: { self?: unknown } = {};
  circular.self = circular;
  for (const [output, expected, isError] of [['plain', 'plain', false], [undefined, 'null', false], [circular, undefined, true]] as const) {
    const tool = defineTool({
  name: 'example',
  description: 'Example',
  schema: z.object({}),
  run: () => output,
});
    const result = await runTool({ id: 'x', name: 'example', input: {} }, [tool]);
    assert.equal(Boolean(result.is_error), isError);
    if (expected) assert.equal(result.content, expected);
  }
});

test('reports non-Error thrown values', async () => {
  const tool = defineTool({
  name: 'example',
  description: 'Example',
  schema: z.object({}),
  run: () => { throw 'failed'; },
});
  const result = await runTool({ id: 'x', name: 'example', input: {} }, [tool]);
  assert.match(String(result.content), /^failed.*may already have executed/);
  assert.equal(result.is_error, true);
});

test('preserves JSON error results while reporting uncertain side effects', async () => {
  const tool = defineTool({ name: 'example', description: 'fixture', schema: z.object({}), permission: 'write',
    run: () => { throw new Error(JSON.stringify({ exitCode: 7, stderr: 'synthetic', harnessExecutionWarning: 'existing' })); } });
  const result = await runTool({ id: 'x', name: 'example', input: {} }, [tool]);
  assert.equal(result.is_error, true);
  const content = JSON.parse(String(result.content));
  assert.equal(content.exitCode, 7);
  assert.equal(content.stderr, 'synthetic');
  assert.equal(content.harnessExecutionWarning, 'existing');
  assert.match(content.harnessExecutionWarning2, /may already have executed/);
});
