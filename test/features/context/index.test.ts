import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { createContextFeature, estimateTokens, parseContextStrategy } from '../../../src/features/context/index.ts';
import type { ModelRequest, ModelCall } from '../../../src/features/feature.ts';

const request = (): ModelRequest => ({ model: 'local', max_tokens: 100, system: 'stable', messages: [
  { role: 'user', content: 'Remember APRICOT ' + 'x'.repeat(3000) },
  { role: 'assistant', content: 'Noted' },
  { role: 'user', content: 'Recent question' },
  { role: 'assistant', content: [{ type: 'tool_use', id: 'tool', name: 'read_file', input: {} }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool', content: 'result' }] },
  { role: 'assistant', content: 'Recent answer' },
  { role: 'user', content: 'Latest question' },
] });
const response = (text: string, stop_reason = 'end_turn') => ({ content: [{ type: 'text', text }], stop_reason } as Anthropic.Message);

test('validates strategies and limits', () => {
  assert.equal(parseContextStrategy(), 'own');
  for (const mode of ['none', 'own', 'ollama']) assert.equal(parseContextStrategy(mode), mode);
  assert.throws(() => parseContextStrategy('bad'), /CONTEXT_STRATEGY/);
  assert.throws(() => createContextFeature({ compactAt: 0 }), /compactAt/);
  assert.throws(() => createContextFeature({ summaryTokens: 0 }), /summaryTokens/);
});

test('none and ollama pass through requests and results without extra model calls or unsupported API fields', async () => {
  for (const strategy of ['none', 'ollama'] as const) {
    const feature = createContextFeature({ strategy, compactAt: 1 });
    const original = request();
    assert.equal(await feature.beforeModelRequest?.(original, async () => assert.fail('Unexpected compaction')), original);
    const result: Anthropic.ToolResultBlockParam = { type: 'tool_result', tool_use_id: 'x', content: 'x'.repeat(20000) };
    assert.equal(await feature.transformToolResult?.(result), result);
    assert.equal('context_management' in original, false);
    assert.equal('cache_control' in original, false);
  }
});

test('own summarizes older complete turns once, keeps recent tool pairs intact, and retains original history', async () => {
  const feature = createContextFeature({ strategy: 'own', compactAt: 100, summaryTokens: 50 });
  const original = request();
  const before = JSON.stringify(original);
  let calls = 0;
  const summarize: ModelCall = async input => {
    calls++;
    assert.equal(input.max_tokens, 50);
    assert.equal(input.tools, undefined);
    assert.match(input.messages[0].content as string, /APRICOT/);
    return response('The user asked to remember APRICOT.');
  };
  const compacted = await feature.beforeModelRequest!(original, summarize);
  assert.match(compacted.messages[0].content as string, /APRICOT/);
  assert.deepEqual(compacted.messages.slice(2), original.messages.slice(2));
  assert.ok(estimateTokens(compacted) < estimateTokens(original));
  await feature.beforeModelRequest!(original, summarize);
  assert.equal(calls, 1);
  assert.equal(JSON.stringify(original), before);
  const result = await feature.transformToolResult!({ type: 'tool_result', tool_use_id: 'x', content: 'x'.repeat(20000) });
  assert.ok((result.content as string).length <= 12000);
  const structured: Anthropic.ToolResultBlockParam = { type: 'tool_result', tool_use_id: 'x', content: [] };
  assert.equal(await feature.transformToolResult!(structured), structured);
});

test('own skips small or short histories and rejects incomplete summaries without changing history', async () => {
  const original = request();
  const small = createContextFeature();
  assert.equal(await small.beforeModelRequest!(original, async () => assert.fail('No summary needed')), original);
  const feature = createContextFeature({ compactAt: 1 });
  const short = { ...original, messages: original.messages.slice(2) };
  assert.equal(await feature.beforeModelRequest!(short, async () => assert.fail('Too few turns')), short);
  for (const output of [response('', 'end_turn'), response('partial', 'max_tokens')]) {
    await assert.rejects(async () => feature.beforeModelRequest!(original, async () => output), /incomplete/);
  }
  assert.equal(await feature.beforeModelRequest!(original, async () => response('x'.repeat(10000))), original);
});
