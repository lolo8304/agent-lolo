import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { AgentHarness } from '../../../src/harness.ts';
import { defineTool } from '../../../src/tools/command.ts';
import { Agent } from '../../../src/agent.ts';
import { createGuardRailsFeature } from '../../../src/features/guard-rails/index.ts';
import { verifyWorkflow } from '../../../src/features/workflow/index.ts';

const previousHome = process.env.HARNESS_HOME;
let home: string;
before(async () => { home = await mkdtemp(join(tmpdir(), 'harness-workflow-test-home-')); process.env.HARNESS_HOME = home; });
after(async () => {
  if (previousHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

const reply = (content: unknown[], stop_reason = 'end_turn', usage?: { input_tokens: number; output_tokens: number }) => ({ content, stop_reason, usage } as Anthropic.Message);
const call = (id: string) => ({ type: 'tool_use' as const, id, name: 'calculate', input: {} });
const done = () => reply([{ type: 'text', text: 'Verified result: 5.' }]);
const successfulResults = (messages: readonly Anthropic.MessageParam[]) => messages.flatMap(message => message.role === 'user' && Array.isArray(message.content)
  ? message.content.filter(block => block.type === 'tool_result' && !block.is_error) : []);

test('trusted completion starts a tool-free final request only after the entire batch is checkpointed', async () => {
  let executions = 0, requests = 0, checkpointed = 0;
  const tool = defineTool({ name: 'calculate', description: 'Synthetic operation', schema: z.object({}), run() { executions++; return { result: 5 }; } });
  const harness = new AgentHarness({ model: 'test', tools: [tool], workflow: {
    verify({ messages, turnStart, prompt }) {
      assert.equal(prompt, 'verify two operations');
      const results = successfulResults(messages.slice(turnStart));
      assert.equal(checkpointed, results.length);
      return results.length === 2;
    },
  }, onHistoryChange: async messages => { checkpointed = successfulResults(messages).length; }, createMessage: async request => {
    if (++requests === 1) {
      assert.equal(request.tools!.length, 1);
      return reply([call('first'), call('second')], 'tool_use');
    }
    assert.equal(request.tools, undefined);
    assert.deepEqual(request.messages[1].content, [call('first'), call('second')]);
    assert.equal((request.messages[2].content as unknown[]).length, 2);
    return done();
  } });
  await harness.run('verify two operations');
  assert.equal(executions, 2);
  assert.equal(requests, 2);
});

test('unexpected final tool calls never execute and retain one checkpointed error per call', async () => {
  let executions = 0, requests = 0;
  const checkpoints: Anthropic.MessageParam[][] = [];
  const tool = defineTool({ name: 'calculate', description: 'Synthetic effect', schema: z.object({}), run() { executions++; return 5; } });
  const harness = new AgentHarness({ model: 'test', tools: [tool], workflow: {
    verify: ({ messages, turnStart }) => successfulResults(messages.slice(turnStart)).length === 1,
  }, onHistoryChange: async messages => { checkpoints.push(structuredClone([...messages])); }, createMessage: async () => {
    if (++requests === 1) return reply([call('needed')], 'tool_use');
    if (requests === 2) return reply([{ type: 'text', text: 'extra' }, call('redundant'), call('extra')], 'tool_use');
    assert.fail('A rejected final response must not be retried');
  } });
  await assert.rejects(harness.run('one operation'), /workflow.*tool/i);
  assert.equal(executions, 1);
  assert.equal(requests, 2);
  const results = harness.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
  assert.deepEqual(results.map(result => [result.tool_use_id, result.is_error]), [['redundant', true], ['extra', true]]);
  assert.ok(checkpoints.some(snapshot => (snapshot.at(-1)?.content as unknown[]).length === 1 && snapshot.length === 5));
  assert.equal((harness.messages[3].content as unknown[]).length, 3);
});

test('a final answer before trusted postconditions pass is an incomplete workflow', async () => {
  const harness = new AgentHarness({ model: 'test', tools: [], workflow: { verify: () => false }, createMessage: async () => done() });
  await assert.rejects(harness.run('unfinished work'), /workflow.*incomplete/i);
  assert.equal(harness.messages.length, 2);
});

test('failed operations cannot trigger completion even if a later check would return true', async () => {
  let checks = 0, requests = 0;
  const tool = defineTool({ name: 'calculate', description: 'Synthetic failure', schema: z.object({}), run() { throw new Error('failed operation'); } });
  const harness = new AgentHarness({ model: 'test', tools: [tool], workflow: { verify: () => ++checks > 1 }, createMessage: async request => {
    assert.ok(request.tools?.length);
    return ++requests === 1 ? reply([call('failed')], 'tool_use') : done();
  } });
  await assert.rejects(harness.run('verify'), /workflow.*incomplete/i);
  assert.equal(checks, 1);
});

test('new manual turns reset the final phase and verifiers cannot mutate retained history', async () => {
  let requests = 0;
  const tool = defineTool({ name: 'calculate', description: 'Fixture', schema: z.object({}), run: () => 5 });
  const harness = new AgentHarness({ model: 'test', tools: [tool], workflow: {
    verify({ messages, turnStart }) {
      const complete = successfulResults(messages.slice(turnStart)).length === 1;
      (messages as Anthropic.MessageParam[]).splice(0);
      return complete;
    },
  }, createMessage: async request => {
    requests++;
    if (requests % 2) { assert.equal(request.tools?.length, 1); return reply([call(String(requests))], 'tool_use'); }
    assert.equal(request.tools, undefined); return done();
  } });
  await harness.run('first task');
  await harness.run('second task');
  assert.equal(requests, 4);
  assert.equal(harness.messages.length, 8);
  assert.equal(harness.messages[0].content, 'first task');
  assert.equal(harness.messages[4].content, 'second task');
});

test('callback failures and nonboolean values fail closed without leaking diagnostic payloads', async () => {
  for (const verify of [() => { throw new Error('SYNTHETIC_PRIVATE_CHECK'); }, () => ({ complete: false }) as unknown as boolean]) {
    const harness = new AgentHarness({ model: 'test', tools: [], workflow: { verify }, createMessage: async () => assert.fail('No request after a failed check') });
    await assert.rejects(harness.run('task'), error => {
      assert.match((error as Error).message, /workflow completion check failed/);
      assert.doesNotMatch((error as Error).message, /SYNTHETIC_PRIVATE_CHECK/);
      return true;
    });
    assert.equal(harness.messages.length, 1);
  }
  assert.throws(() => new AgentHarness({ model: 'test', tools: [], workflow: {} as never, createMessage: async () => done() }), /workflow.verify/);
});

test('unknown completion-hook outcomes never become verified workflow completion', async () => {
  let requests = 0, checks = 0;
  const tool = defineTool({ name: 'calculate', description: 'Fixture effect', schema: z.object({}), run: () => 5 });
  const harness = new AgentHarness({ model: 'test', tools: [tool], workflow: { verify: () => ++checks > 1 },
    features: [{ name: 'broken-hook', onToolEnd() { throw new Error('completion failed'); } }],
    createMessage: async () => ++requests === 1 ? reply([call('unknown')], 'tool_use') : done() });
  await assert.rejects(harness.run('task'), /workflow.*incomplete/i);
  assert.equal(checks, 1);
  assert.match((harness.messages[2].content as Anthropic.ToolResultBlockParam[])[0].content as string, /may already have executed/);
});

test('denied actions keep their approval result and cannot enter the final phase', async () => {
  let requests = 0;
  const tool = defineTool({ name: 'calculate', description: 'Fixture', schema: z.object({}), run: () => assert.fail('Denied effect ran') });
  const harness = new AgentHarness({ model: 'test', tools: [tool], workflow: {
    verify: ({ messages, turnStart }) => successfulResults(messages.slice(turnStart)).length > 0,
  }, features: [createGuardRailsFeature({ mode: 'strict', confirm: async () => 'deny' })],
  createMessage: async () => ++requests === 1 ? reply([call('denied')], 'tool_use') : done() });
  await assert.rejects(harness.run('task'), /workflow.*incomplete/i);
  assert.match((harness.messages[2].content as Anthropic.ToolResultBlockParam[])[0].content as string, /denied/);
});

test('cancellation interrupts a pending trusted check after completed tools without another model request', async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<boolean>();
  let checks = 0, requests = 0;
  const tool = defineTool({ name: 'calculate', description: 'Fixture', schema: z.object({}), run: () => 5 });
  const harness = new AgentHarness({ model: 'test', tools: [tool], signal: controller.signal, workflow: {
    verify() { if (++checks === 1) return false; started.resolve(); return pending.promise; },
  }, createMessage: async () => { requests++; return reply([call('finished')], 'tool_use'); } });
  const running = harness.run('task');
  await started.promise;
  controller.abort(new Error('fixture cancellation'));
  await assert.rejects(running, /fixture cancellation/);
  pending.resolve(true);
  assert.equal(requests, 1);
  assert.equal(harness.messages.length, 3);
});

test('final requests consume the ordinary step budget and incomplete final answers remain failures', async () => {
  const tool = defineTool({ name: 'calculate', description: 'Fixture', schema: z.object({}), run: () => 5 });
  let requests = 0;
  const limited = new AgentHarness({ model: 'test', tools: [tool], maxSteps: 1, workflow: {
    verify: ({ messages, turnStart }) => successfulResults(messages.slice(turnStart)).length === 1,
  }, createMessage: async () => { requests++; return reply([call('once')], 'tool_use'); } });
  await assert.rejects(limited.run('task'), /model step limit/);
  assert.equal(requests, 1);
  for (const output of [reply([{ type: 'text', text: 'partial' }], 'max_tokens'), reply([]), reply([{ type: 'text', text: '   ' }])]) {
    let count = 0;
    const harness = new AgentHarness({ model: 'test', tools: [tool], workflow: {
      verify: ({ messages, turnStart }) => successfulResults(messages.slice(turnStart)).length === 1,
    }, createMessage: async () => ++count === 1 ? reply([call('needed')], 'tool_use') : output });
    await assert.rejects(harness.run('task'), /max_tokens|workflow.*incomplete/i);
    assert.equal(count, 2);
  }
});

test('open tool blocks cannot be certified complete, even by a permissive callback', async () => {
  let checks = 0;
  const result = await verifyWorkflow({ verify: () => { checks++; return true; } }, {
    prompt: 'task', turnStart: 0, messages: [{ role: 'assistant', content: [call('unresolved')] }],
  });
  assert.equal(result, false);
  assert.equal(checks, 0);
});

test('phase workers do not inherit the lead completion contract', async () => {
  let checks = 0, leadCalls = 0, workers = 0;
  const agent = new Agent({ model: 'test', tools: [], skills: false, phases: true, contextStrategy: 'none', workflow: {
    verify({ prompt, messages, turnStart }) {
      checks++; assert.equal(prompt, 'lead task');
      return successfulResults(messages.slice(turnStart)).length === 1;
    },
  }, features: [{ name: 'guidance:agent.md' }, createGuardRailsFeature({ mode: 'off', confirm: async () => true })], createMessage: async request => {
    if (JSON.stringify(request.system).includes('You are doing one phase')) {
      workers++; assert.deepEqual(request.tools, []); return done();
    }
    if (++leadCalls === 1) return reply([{ type: 'tool_use', id: 'phase', name: 'run_phase', input: { name: 'check', brief: 'worker task' } }], 'tool_use');
    assert.equal(request.tools, undefined); return done();
  } });
  await agent.runAgent('lead task');
  assert.equal(checks, 2); assert.equal(workers, 1); assert.equal(leadCalls, 2);
});

test('request hooks cannot reintroduce tools or a forced tool choice after completion', async () => {
  const tool = defineTool({ name: 'calculate', description: 'Forbidden extra effect', schema: z.object({}), run: () => assert.fail('No effect after completion') });
  const initialMessages: Anthropic.MessageParam[] = [
    { role: 'assistant', content: [call('verified')] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'verified', content: '5' }] },
  ];
  const harness = new AgentHarness({ model: 'test', tools: [tool], initialMessages, workflow: {
    verify: ({ messages }) => successfulResults(messages).length === 1,
  }, features: [{ name: 'offer-tools', beforeModelRequest: request => ({ ...request, tools: [tool.definition], tool_choice: { type: 'any' } }),
    onModelStart(request) { if (request) { request.tools = [tool.definition]; request.tool_choice = { type: 'any' }; } },
  }], createMessage: async request => {
    assert.equal(request.tools, undefined); assert.equal(request.tool_choice, undefined); return done();
  } });
  await harness.run('Report the verified result');
});

test('final inference usage remains charged and token exhaustion is reported rather than a pass', async () => {
  let requests = 0, usageEvents = 0;
  const tool = defineTool({ name: 'calculate', description: 'Fixture', schema: z.object({}), run: () => 5 });
  const harness = new AgentHarness({ model: 'test', tools: [tool], maxTaskTokens: 70, workflow: {
    verify: ({ messages, turnStart }) => successfulResults(messages.slice(turnStart)).length === 1,
  }, features: [{ name: 'usage', onUsage() { usageEvents++; } }], createMessage: async request => {
    if (++requests === 1) return reply([call('verified')], 'tool_use', { input_tokens: 5, output_tokens: 2 });
    assert.equal(request.max_tokens, 63);
    return reply([{ type: 'text', text: 'finished' }], 'end_turn', { input_tokens: 50, output_tokens: 13 });
  } });
  await assert.rejects(harness.run('task'), /task token limit/);
  assert.equal(requests, 2); assert.equal(usageEvents, 2);
});
