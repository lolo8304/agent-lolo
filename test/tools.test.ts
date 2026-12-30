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
  assert.equal(result.content, 'failed');
  assert.equal(result.is_error, true);
});
