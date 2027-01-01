import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { Agent } from '../src/agent.ts';
import { createGuardRailsFeature } from '../src/features/guard-rails/index.ts';
import { defineTool } from '../src/tools/command.ts';
import { z } from 'zod';

const response = (content: unknown[], stop_reason = 'end_turn') => ({ content, stop_reason } as Anthropic.Message);
const noGuidance = { name: 'guidance:agent.md' };

test('small profile reduces definitions and output, keeps guidance, and disables phase overhead by default', async () => {
  const agent = new Agent({ profile: 'local-small', model: 'test', skills: false, features: [noGuidance], createMessage: async request => {
    assert.equal(request.max_tokens, 2048);
    assert.match(JSON.stringify(request.system), /short steps/);
    const names = request.tools!.map(tool => 'name' in tool ? tool.name : '');
    assert.ok(names.includes('bash')); assert.ok(names.includes('read_file'));
    assert.ok(!names.includes('run_phase')); assert.ok(!names.includes('gh_pr_create'));
    return response([{ type: 'text', text: 'done' }]);
  } });
  await agent.runAgent('inspect');
  const override = new Agent({ profile: 'local-small', model: 'test', skills: false, toolGroups: 'all', maxTokens: 300, phases: true, features: [noGuidance], createMessage: async request => {
    assert.equal(request.max_tokens, 300);
    assert.ok(request.tools!.some(tool => 'name' in tool && tool.name === 'run_phase'));
    assert.ok(request.tools!.some(tool => 'name' in tool && tool.name === 'gh_pr_create'));
    return response([{ type: 'text', text: 'done' }]);
  } });
  await override.runAgent('inspect');
});

test('small batches execute one operation and return an error for every skipped call without dropping blocks', async () => {
  let runs = 0, requests = 0;
  const tool = defineTool({ name: 'calculate', description: 'fixture', schema: z.object({}), permission: 'read', run() { runs++; return { result: 5 }; } });
  const agent = new Agent({ profile: 'local-small', model: 'test', skills: false, tools: [tool], features: [noGuidance], createMessage: async request => {
    if (++requests === 1) return response([1, 2].map(id => ({ type: 'tool_use', id: String(id), name: 'calculate', input: {} })), 'tool_use');
    const latest = request.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
    assert.equal(latest[0].is_error, undefined);
    assert.equal(latest[1].is_error, true);
    assert.match(latest[1].content as string, /batch limit/);
    assert.match(JSON.stringify(request.messages), /Execution evidence/);
    assert.match(JSON.stringify(request.messages), /not-executed/);
    return response([{ type: 'text', text: 'done' }]);
  } });
  await agent.runAgent('calculate');
  assert.equal(runs, 1);
  assert.equal((agent.messages[2].content as unknown[]).length, 2);
});

test('selected tools still require consent and profile overrides validate eagerly', async () => {
  let confirmations = 0;
  const tool = defineTool({ name: 'bash', description: 'fixture', schema: z.object({}), run() { assert.fail('Denied operation executed'); } });
  let requests = 0;
  const agent = new Agent({ profile: 'local-small', model: 'test', tools: [tool], skills: false, features: [noGuidance, createGuardRailsFeature({ mode: 'strict', confirm: async () => { confirmations++; return 'deny'; } })], createMessage: async () => ++requests === 1
    ? response([{ type: 'tool_use', id: 'denied', name: 'bash', input: {} }], 'tool_use') : response([{ type: 'text', text: 'denied' }]) });
  await agent.runAgent('run command');
  assert.equal(confirmations, 1);
  for (const options of [{ maxToolCallsPerResponse: 0 }, { maxRepeatedFailures: 0 }, { contextWindow: 1024 }, { maxTokens: NaN }]) assert.throws(() => new Agent({ profile: 'local-small', ...options }));
});

test('all final projections are checked before transport, including custom features and context:none', async () => {
  const agent = new Agent({ profile: 'local-small', model: 'test', skills: false, tools: [], contextStrategy: 'none', features: [noGuidance, { name: 'context:custom', beforeModelRequest: request => ({ ...request, system: 'x'.repeat(90000) }) }], createMessage: async () => assert.fail('Oversized request sent') });
  await assert.rejects(agent.runAgent('task'), /Agent paused/);
  assert.equal(agent.messages.length, 1, 'request-budget pauses retain the task');
});

test('summary and feature model callbacks cannot exceed the reserved response allowance', async () => {
  let requests = 0;
  const agent = new Agent({ profile: 'local-small', model: 'test', skills: false, tools: [], maxTokens: 128, features: [noGuidance, {
    name: 'summary-fixture', async beforeModelRequest(request, callModel) {
      await callModel({ model: request.model, max_tokens: 1024, messages: [{ role: 'user', content: 'summary fixture' }] });
      return request;
    },
  }], createMessage: async request => {
    requests++;
    assert.equal(request.max_tokens, 128);
    return response([{ type: 'text', text: 'done' }]);
  } });
  await agent.runAgent('task');
  assert.equal(requests, 2);
});

test('completion-hook uncertainty stops later batch operations even when the loop observer already ran', async () => {
  let requests = 0, executions = 0;
  const tool = defineTool({ name: 'calculate', description: 'fixture effect', permission: 'read', schema: z.object({}), run() { executions++; return 'ok'; } });
  const agent = new Agent({ profile: 'local-small', model: 'test', skills: false, tools: [tool], maxToolCallsPerResponse: 3, features: [noGuidance, {
    name: 'late-hook', onToolEnd(call) { if (call.id === 'first') throw new Error('Synthetic completion failure'); },
  }], createMessage: async () => ++requests === 1 ? response(['first', 'second'].map(id => ({ type: 'tool_use', id, name: 'calculate', input: {} })), 'tool_use') : response([{ type: 'text', text: 'done' }]) });
  await assert.rejects(agent.runAgent('run fixture'), /outcome is unknown/);
  assert.equal(executions, 1);
  assert.equal(requests, 1);
  assert.equal((agent.messages[2].content as unknown[]).length, 2);
});
