import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunPhaseTool } from '../../../src/tools/orchestration/run-phase.ts';
import { budget } from '../../../src/features/guard-rails/budget.ts';

const input = { name: 'test', brief: 'Read package.json and report the line count.' };

test('limits phases per task and starts a fresh allowance for a new task', async () => {
  const tool = createRunPhaseTool({ maxPhases: 1, runPhase: async (name, brief) => `${name}: ${brief}` });
  assert.match(tool.definition.description!, /fresh agent/);
  const context = { budget: budget() };
  assert.match(await tool.run(input, context) as string, /package.json/);
  await assert.rejects(tool.run(input, context), /Phase limit/);
  await tool.run(input, { budget: budget() });
  await assert.rejects(tool.run(input), /active harness task/);
  assert.throws(() => createRunPhaseTool({ maxPhases: 0, runPhase: async () => '' }), /maxPhases/);
});

test('propagates worker failures without inventing successful notes', async () => {
  const tool = createRunPhaseTool({ runPhase: async () => { throw new Error('worker failed'); } });
  await assert.rejects(tool.run(input, { budget: budget() }), /worker failed/);
});
