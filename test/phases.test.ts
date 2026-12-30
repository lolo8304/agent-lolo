import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { Agent } from '../src/agent.ts';
import { createGuardRailsFeature } from '../src/features/guard-rails/index.ts';

const response = (content: unknown[], stop_reason = 'end_turn') => ({ content, stop_reason, usage: { input_tokens: 5, output_tokens: 2 } } as Anthropic.Message);
const phaseCall = (id: string, brief: string) => ({ type: 'tool_use', id, name: 'run_phase', input: { name: id, brief } });

test('lead delegates to isolated conversations and receives only short notes', async () => {
  let leadCalls = 0;
  const workerRequests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const scopes: string[] = [];
  const agent = new Agent({ phases: true, model: 'test', tools: [], features: [
    createGuardRailsFeature({ mode: 'off', confirm: async () => assert.fail('No prompt expected') }),
    { name: 'observe', onPhaseStart(name) { scopes.push(`start:${name}`); }, onPhaseEnd(name) { scopes.push(`end:${name}`); } },
  ], createMessage: async request => {
    if ((request.system as string).includes('You are doing one phase')) {
      workerRequests.push(structuredClone(request));
      assert.equal(request.messages.length, 1);
      assert.ok(!request.tools?.some(tool => 'name' in tool && tool.name === 'run_phase'));
      assert.doesNotMatch(JSON.stringify(request.messages), /LEAD_SECRET/);
      return response([{ type: 'text', text: `Verified ${request.messages[0].content}. Nothing left.` }]);
    }
    leadCalls++;
    if (leadCalls === 1) return response([phaseCall('first', 'Inspect package.json')], 'tool_use');
    if (leadCalls === 2) {
      const results = request.messages[2].content as Anthropic.ToolResultBlockParam[];
      assert.match(results[0].content as string, /Verified Inspect package.json/);
      return response([phaseCall('second', 'Inspect package-lock.json')], 'tool_use');
    }
    return response([{ type: 'text', text: 'Both checks verified.' }]);
  } });
  await agent.runAgent('LEAD_SECRET: inspect two files using phases');
  assert.equal(workerRequests.length, 2);
  assert.deepEqual(scopes, ['start:first', 'end:first', 'start:second', 'end:second']);
  assert.equal(agent.messages.length, 6);
  assert.doesNotMatch(JSON.stringify(workerRequests[1].messages), /Inspect package.json/);
});

test('strict guard rails apply to both delegation and tools inside a phase', async () => {
  const prompts: string[] = [];
  let leadCalls = 0;
  let workerCalls = 0;
  const agent = new Agent({ phases: true, model: 'test', features: [createGuardRailsFeature({ mode: 'strict', confirm: async call => {
    prompts.push(call.name);
    return call.name === 'run_phase' ? 'once' : 'deny';
  } })], createMessage: async request => {
    if ((request.system as string).includes('You are doing one phase')) {
      if (++workerCalls === 1) return response([{ type: 'tool_use', id: 'blocked', name: 'bash', input: { command: 'exit 99' } }], 'tool_use');
      const result = (request.messages[2].content as Anthropic.ToolResultBlockParam[])[0];
      assert.equal(result.is_error, true);
      assert.match(result.content as string, /denied/);
      return response([{ type: 'text', text: 'Blocked: shell denied. No changes made.' }]);
    }
    return ++leadCalls === 1 ? response([phaseCall('check', 'Run a shell command')], 'tool_use') : response([]);
  } });
  await agent.runAgent('Use a phase');
  assert.deepEqual(prompts, ['run_phase', 'bash']);
});

test('phase model calls consume the shared task budget and later sibling phases do not start', async () => {
  let modelCalls = 0;
  const agent = new Agent({ phases: true, model: 'test', tools: [], contextStrategy: 'none', maxSteps: 2, features: [createGuardRailsFeature({ mode: 'off', confirm: async () => true })], createMessage: async request => {
    modelCalls++;
    return (request.system as string).includes('You are doing one phase')
      ? response([{ type: 'text', text: 'First phase complete.' }])
      : response([phaseCall('first', 'first'), phaseCall('second', 'second')], 'tool_use');
  } });
  await assert.rejects(agent.runAgent('Two phases'), /Agent paused: model step limit/);
  assert.equal(modelCalls, 2);
  const results = agent.messages[2].content as Anthropic.ToolResultBlockParam[];
  assert.match(results[0].content as string, /First phase complete/);
  assert.equal(results[1].is_error, true);
  assert.match(results[1].content as string, /step limit/);
});

test('phase token budgets are charged to the lead, and invalid phase limits fail early', async () => {
  assert.throws(() => new Agent({ phaseMaxSteps: 0 }), /Phase step and token limits/);
  let calls = 0;
  const agent = new Agent({ phases: true, model: 'test', tools: [], maxTaskTokens: 10, features: [createGuardRailsFeature({ mode: 'off', confirm: async () => true })], createMessage: async request => {
    calls++;
    return (request.system as string).includes('You are doing one phase')
      ? response([{ type: 'text', text: 'Done.' }])
      : response([phaseCall('first', 'first')], 'tool_use');
  } });
  await assert.rejects(agent.runAgent('one phase'), /Agent paused: task token limit/);
  assert.equal(calls, 2);
  assert.equal((agent.messages[2].content as Anthropic.ToolResultBlockParam[])[0].is_error, true);
});

test('phase workers inherit the tool round limit and report a pause instead of a completion note', async () => {
  let workerCalls = 0;
  let leadCalls = 0;
  const agent = new Agent({ model: 'test', phases: true, contextStrategy: 'none', maxToolRounds: 1,
    features: [createGuardRailsFeature({ mode: 'off', confirm: async () => true })],
    createMessage: async request => {
      if ((request.system as string).includes('You are doing one phase')) {
        workerCalls++;
        return response([{ type: 'tool_use', id: 'worker-calc', name: 'calculate', input: { operation: 'add', a: 1, b: 2 } }], 'tool_use');
      }
      leadCalls++;
      return response([phaseCall('bounded', 'Calculate')], 'tool_use');
    },
  });
  await assert.rejects(agent.runAgent('Use a phase'), /Agent paused: tool round limit reached \(1\)/);
  assert.equal(workerCalls, 1);
  assert.equal(leadCalls, 1);
  const results = agent.messages[2].content as Anthropic.ToolResultBlockParam[];
  assert.equal(results[0].is_error, true);
  assert.match(results[0].content as string, /Agent paused: tool round limit/);
});
