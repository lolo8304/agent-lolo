import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { AgentHarness } from '../../../src/harness.ts';
import { defineTool } from '../../../src/tools.ts';

const response = (content: unknown[]) => ({ content, stop_reason: 'end_turn' } as Anthropic.Message);
const call = (name: string, id: string, input: unknown = {}) => ({ type: 'tool_use', name, id, input });
const check = (id: string, target = 'unit', args = ['test']) => call('run_check', id, { executable: 'npm', args, target });
const text = (value = 'All tests pass.') => response([{ type: 'text', text: value }]);
const scriptResult = (passed: boolean) => ({ status: passed ? 'passed' : 'failed', exitCode: passed ? 0 : 1, signal: null, stdout: passed ? 'PASS unit tests' : '', stderr: passed ? '' : 'AssertionError: ball did not move' });
const checkTool = (run: () => unknown) => defineTool({ name: 'run_check', permission: 'execute', description: 'fixture check', schema: z.object({ executable: z.string(), args: z.array(z.string()), target: z.string() }), run });
const editTool = defineTool({ name: 'edit_file', permission: 'write', description: 'fixture edit', schema: z.object({}), run: () => 'changed' });

test('a successful edit cannot erase a failed check or let the final answer claim a pass', async () => {
  let requests = 0; const output: string[] = [];
  const harness = new AgentHarness({ model: 'test', task: { mode: 'change' }, tools: [checkTool(() => { throw new Error(JSON.stringify(scriptResult(false))); }), editTool],
    onText: value => output.push(value), createMessage: async () => ++requests === 1 ? response([check('fail')]) : requests === 2 ? response([call('edit_file', 'edit')]) : text(),
  });
  const result = await harness.run('Fix the game tests');
  assert.equal(harness.task?.state, 'blocked');
  assert.equal(harness.task?.verification, 'failed');
  assert.match(harness.task?.blocker?.nextAction ?? '', /rerun/i);
  assert.match(JSON.stringify(result.content), /blocked/i);
  assert.doesNotMatch(output.join(''), /All tests pass/);
  assert.match(JSON.stringify(harness.messages.at(-1)), /All tests pass/);
  assert.equal(requests, 3);
});

test('a reproduced failure followed by a repair and the same fresh passing check can complete', async () => {
  let requests = 0, checks = 0; const states: string[] = [];
  const harness = new AgentHarness({ model: 'test', task: { mode: 'change', requiredTargets: ['unit'] }, tools: [checkTool(() => {
    if (++checks === 1) throw new Error(JSON.stringify(scriptResult(false))); return scriptResult(true);
  }), editTool], onTaskStateChange: task => { states.push(task.state); },
  createMessage: async () => ++requests === 1 ? response([check('fail')]) : requests === 2 ? response([call('edit_file', 'edit')]) : requests === 3 ? response([check('pass')]) : text(),
  });
  await harness.run('Repair the game');
  assert.equal(harness.task?.state, 'completed');
  assert.equal(harness.task?.verification, 'checks_passed');
  assert.ok(states.includes('reproducing')); assert.ok(states.includes('repairing')); assert.ok(states.includes('verifying')); assert.ok(states.includes('ready'));
  assert.equal(checks, 2);
});

test('a new edit invalidates a passing check and a renamed or weakened command cannot clear a failure', async () => {
  for (const kind of ['stale', 'renamed', 'changed-command'] as const) {
    let requests = 0;
    const harness = new AgentHarness({ model: 'test', task: { mode: 'change' }, tools: [checkTool(() => {
      if (kind !== 'stale' && requests === 1) throw new Error(JSON.stringify(scriptResult(false))); return scriptResult(true);
    }), editTool], createMessage: async () => {
      if (++requests === 1) return response([check('first')]);
      if (requests === 2) return response([kind === 'stale' ? call('edit_file', 'edit') : check('second', kind === 'renamed' ? 'different' : 'unit', kind === 'changed-command' ? ['run', 'echo'] : ['test'])]);
      return text();
    } });
    await harness.run('Repair'); assert.equal(harness.task?.state, 'blocked');
    assert.equal(harness.task?.verification, kind === 'stale' ? 'stale' : 'failed');
  }
});

test('missing required checks produce a concrete blocker rather than accepting completion', async () => {
  let requests = 0;
  const harness = new AgentHarness({ model: 'test', task: { mode: 'verify', requiredTargets: ['unit', 'types'] }, tools: [checkTool(() => scriptResult(true))],
    createMessage: async () => ++requests === 1 ? response([check('unit')]) : text(),
  });
  await harness.run('Verify');
  assert.equal(harness.task?.state, 'blocked');
  assert.match(harness.task?.blocker?.detail ?? '', /types/);
});

test('trusted postconditions lead to a tool-free final response and verified completion', async () => {
  let requests = 0, checks = 0;
  const harness = new AgentHarness({ model: 'test', task: { mode: 'verify' }, tools: [checkTool(() => { checks++; return scriptResult(true); })],
    workflow: { verify: () => checks === 1 }, createMessage: async request => {
      if (++requests === 1) return response([check('one')]);
      assert.equal(request.tools, undefined); return text('Verified.');
    },
  });
  await harness.run('Verify');
  assert.equal(harness.task?.state, 'verified'); assert.equal(harness.task?.verification, 'contract');
  assert.equal(requests, 2); assert.equal(checks, 1);
});

test('ordinary explanations need no execution, while analysis scope blocks write proposals before approval', async () => {
  const ordinary = new AgentHarness({ model: 'test', task: {}, tools: [], createMessage: async () => text('Explanation.') });
  await ordinary.run('Explain'); assert.equal(ordinary.task?.state, 'completed'); assert.equal(ordinary.task?.verification, 'not_required');
  let requests = 0, approvals = 0, writes = 0;
  const write = defineTool({ name: 'write_file', description: 'fixture', permission: 'write', schema: z.object({}), run() { writes++; } });
  const analysis = new AgentHarness({ model: 'test', task: { mode: 'analysis' }, tools: [write], features: [{ name: 'consent', authorizeTool: async () => { approvals++; return true; } }],
    createMessage: async request => { assert.ok(!request.tools?.some(tool => 'name' in tool && tool.name === 'write_file')); return ++requests === 1 ? response([call('write_file', 'denied')]) : text('Done'); },
  });
  await analysis.run('Analyze only'); assert.equal(writes, 0); assert.equal(approvals, 0); assert.equal(analysis.task?.state, 'blocked');
  const result = analysis.messages[2].content as Anthropic.ToolResultBlockParam[];
  assert.equal(result.length, 1); assert.equal(result[0].is_error, true);
});

test('limits produce a terminal task blocker without another model request and later turns start fresh', async () => {
  let requests = 0;
  const harness = new AgentHarness({ model: 'test', task: {}, tools: [editTool], maxSteps: 1,
    createMessage: async () => ++requests === 1 ? response([call('edit_file', 'pending')]) : text('Explained'),
  });
  await assert.rejects(harness.run('work'), /model step limit/);
  assert.equal(harness.task?.state, 'blocked'); assert.equal(harness.task?.blocker?.code, 'budget'); assert.equal(requests, 1);
  await harness.run('new explanation'); assert.equal(harness.task?.state, 'completed');
});
