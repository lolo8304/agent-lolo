import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { AgentHarness } from '../src/harness.ts';
import { cancellationSignal } from '../src/features/cancellation/index.ts';
import { defineTool } from '../src/tools.ts';
import { z } from 'zod';

const response = (content: unknown[]) => ({ content, stop_reason: 'end_turn' } as Anthropic.Message);

test('a task deadline stops in-flight inference, retains the prompt and ignores a late response', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let started!: () => void, finish!: (value: Anthropic.Message) => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const snapshots: string[] = [];
  const agent = new AgentHarness({ model: 'test', tools: [], maxTaskMs: 25,
    onHistoryChange: async history => { snapshots.push(JSON.stringify(history)); },
    createMessage: () => { started(); return new Promise(resolve => { finish = resolve; }); },
  });
  const pending = agent.run('inspect');
  await ready;
  const stopped = assert.rejects(pending, /task deadline reached/);
  t.mock.timers.tick(25);
  finish(response([{ type: 'text', text: 'too late' }]));
  await stopped;
  await Promise.resolve();
  assert.equal(agent.messages.length, 1);
  assert.equal(snapshots.at(-1), JSON.stringify(agent.messages));
});

test('deadline cancellation reaches tools and blocks the remaining batch with paired results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const tool = defineTool({ name: 'work', description: 'controlled task', schema: z.object({}), run: async () => {
    runs++;
    const signal = cancellationSignal();
    assert.ok(signal);
    t.mock.timers.tick(25);
    assert.equal(signal.aborted, true);
    throw signal.reason;
  } });
  const agent = new AgentHarness({ model: 'test', tools: [tool], maxTaskMs: 25,
    createMessage: async () => response(['one', 'two'].map(id => ({ type: 'tool_use', id, name: 'work', input: {} }))),
  });
  await assert.rejects(agent.run('work'), /task deadline reached/);
  assert.equal(runs, 1);
  const results = agent.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
  assert.deepEqual(results.map(result => [result.tool_use_id, result.is_error]), [['one', true], ['two', true]]);
});

test('a completed turn clears its deadline and a later turn gets a fresh deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signals: AbortSignal[] = [];
  const agent = new AgentHarness({ model: 'test', tools: [], maxTaskMs: 25, createMessage: async () => {
    signals.push(cancellationSignal()!);
    return response([{ type: 'text', text: 'done' }]);
  } });
  await agent.run('one');
  t.mock.timers.tick(100);
  assert.equal(signals[0]?.aborted, false);
  await agent.run('two');
  assert.notEqual(signals[0], signals[1]);
});

test('invalid task deadlines fail before accepting work', () => {
  for (const maxTaskMs of [0, -1, NaN, Infinity, 1.5, 2147483648]) {
    assert.throws(() => new AgentHarness({ model: 'test', tools: [], maxTaskMs, createMessage: async () => response([]) }), /maxTaskMs/);
  }
});

test('a deadline expiring in a request hook prevents transport from starting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let requests = 0;
  const agent = new AgentHarness({ model: 'test', tools: [], maxTaskMs: 25,
    features: [{ name: 'delayed-hook', onModelStart() { t.mock.timers.tick(25); } }],
    createMessage: async () => { requests++; return response([]); },
  });
  await assert.rejects(agent.run('task'), /task deadline reached/);
  assert.equal(requests, 0);
});

test('a worker cannot replace the inherited root deadline with its own cancellation scope', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { withCancellation } = await import('../src/features/cancellation/index.ts');
  const { budget } = await import('../src/features/guard-rails/budget.ts');
  const root = new AbortController();
  const worker = new AbortController();
  const agent = new AgentHarness({ model: 'test', tools: [], signal: worker.signal,
    createMessage: async () => { root.abort(new Error('root deadline')); cancellationSignal()!.throwIfAborted(); return response([]); },
  });
  await assert.rejects(withCancellation(root.signal, () => agent.run('worker', budget())), /root deadline/);
  assert.equal(worker.signal.aborted, false);
  assert.equal(agent.messages.length, 1);
});

test('a deadline interrupts an unresolved approval without executing or replaying the tool', { timeout: 1000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let approve!: (allowed: boolean) => void, started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const tool = defineTool({ name: 'effect', description: 'fixture', schema: z.object({}), run: () => assert.fail('Late approval executed a tool') });
  const agent = new AgentHarness({ model: 'test', maxTaskMs: 25, tools: [tool], features: [{
    name: 'approval', authorizeTool() { started(); return new Promise<boolean>(resolve => { approve = resolve; }); },
  }], createMessage: async () => response([{ type: 'tool_use', id: 'effect', name: 'effect', input: {} }]) });
  const pending = agent.run('effect');
  const stopped = assert.rejects(pending, /task deadline reached/);
  await ready;
  t.after(() => approve(true));
  t.mock.timers.tick(25);
  await stopped;
  const results = agent.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
  assert.equal(results.length, 1);
  assert.equal(results[0].is_error, true);
});

test('phase work inherits the root deadline and returns no successful completion note after expiry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { Agent } = await import('../src/agent.ts');
  const { createGuardRailsFeature } = await import('../src/features/guard-rails/index.ts');
  let workerCalls = 0;
  const agent = new Agent({ model: 'test', phases: true, tools: [], skills: false, maxTaskMs: 25,
    features: [{ name: 'guidance:agent.md' }, createGuardRailsFeature({ mode: 'off', confirm: async () => true })],
    createMessage: async request => {
      if (String(request.system).includes('You are doing one phase')) {
        workerCalls++;
        t.mock.timers.tick(25);
        return response([{ type: 'text', text: 'unverified late worker completion' }]);
      }
      return response([{ type: 'tool_use', id: 'phase', name: 'run_phase', input: { name: 'work', brief: 'inspect' } }]);
    },
  });
  await assert.rejects(agent.runAgent('phase'), /task deadline reached/);
  assert.equal(workerCalls, 1);
  const results = agent.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
  assert.equal(results[0].is_error, true);
  assert.doesNotMatch(results[0].content as string, /unverified late worker completion/);
});
