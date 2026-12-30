import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preloadOllama } from '../../../src/features/ollama/preload.ts';

test('preload sends an empty local generation and requests indefinite retention', async () => {
  await preloadOllama('http://localhost:11434', 'qwen3.5:9b', (async (url, options) => {
    assert.equal(String(url), 'http://localhost:11434/api/generate');
    assert.equal(options?.method, 'POST');
    assert.equal(options?.redirect, 'error');
    assert.deepEqual(JSON.parse(options?.body as string), { model: 'qwen3.5:9b', keep_alive: -1, stream: false });
    return Response.json({ done: true, response: '' });
  }) as typeof fetch);
});

test('preload rejects remote endpoints and reports HTTP, JSON, server and cancellation failures', async () => {
  await assert.rejects(preloadOllama('https://example.invalid', 'model'), /local loopback/);
  await assert.rejects(preloadOllama('http://localhost:11434', 'model', (async () => new Response('', { status: 503 })) as typeof fetch), /HTTP 503/);
  await assert.rejects(preloadOllama('http://localhost:11434', 'model', (async () => new Response('bad JSON')) as typeof fetch), /invalid JSON/);
  await assert.rejects(preloadOllama('http://localhost:11434', 'model', (async () => Response.json({ error: 'insufficient memory' })) as typeof fetch), /insufficient memory/);
  await assert.rejects(preloadOllama('http://localhost:11434', 'model', (async () => { throw new Error('offline'); }) as typeof fetch), /preload failed/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(preloadOllama('http://localhost:11434', 'model', (async () => { throw new Error('cancelled'); }) as typeof fetch, controller.signal), { name: 'AbortError' });
});
