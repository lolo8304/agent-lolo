import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { defineTool } from '../src/tools.ts';
import { runTools } from '../src/run-tools.ts';
import { createGuardRailsFeature } from '../src/features/guard-rails/index.ts';

test('denied mutations do not run and an approval is tied to the exact input', async () => {
  const applied: string[] = [];
  let prompts = 0;
  const tool = defineTool({ name: 'synthetic_mutation', description: 'Change a synthetic record.', permission: 'write',
    schema: z.object({ target: z.string() }).strict(), run: ({ target }) => { applied.push(target); return 'ok'; } });
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => ++prompts === 1 ? 'always' : 'deny' });
  const call = (id: string, target: string) => ({ type: 'tool_use', id, name: 'synthetic_mutation', input: { target } } as Anthropic.ToolUseBlock);
  const results = await runTools([call('1', 'a'), call('2', 'a'), call('3', 'b')], { tools: [tool], features: [feature] });
  assert.deepEqual(applied, ['a', 'a']);
  assert.equal(prompts, 2);
  assert.equal(results[2].is_error, true);
  assert.match(String(results[2].content), /denied/i);
});
