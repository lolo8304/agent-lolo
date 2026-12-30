import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOllamaDiagnostics, modelIsLoaded } from '../../../src/features/ollama/diagnostics.ts';
import type { ModelRequest } from '../../../src/features/feature.ts';

const request: ModelRequest = { model: 'local:latest', max_tokens: 100, system: 'System prompt', messages: [{ role: 'user', content: 'Hello' }] };
const reply = (body: unknown) => (async () => Response.json(body)) as typeof fetch;
const tick = () => new Promise(resolve => setImmediate(resolve));

test('diagnostics identify loaded models only from a successful local API observation', async () => {
  assert.equal(await modelIsLoaded('http://localhost:11434', 'local', reply({ models: [{ name: 'local:latest' }] })), true);
  assert.equal(await modelIsLoaded('http://localhost:11434', 'local', reply({ models: [] })), false);
  assert.equal(await modelIsLoaded('http://localhost:11434', 'local', reply({ models: [{}] })), undefined);
  assert.equal(await modelIsLoaded('http://localhost:11434', 'local', reply({})), undefined);
  assert.equal(await modelIsLoaded('https://example.invalid', 'local', (() => { throw new Error('must not fetch remote'); }) as typeof fetch), undefined);
  assert.equal(await modelIsLoaded('http://localhost:11434', 'local', (async () => new Response('', { status: 500 })) as typeof fetch), undefined);
});

test('first-request diagnostics are verbose-only, measured and shared across phase forks', async () => {
  const output: string[] = [];
  let level = 1;
  let time = 0;
  const feature = createOllamaDiagnostics({ baseURL: 'http://localhost:11434', verbosity: () => level, streaming: false, write: value => output.push(value), fetcher: reply({ models: [] }), now: () => time });
  await feature.onModelStart?.(request);
  await tick();
  assert.ok(output.some(value => value.includes('not loaded')));
  assert.ok(output.some(value => value.includes('Regular mode waits')));
  assert.ok(output.some(value => value.includes('approximately')));
  time = 1500;
  feature.onModelFirstToken?.();
  await feature.onModelEnd?.();
  assert.ok(output.some(value => value.includes('1.50s')));
  const count = output.length;
  await feature.fork!('phase').onModelStart?.(request);
  assert.equal(output.length, count);
  level = 0;
  await feature.onModelStart?.({ ...request, model: 'other' });
  assert.equal(output.length, count);
});

test('load probes do not block requests and never print after completion or interruption', async () => {
  const output: string[] = [];
  const waiting = Promise.withResolvers<Response>();
  const feature = createOllamaDiagnostics({ baseURL: 'http://localhost:11434', verbosity: () => 1, streaming: true, write: value => output.push(value), fetcher: (() => waiting.promise) as typeof fetch });
  await feature.onModelStart?.(request);
  assert.equal(output.length, 1);
  await feature.onModelEnd?.();
  const count = output.length;
  waiting.resolve(Response.json({ models: [] }));
  await tick();
  assert.equal(output.length, count);
});
