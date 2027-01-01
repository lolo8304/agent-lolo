import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/agent.ts';

test('model transport uses a ten-minute default and honors MODEL_TIMEOUT_MS', async t => {
  const { modelServer, MODEL } = await import('./support/model-server.ts');
  const fixture = await modelServer({ hello: {} });
  const previous = process.env.MODEL_TIMEOUT_MS;
  const fetcher = globalThis.fetch;
  const timeouts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (String(url).endsWith('/v1/messages')) timeouts.push(headers.get('x-stainless-timeout')!);
    return fetcher(url, init);
  });
  try {
    for (const streaming of [false, true]) for (const value of [undefined, '300000']) {
      if (value === undefined) delete process.env.MODEL_TIMEOUT_MS;
      else process.env.MODEL_TIMEOUT_MS = value;
      const agent = new Agent({ model: MODEL, baseURL: fixture.url, streaming, skills: false, tools: [], phases: false, contextStrategy: 'none' });
      await agent.runAgent('hello');
    }
    assert.deepEqual(timeouts, ['600', '300', '600', '300']);
    assert.equal(fixture.requests.length, 4);
  } finally {
    if (previous === undefined) delete process.env.MODEL_TIMEOUT_MS;
    else process.env.MODEL_TIMEOUT_MS = previous;
    await fixture.close();
  }
});

test('configured model deadline aborts a slow response without retrying or keeping an incomplete turn', async () => {
  const { modelServer, MODEL } = await import('./support/model-server.ts');
  const fixture = await modelServer({ hello: {} }, { responseDelayMs: 500 });
  const previous = process.env.MODEL_TIMEOUT_MS;
  try {
    process.env.MODEL_TIMEOUT_MS = '100';
    const agent = new Agent({ model: MODEL, baseURL: fixture.url, skills: false, tools: [], phases: false, contextStrategy: 'none' });
    await assert.rejects(agent.runAgent('hello'), /timed out/i);
    assert.equal(fixture.requests.length, 1);
    assert.equal(agent.messages.length, 0);
  } finally {
    if (previous === undefined) delete process.env.MODEL_TIMEOUT_MS;
    else process.env.MODEL_TIMEOUT_MS = previous;
    await fixture.close();
  }
});

test('profile transport checks the loaded context after preload and sends no inference on mismatch', async () => {
  const { modelServer, MODEL } = await import('./support/model-server.ts');
  for (const contextLength of [4096, 16384]) {
    const fixture = await modelServer({ hello: {} }, { contextLength });
    try {
      const agent = new Agent({ profile: 'local-small', model: MODEL, baseURL: fixture.url, skills: false, tools: [], features: [{ name: 'guidance:agent.md' }] });
      if (contextLength === 4096) {
        await assert.rejects(agent.runAgent('hello'), /No inference was sent/);
        assert.equal(fixture.requests.length, 0);
      } else {
        await agent.runAgent('hello');
        await agent.runAgent('hello');
        assert.equal(fixture.requests.length, 2);
      }
      assert.equal(fixture.preloads.length, 1);
      assert.deepEqual(fixture.errors, []);
    } finally { await fixture.close(); }
  }
});

test('default library transport preloads its model once before sending conversation requests', async () => {
  const { modelServer, MODEL } = await import('./support/model-server.ts');
  const fixture = await modelServer({ hello: {} });
  try {
    const agent = new Agent({ model: MODEL, baseURL: fixture.url, skills: false, tools: [], phases: false, contextStrategy: 'none' });
    await agent.runAgent('hello');
    await agent.runAgent('hello');
    assert.equal(fixture.preloads.length, 1);
    assert.equal(fixture.preloads[0].keep_alive, -1);
    assert.equal(fixture.requests.length, 2);
    assert.deepEqual(fixture.errors, []);
  } finally { await fixture.close(); }
});

for (const streaming of [false, true]) for (const textBeforeTools of [false, true]) {
  test(`${streaming ? 'streaming' : 'regular'} transport checkpoints sessions from ${textBeforeTools ? 'text alongside tools' : 'the final text after tool-only responses'}`, async () => {
    const { mkdtemp, readFile, readdir, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { z } = await import('zod');
    const { Session } = await import('../src/features/sessions/index.ts');
    const { defineTool } = await import('../src/tools.ts');
    const { modelServer, MODEL } = await import('./support/model-server.ts');
    const home = await mkdtemp(join(tmpdir(), 'harness-stream-session-'));
    const fixture = await modelServer({ probe: { tool: 'read_file', input: {}, toolResponseText: textBeforeTools ? 'I will inspect the fixture.' : undefined } });
    try {
      const session = await Session.open({ home, model: MODEL });
      const path = join(home, 'sessions', session.data.id, 'context.json');
      let resultCheckpoint = false;
      const tool = defineTool({ name: 'read_file', description: 'Inspect synthetic session checkpoint state.', schema: z.object({}).strict(), permission: 'read',
        run: async () => {
          const files = await readdir(join(home, 'sessions'));
          assert.equal(files.length, textBeforeTools ? 1 : 0);
          if (textBeforeTools) {
            const saved = JSON.parse(await readFile(path, 'utf8'));
            assert.equal(saved.messages.length, 2);
            assert.match(JSON.stringify(saved.messages[1]), /I will inspect the fixture/);
            assert.match(JSON.stringify(saved.messages[1]), /tool_use/);
          }
          return 'fixture result';
        },
      });
      const agent = new Agent({ model: MODEL, baseURL: fixture.url, streaming, skills: false, tools: [tool], phases: false, contextStrategy: 'none',
        features: [{ name: 'guidance:agent.md', authorizeTool: () => true }],
        onHistoryChange: async messages => {
          await session.save(messages);
          const last = messages.at(-1);
          if (textBeforeTools && last?.role === 'user' && Array.isArray(last.content) && last.content.some(block => block.type === 'tool_result')) {
            const saved = JSON.parse(await readFile(path, 'utf8'));
            assert.deepEqual(saved.messages, messages);
            resultCheckpoint = true;
          }
        },
      });
      await agent.runAgent('probe');
      const saved = JSON.parse(await readFile(path, 'utf8'));
      assert.equal(saved.messages.length, 4);
      assert.deepEqual(saved.messages, agent.messages);
      assert.equal(saved.title, 'probe');
      assert.equal(resultCheckpoint, textBeforeTools);
      assert.equal(fixture.requests[0].stream, streaming || undefined);
      assert.equal(fixture.results.get('probe')?.is_error, undefined);
      assert.deepEqual(fixture.errors, []);
    } finally { await fixture.close(); await rm(home, { recursive: true, force: true }); }
  });
}
