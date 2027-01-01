import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { Agent } from '../src/agent.ts';
import { createGuardRailsFeature } from '../src/features/guard-rails/index.ts';

function response(content: unknown[], stop_reason = 'end_turn'): Anthropic.Message {
  return { content, stop_reason } as Anthropic.Message;
}

test('agent rejects invalid model request deadlines before connecting', () => {
  const previous = process.env.MODEL_TIMEOUT_MS;
  try {
    for (const value of ['', '0', '-1', 'NaN', 'Infinity', '1.5', '2147483648']) {
      process.env.MODEL_TIMEOUT_MS = value;
      assert.throws(() => new Agent(), /MODEL_TIMEOUT_MS/);
    }
  } finally {
    if (previous === undefined) delete process.env.MODEL_TIMEOUT_MS;
    else process.env.MODEL_TIMEOUT_MS = previous;
  }
});

test('duplicate reads shrink outgoing context while fresh execution, edits and saved history remain intact', async () => {
  const { defineTool } = await import('../src/tools/command.ts');
  const { z } = await import('zod');
  const first = JSON.stringify({ path: '/fixture/app.ts', content: 'original '.repeat(100) });
  const changed = JSON.stringify({ path: '/fixture/app.ts', content: 'updated '.repeat(100) });
  let reads = 0, requests = 0, approvals = 0, edited = false;
  const read = defineTool({ name: 'read_file', description: 'Read fixture', permission: 'read', schema: z.object({ path: z.string() }), run() { reads++; return edited ? changed : first; } });
  const edit = defineTool({ name: 'edit_file', description: 'Edit fixture', permission: 'write', schema: z.object({ path: z.string() }), run() { edited = true; return 'edited'; } });
  const agent = new Agent({ model: 'test', tools: [read, edit], skills: false, phases: false, contextStrategy: 'none',
    features: [{ name: 'guidance:agent.md', authorizeTool() { approvals++; return true; } }],
    createMessage: async request => {
      requests++;
      const text = JSON.stringify(request.messages);
      if (requests === 3 || requests === 5) {
        assert.equal(text.split('original ').length - 1, 100);
        assert.match(text, /Identical file read omitted/);
      }
      if (requests === 5) {
        assert.equal(text.split('updated ').length - 1, 100);
        return response([{ type: 'text', text: 'done' }]);
      }
      return response([{ type: 'tool_use', id: `call-${requests}`, name: requests === 3 ? 'edit_file' : 'read_file', input: { path: '/fixture/app.ts' } }], 'tool_use');
    },
  });
  await agent.runAgent('inspect, verify and edit');
  assert.equal(reads, 3);
  assert.equal(approvals, 4);
  assert.equal(JSON.stringify(agent.messages).split('original ').length - 1, 200);
  assert.equal(JSON.stringify(agent.messages).split('updated ').length - 1, 100);
});

test('agent composes model, tools, features, and persistent history', async () => {
  const text: string[] = [];
  let count = 0;
  const agent = new Agent({ model: 'test-model', maxTokens: 123, maxToolRounds: 2,
    features: [{ name: 'capture', onText(value) { text.push(value); } }],
    createMessage: async request => {
      assert.equal(request.model, 'test-model');
      assert.equal(request.max_tokens, 123);
      assert.ok(request.tools?.some(tool => 'name' in tool && tool.name === 'calculate'));
      if (++count === 1) return response([{ type: 'tool_use', id: 'calc', name: 'calculate', input: { operation: 'multiply', a: 17, b: 23 } }], 'tool_use');
      if (count === 2) {
        const results = request.messages[2].content as Anthropic.ToolResultBlockParam[];
        assert.equal(results[0].content, '{"result":391}');
      }
      return response([{ type: 'text', text: '391' }]);
    },
  });
  assert.equal(agent.model, 'test-model');
  assert.equal(agent.messages.length, 0);
  await agent.runAgent('multiply');
  await agent.runAgent('remember?');
  assert.equal(agent.messages.length, 6);
  assert.deepEqual(text, ['391', '391']);
});

test('agent preserves authorization and rolls back API failures', async () => {
  let count = 0;
  const agent = new Agent({ model: 'test', features: [createGuardRailsFeature({ mode: 'strict', confirm: async () => false })],
    createMessage: async request => {
      if (++count === 1) return response([{ type: 'tool_use', id: 'denied', name: 'bash', input: { command: 'exit 99' } }], 'tool_use');
      if (count === 2) {
        const results = request.messages[2].content as Anthropic.ToolResultBlockParam[];
        assert.equal(results[0].is_error, true);
        assert.match(results[0].content as string, /denied/);
        return response([]);
      }
      throw new Error('offline');
    },
  });
  await agent.runAgent('shell');
  const length = agent.messages.length;
  await assert.rejects(agent.runAgent('fail'), /offline/);
  assert.equal(agent.messages.length, length);
});

test('agent accepts empty tools and defaults configuration without connecting', () => {
  const previous = process.env.MODEL;
  try {
    delete process.env.MODEL;
    const agent = new Agent();
    assert.equal(agent.model, 'qwen3.5:9b');
    process.env.MODEL = 'environment-model';
    assert.equal(new Agent({ tools: [], baseURL: 'http://127.0.0.1:11434' }).model, 'environment-model');
  } finally {
    if (previous === undefined) delete process.env.MODEL;
    else process.env.MODEL = previous;
  }
});

test('optional XML validation rejects malformed XML before sending a model request', async () => {
  let sent = 0;
  const agent = new Agent({ validateXML: true, tools: [], createMessage: async () => { sent++; return response([]); } });
  await assert.rejects(agent.runAgent('<?xml version="1.0"?><function><parameter></function>'), /Invalid outgoing XML/);
  assert.equal(sent, 0);
});

test('XML validation is disabled by default for request performance', async () => {
  let sent = 0;
  const agent = new Agent({ validateXML: false, tools: [], createMessage: async () => { sent++; return response([]); } });
  await agent.runAgent('<?xml version="1.0"?><function><parameter></function>');
  assert.equal(sent, 1);
});

test('programmatic agents deny writes by default when no confirmation feature was supplied', async () => {
  const { defineTool } = await import('../src/tools/command.ts');
  const { z } = await import('zod');
  let executions = 0; let calls = 0;
  const tool = defineTool({ name: 'change', description: 'change', schema: z.object({}), permission: 'write', run: () => { executions++; return 'changed'; } });
  const previous = process.env.GUARD_RAILS; delete process.env.GUARD_RAILS;
  try {
    const agent = new Agent({ model: 'test', tools: [tool], createMessage: async request => {
      if (++calls === 1) return response([{ type: 'tool_use', id: 'write', name: 'change', input: {} }], 'tool_use');
      const result = (request.messages[2].content as Anthropic.ToolResultBlockParam[])[0];
      assert.equal(result.is_error, true);
      return response([]);
    } });
    await agent.runAgent('make a change');
    assert.equal(executions, 0);
  } finally { if (previous === undefined) delete process.env.GUARD_RAILS; else process.env.GUARD_RAILS = previous; }
});

test('resumed lead checkpoints full history while phase workers keep isolated context', async () => {
  const restored: Anthropic.MessageParam[] = [{ role: 'user', content: 'prior question' }, { role: 'assistant', content: 'prior answer' }];
  const snapshots: Anthropic.MessageParam[][] = [];
  let calls = 0;
  const agent = new Agent({ model: 'test', phases: true, contextStrategy: 'none', tools: [],
    initialMessages: restored,
    onHistoryChange: async messages => { snapshots.push(structuredClone([...messages])); },
    features: [createGuardRailsFeature({ mode: 'off', confirm: async () => 'deny' })],
    createMessage: async request => {
      calls++;
      if (calls === 1) {
        assert.equal(request.messages.length, 3);
        return response([{ type: 'tool_use', id: 'phase', name: 'run_phase', input: { name: 'one', brief: 'worker-only brief' } }], 'tool_use');
      }
      if (calls === 2) {
        assert.equal(request.messages.length, 1);
        assert.equal(request.messages[0].content, 'worker-only brief');
        return response([{ type: 'text', text: 'verified phase note' }]);
      }
      assert.equal(request.messages[0].content, 'prior question');
      return response([{ type: 'text', text: 'lead complete' }]);
    },
  });
  await agent.runAgent('new task');
  assert.equal(calls, 3);
  assert.equal(restored.length, 2);
  assert.ok(snapshots.some(history => history.length === 4));
  assert.ok(snapshots.some(history => history.length === 5));
  assert.deepEqual(snapshots.at(-1), agent.messages);
  assert.ok(snapshots.every(history => history[0].content === 'prior question'));
});

test('model lifecycle reports the first token once and always finishes after errors', async () => {
  const events: string[] = [];
  let fail = false;
  const agent = new Agent({ model: 'test', tools: [], contextStrategy: 'none', features: [{ name: 'lifecycle',
    onModelStart() { events.push('start'); },
    onModelFirstToken() { events.push('first'); },
    onModelEnd() { events.push('end'); },
  }], createMessage: async (_request, firstToken) => {
    if (fail) throw new Error('fixture failure');
    firstToken?.(); firstToken?.();
    return response([{ type: 'text', text: 'done' }]);
  } });
  await agent.runAgent('hello');
  assert.deepEqual(events, ['start', 'first', 'end']);
  fail = true;
  await assert.rejects(agent.runAgent('fail'), /fixture failure/);
  assert.deepEqual(events, ['start', 'first', 'end', 'start', 'end']);
});

test('lead and phase workers receive project guidance once without adding it to conversation history', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createGuidanceFeature } = await import('../src/features/guidance/index.ts');
  const directory = await mkdtemp(join(tmpdir(), 'harness-phase-guidance-'));
  const directive = 'PROJECT_GUIDANCE_SENTINEL: verify every change.';
  try {
    await writeFile(join(directory, 'agent.md'), directive);
    let calls = 0;
    const agent = new Agent({ model: 'test', tools: [], phases: true, contextStrategy: 'none', features: [
      createGuidanceFeature({ directory }),
      createGuardRailsFeature({ mode: 'off', confirm: async () => 'deny' }),
    ], createMessage: async request => {
      assert.equal((JSON.stringify(request.system).match(/PROJECT_GUIDANCE_SENTINEL/g) ?? []).length, 1);
      assert.doesNotMatch(JSON.stringify(request.messages), /PROJECT_GUIDANCE_SENTINEL/);
      if (++calls === 1) {
        return response([{ type: 'tool_use', id: 'guide-phase', name: 'run_phase', input: { name: 'Verify', brief: 'Check the project' } }], 'tool_use');
      }
      if (calls === 2) assert.equal(request.messages.length, 1, 'phase history remains fresh');
      return response([{ type: 'text', text: 'Verified' }]);
    } });
    await agent.runAgent('Use a phase');
    assert.equal(calls, 3);
    assert.doesNotMatch(JSON.stringify(agent.messages), /PROJECT_GUIDANCE_SENTINEL/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('agent selects skills in outgoing messages while retained history stays clean, with an explicit opt-out', async () => {
  for (const skills of [true, false]) {
    let calls = 0;
    const agent = new Agent({ skills, model: 'test', tools: [], phases: false, contextStrategy: 'none', createMessage: async request => {
      calls++;
      if (skills && calls === 1) assert.match(JSON.stringify(request.messages), /skill-typescript-test\.md/);
      else assert.doesNotMatch(JSON.stringify(request.messages), /Selected skill guidance/);
      return response([{ type: 'text', text: 'done' }]);
    } });
    await agent.runAgent('Use $typescript-test');
    await agent.runAgent('hello');
    assert.deepEqual(agent.messages.map(message => message.content), ['Use $typescript-test', [{ type: 'text', text: 'done' }], 'hello', [{ type: 'text', text: 'done' }]]);
  }
});

test('summary size uses SUMMARY_TOKENS with an explicit Agent override', async () => {
  const previous = process.env.SUMMARY_TOKENS;
  try {
    process.env.SUMMARY_TOKENS = '384';
    for (const explicit of [undefined, 512]) {
      let summaries = 0;
      const agent = new Agent({ model: 'test', tools: [], skills: false, compactAt: 1, summaryTokens: explicit,
        features: [{ name: 'guidance:agent.md' }],
        initialMessages: [
          { role: 'user', content: 'Remember APRICOT ' + 'x'.repeat(5000) }, { role: 'assistant', content: 'Noted' },
          { role: 'user', content: 'Recent question' }, { role: 'assistant', content: 'Recent answer' },
        ],
        createMessage: async request => {
          if (typeof request.system === 'string' && request.system.startsWith('Summarize')) {
            summaries++;
            assert.equal(request.max_tokens, explicit ?? 384);
            return response([{ type: 'text', text: 'Remember APRICOT.' }]);
          }
          return response([{ type: 'text', text: 'done' }]);
        },
      });
      await agent.runAgent('Latest question');
      assert.equal(summaries, 1);
    }
  } finally {
    if (previous === undefined) delete process.env.SUMMARY_TOKENS;
    else process.env.SUMMARY_TOKENS = previous;
  }
});
