import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { cost } from '../../../src/features/context/usage.ts';

test('reports local API cost as zero and calculates explicitly supplied per-million rates', () => {
  const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 } as Anthropic.Usage;
  assert.deepEqual(cost(usage), { prompt: 160, output: 20, cached: 50, tokens: 180, dollars: 0 });
  assert.equal(cost(usage, { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 }).dollars, 0.0002175);
  assert.equal(cost({ input_tokens: 1, output_tokens: 2 } as Anthropic.Usage).tokens, 3);
  assert.throws(() => cost(usage, { input: -1, output: 0, cacheRead: 0, cacheWrite: 0 }), /Invalid token prices/);
});
