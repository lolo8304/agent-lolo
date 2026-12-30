import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { AgentHarness } from '../src/harness.ts';
import { runTool, tools } from '../src/tools.ts';

const call = (id: string, name = 'calculate', input: unknown = { operation: 'add', a: 2, b: 3 }) =>
  ({ type: 'tool_use' as const, id, name, input });
const response = (content: unknown[], stop_reason = 'end_turn') =>
  ({ content, stop_reason } as Anthropic.Message);

test('generic dispatch validates input and reports execution and lookup failures', async () => {
  assert.deepEqual(await runTool(call('1'), tools), { type: 'tool_result', tool_use_id: '1', content: '{"result":5}' });
  for (const request of [call('2', 'missing'), call('3', 'calculate', {}), call('4', 'calculate', { operation: 'divide', a: 1, b: 0 })]) {
    const result = await runTool(request, tools);
    assert.equal(result.is_error, true);
    assert.equal(result.tool_use_id, request.id);
  }
});

test('groups all results, preserves assistant blocks, and retains conversation', async () => {
  let count = 0;
  const content = [call('a'), call('b', 'missing')];
  const harness = new AgentHarness({ model: 'test', tools, createMessage: async request => {
    count++;
    if (count === 1) return response(content, 'tool_use');
    if (count === 2) {
      assert.deepEqual(request.messages[1], { role: 'assistant', content });
      const results = request.messages[2].content as Anthropic.ToolResultBlockParam[];
      assert.equal(results.length, 2);
      assert.equal(results[0].tool_use_id, 'a');
      assert.equal(results[1].is_error, true);
    }
    return response([{ type: 'text', text: 'done' }]);
  } });
  await harness.run('calculate');
  await harness.run('follow up');
  assert.equal(harness.messages.length, 6);
});

test('tool round limit pauses after a complete batch, checkpoints history, and resets on continuation', async () => {
  const { BudgetPausedError } = await import('../src/features/guard-rails/budget.ts');
  let count = 0;
  let starts = 0;
  const snapshots: Anthropic.MessageParam[][] = [];
  const content = [{ type: 'text', text: 'Working' }, call('first'), call('second')];
  const harness = new AgentHarness({ model: 'test', tools, maxToolRounds: 1,
    initialMessages: [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'earlier answer' }],
    onHistoryChange: async messages => { snapshots.push(structuredClone([...messages])); },
    features: [{ name: 'observe', onToolStart() { starts++; } }],
    createMessage: async request => {
      count++;
      assert.equal(request.tool_choice, undefined);
      return response(content, 'tool_use');
    },
  });
  for (const prompt of ['loop', 'continue']) {
    await assert.rejects(harness.run(prompt), error => error instanceof BudgetPausedError && /tool round limit reached \(1\)/.test(error.message));
  }
  assert.equal(count, 2, 'no extra final-answer request after either limit');
  assert.equal(starts, 4, 'each new prompt gets a fresh round limit');
  assert.equal(harness.messages.length, 8);
  assert.equal(harness.messages[0].content, 'earlier');
  assert.deepEqual(harness.messages[3], { role: 'assistant', content });
  const results = harness.messages[4].content as Anthropic.ToolResultBlockParam[];
  assert.deepEqual(results.map(result => [result.tool_use_id, result.is_error, result.content]), [
    ['first', undefined, '{"result":5}'], ['second', undefined, '{"result":5}'],
  ]);
  assert.deepEqual(snapshots.at(-1), harness.messages);
});

test('API failures and token truncation do not poison history', async () => {
  for (const createMessage of [async () => { throw new Error('offline'); }, async () => response([], 'max_tokens')]) {
    const harness = new AgentHarness({ model: 'test', tools, createMessage });
    await assert.rejects(harness.run('hello'));
    assert.equal(harness.messages.length, 0);
  }
});

test('validates round budgets and rejects overlapping turns', async () => {
  for (const maxToolRounds of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => new AgentHarness({ model: 'test', tools, maxToolRounds, createMessage: async () => response([]) }), /positive safe integer/);
  }
  let finish!: (message: Anthropic.Message) => void;
  const agent = new AgentHarness({ model: 'test', tools, createMessage: () => new Promise(resolve => { finish = resolve; }) });
  const pending = agent.run('first');
  await assert.rejects(agent.run('second'), /already running/);
  finish(response([]));
  await pending;
});

test('emits text and preserves earlier turns after malformed tool response', async () => {
  const text: string[] = [];
  let count = 0;
  const agent = new AgentHarness({ model: 'test', tools, maxTokens: 100, onText: value => text.push(value), createMessage: async request => {
    assert.equal(request.max_tokens, 100);
    return ++count === 1 ? response([{ type: 'text', text: 'hello' }]) : response([], 'tool_use');
  } });
  await agent.run('hello');
  await assert.rejects(agent.run('bad'), /without tool calls/);
  assert.deepEqual(text, ['hello']);
  assert.equal(agent.messages.length, 2);
});

test('allows a final answer before the tool round limit', async () => {
  let count = 0;
  const agent = new AgentHarness({ model: 'test', tools, maxToolRounds: 2, createMessage: async request => {
    assert.equal(request.tool_choice, undefined);
    if (++count === 1) return response([call('first')], 'tool_use');
    return response([{ type: 'text', text: '5' }]);
  } });
  await agent.run('calculate');
  assert.equal(agent.messages.length, 4);
});

test('runs pluggable text features in order without modifying conversation text', async () => {
  const events: string[] = [];
  const agent = new AgentHarness({ model: 'test', tools: [], features: [
    { name: 'empty' },
    { name: 'first', async onText(text) { events.push(`first:${text}`); } },
    { name: 'second', onText(text) { events.push(`second:${text}`); } },
  ], createMessage: async () => response([{ type: 'text', text: '**hello**' }]) });
  await agent.run('hi');
  assert.deepEqual(events, ['first:**hello**', 'second:**hello**']);
  assert.deepEqual(agent.messages[1].content, [{ type: 'text', text: '**hello**' }]);
});

test('emits tool lifecycle hooks for successful and failed calls', async () => {
  const events: string[] = [];
  let count = 0;
  const agent = new AgentHarness({ model: 'test', tools, features: [
    { name: 'empty' },
    { name: 'logging',
      onToolStart(call) { events.push(`start:${call.id}`); },
      onToolEnd(call, result) { events.push(`end:${call.id}:${Boolean(result.is_error)}`); },
    },
  ], createMessage: async () => ++count === 1
    ? response([call('ok'), call('bad', 'missing')], 'tool_use') : response([]) });
  await agent.run('run tools');
  assert.deepEqual(events, ['start:ok', 'end:ok:false', 'start:bad', 'end:bad:true']);
});

test('denied calls never execute and return matching tool error results', async () => {
  const { defineTool } = await import('../src/tools/command.ts');
  const { z } = await import('zod');
  const { createGuardRailsFeature } = await import('../src/features/guard-rails/index.ts');
  let executions = 0;
  let count = 0;
  let starts = 0;
  let ends = 0;
  const tool = defineTool({
  name: 'write',
  description: 'test',
  schema: z.object({}),
  run: () => { executions++; },
});
  const agent = new AgentHarness({ model: 'test', tools: [tool], features: [
    createGuardRailsFeature({ mode: 'strict', confirm: async () => false }),
    { name: 'observer', onToolStart() { starts++; }, onToolEnd(_call, result) { assert.equal(result.is_error, true); ends++; } },
  ], createMessage: async request => {
    if (++count === 1) return response([call('denied', 'write', {})], 'tool_use');
    const results = request.messages[2].content as Anthropic.ToolResultBlockParam[];
    assert.equal(results[0].tool_use_id, 'denied');
    assert.match(results[0].content as string, /denied/);
    return response([]);
  } });
  await agent.run('write something');
  assert.equal(executions, 0);
  assert.equal(starts, 0);
  assert.equal(ends, 1);
});

test('approved calls execute through guard rails', async () => {
  const { createGuardRailsFeature } = await import('../src/features/guard-rails/index.ts');
  let count = 0;
  let prompts = 0;
  const agent = new AgentHarness({ model: 'test', tools, features: [createGuardRailsFeature({ mode: 'strict', confirm: async () => { prompts++; return true; } })],
    createMessage: async () => ++count === 1 ? response([call('ok')], 'tool_use') : response([]) });
  await agent.run('calculate');
  assert.equal(prompts, 1);
  const results = agent.messages[2].content as Anthropic.ToolResultBlockParam[];
  assert.equal(results[0].content, '{"result":5}');
});

test('step budget pauses before pending tools, retains history, and resets for the next task', async () => {
  const { BudgetPausedError } = await import('../src/features/guard-rails/budget.ts');
  let calls = 0;
  let starts = 0;
  const agent = new AgentHarness({ model: 'test', tools, maxSteps: 1, features: [{ name: 'observe', onToolStart() { starts++; } }], createMessage: async () => {
    calls++;
    return calls === 1 ? response([call('pending')], 'tool_use') : response([{ type: 'text', text: 'continued' }]);
  } });
  await assert.rejects(agent.run('loop'), error => error instanceof BudgetPausedError && /step limit/.test(error.message));
  assert.equal(calls, 1);
  assert.equal(starts, 0);
  assert.equal(agent.messages.length, 3);
  const results = agent.messages[2].content as Anthropic.ToolResultBlockParam[];
  assert.equal(results[0].tool_use_id, 'pending');
  assert.equal(results[0].is_error, true);
  assert.match(results[0].content as string, /step limit/);
  await agent.run('continue');
  assert.equal(calls, 2);
  assert.equal(agent.messages.length, 5);
});

test('cumulative token budget counts each response and blocks further tool execution', async () => {
  const { BudgetPausedError } = await import('../src/features/guard-rails/budget.ts');
  let calls = 0;
  let starts = 0;
  const agent = new AgentHarness({ model: 'test', tools, maxTaskTokens: 10, maxTokens: 100, features: [{ name: 'observe', onToolStart() { starts++; } }], createMessage: async request => {
    calls++;
    assert.equal(request.max_tokens, calls === 1 ? 10 : 4);
    return { ...response([call(`token-${calls}`)], 'tool_use'), usage: { input_tokens: 4, output_tokens: 2 } } as Anthropic.Message;
  } });
  await assert.rejects(agent.run('loop'), error => error instanceof BudgetPausedError && error.tokens === 12);
  assert.equal(calls, 2);
  assert.equal(starts, 1);
  assert.equal(agent.messages.length, 5);
});

test('token limit on a text response pauses while preserving the response', async () => {
  const agent = new AgentHarness({ model: 'test', tools: [], maxTaskTokens: 5, createMessage: async () => ({
    ...response([{ type: 'text', text: 'partial answer' }]), usage: { input_tokens: 4, output_tokens: 1 },
  } as Anthropic.Message) });
  await assert.rejects(agent.run('task'), /Agent paused: task token limit/);
  assert.equal(agent.messages.length, 2);
});

test('context compaction model calls share task budgets and keep the full transcript', async () => {
  const { createContextFeature } = await import('../src/features/context/index.ts');
  let calls = 0;
  let summaries = 0;
  let usages = 0;
  const agent = new AgentHarness({ model: 'test', tools: [], maxSteps: 1,
    features: [createContextFeature({ compactAt: 1 }), { name: 'usage', onUsage() { usages++; } }],
    createMessage: async request => {
      calls++;
      const isSummary = typeof request.system === 'string' && request.system.startsWith('Summarize');
      if (isSummary) summaries++;
      return { ...response([{ type: 'text', text: isSummary ? 'User remembers marker ORCHID.' : 'OK' }]), usage: { input_tokens: 10, output_tokens: 2 } } as Anthropic.Message;
    },
  });
  await agent.run('Remember marker ORCHID. ' + 'x'.repeat(4000));
  await agent.run('second');
  const before = JSON.stringify(agent.messages);
  await assert.rejects(agent.run('third'), /Agent paused: model step limit/);
  assert.equal(calls, 3);
  assert.equal(summaries, 1);
  assert.equal(usages, 3);
  assert.match(JSON.stringify(agent.messages), /ORCHID/);
  assert.deepEqual(agent.messages.slice(0, 4), JSON.parse(before));
});

test('context result clipping happens before results enter history', async () => {
  const { createContextFeature } = await import('../src/features/context/index.ts');
  const { defineTool } = await import('../src/tools/command.ts');
  const { z } = await import('zod');
  let count = 0;
  const tool = defineTool({ name: 'large', description: 'large', schema: z.object({}), run: () => 'x'.repeat(50000) });
  const agent = new AgentHarness({ model: 'test', tools: [tool], features: [createContextFeature({ maxResult: 256 })], createMessage: async request => {
    if (++count === 1) return response([call('big', 'large', {})], 'tool_use');
    const results = request.messages[2].content as Anthropic.ToolResultBlockParam[];
    assert.ok((results[0].content as string).length <= 256);
    assert.match(results[0].content as string, /cut:/);
    return response([]);
  } });
  await agent.run('large');
});

test('Ollama context-window exhaustion pauses without executing pending tools or losing history', async () => {
  for (const content of [[{ type: 'text', text: 'partial' }], [call('pending')]]) {
    let starts = 0;
    const agent = new AgentHarness({ model: 'test', tools, features: [{ name: 'observe', onToolStart() { starts++; } }],
      createMessage: async () => response(content, 'model_context_window_exceeded') });
    await assert.rejects(agent.run('task'), /Agent paused: Ollama model context window exceeded/);
    assert.equal(starts, 0);
    assert.ok(agent.messages.length >= 2);
  }
});

const malformedToolXML = () => Object.assign(new Error('500 XML syntax error on line 3: element <function> closed by </parameter>'), { status: 500 });

test('recovers from Ollama malformed tool XML without rerunning completed tools', async () => {
  let requests = 0;
  let starts = 0;
  const agent = new AgentHarness({ model: 'test', tools, features: [{ name: 'observe', onToolStart() { starts++; } }], createMessage: async request => {
    requests++;
    if (requests === 1) return response([call('done')], 'tool_use');
    if (requests === 2) throw malformedToolXML();
    assert.equal(request.temperature, 0);
    assert.match(JSON.stringify(request.system), /valid tool/);
    assert.equal(request.messages.length, 3);
    return response([{ type: 'text', text: 'done' }]);
  } });
  await agent.run('calculate');
  assert.equal(requests, 3);
  assert.equal(starts, 1);
  assert.equal(agent.messages.length, 4);
});

test('persistent tool XML failure is bounded and preserves completed tool history', async () => {
  let requests = 0;
  const agent = new AgentHarness({ model: 'test', tools, createMessage: async () => {
    if (++requests === 1) return response([call('done')], 'tool_use');
    throw malformedToolXML();
  } });
  await assert.rejects(agent.run('calculate'), /malformed tool-call XML/);
  assert.equal(requests, 4);
  assert.equal(agent.messages.length, 3);
  const result = (agent.messages[2].content as Anthropic.ToolResultBlockParam[])[0];
  assert.equal(result.content, '{"result":5}');
});

test('tool XML retries respect the model step budget', async () => {
  let requests = 0;
  const agent = new AgentHarness({ model: 'test', tools, maxSteps: 1, createMessage: async () => { requests++; throw malformedToolXML(); } });
  await assert.rejects(agent.run('task'), /Agent paused: model step limit/);
  assert.equal(requests, 1);
  assert.equal(agent.messages.length, 1);
});
