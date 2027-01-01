import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyOllama, verifyRuntimeContext } from '../../../src/features/ollama/index.ts';

const reply = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as typeof fetch;
test('checks the actual loaded context, rejecting absent, smaller and unverifiable allocations', async () => {
  await verifyRuntimeContext('http://localhost:11434', 'qwen', 8192, reply({ models: [{ model: 'qwen:latest', context_length: 16384 }] }));
  for (const body of [{}, { models: [] }, { models: [{ name: 'qwen', context_length: 4096 }] }, { models: [{ name: 'qwen' }] }]) {
    await assert.rejects(verifyRuntimeContext('http://localhost:11434', 'qwen', 8192, reply(body)), /No inference was sent/);
  }
  const signal = new AbortController().signal;
  await assert.rejects(verifyRuntimeContext('http://localhost:11434', 'qwen', 8192, reply({}, 500), signal), /Cannot verify/);
});
test('requires a running local endpoint and an installed model, accepting implicit latest tags', async () => {
  await verifyOllama('http://localhost:11434', 'qwen', reply({ models: [{ name: 'qwen:latest' }] }));
  await verifyOllama('http://[::1]:11434', 'qwen:4b', reply({ models: [{ model: 'qwen:4b' }] }));
  await assert.rejects(verifyOllama('https://example.invalid', 'qwen', reply({})), /local loopback/);
  await assert.rejects(verifyOllama('http://localhost:11434', 'missing', reply({ models: [{ name: 'qwen' }] })), /not installed/);
  await assert.rejects(verifyOllama('http://localhost:11434', 'qwen', reply({})), /invalid model list/);
  await assert.rejects(verifyOllama('http://localhost:11434', 'qwen', reply({}, 500)), /HTTP 500/);
  await assert.rejects(verifyOllama('http://localhost:11434', 'qwen', (async () => { throw new Error('offline'); }) as typeof fetch), /unavailable/);
  await assert.rejects(verifyOllama('http://localhost:11434', 'qwen', (async () => new Response('not json')) as typeof fetch), /invalid model list/);
});

test('lists installed local models from the tags API, deduplicates names and preserves size', async () => {
  const { listOllamaModels } = await import('../../../src/features/ollama/index.ts');
  assert.deepEqual(await listOllamaModels('http://localhost:11434', reply({ models: [{ name: 'z:9b', size: 123 }, { model: 'a:latest' }, { name: 'z:9b', size: 123 }] })), [{ name: 'a:latest' }, { name: 'z:9b', size: 123 }]);
  await assert.rejects(listOllamaModels('http://localhost:11434', reply({ models: [{ name: '\u001b[2Jbad' }] })), /invalid model list/);
});
