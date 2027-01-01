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
  for (const mode of ['none', 'own']) assert.equal(parseContextStrategy(mode), mode);
  for (const invalid of ['bad', 'ollama']) {
    assert.throws(() => parseContextStrategy(invalid), /CONTEXT_STRATEGY must be none or own/);
  }
  assert.throws(() => createContextFeature({ compactAt: 0 }), /compactAt/);
  assert.throws(() => createContextFeature({ summaryTokens: 0 }), /summaryTokens/);
});

test('none passes through requests and results without extra model calls or unsupported API fields', async () => {
  const feature = createContextFeature({ strategy: 'none', compactAt: 1 });
  const original = request();
  assert.equal(await feature.beforeModelRequest?.(original, async () => assert.fail('Unexpected compaction')), original);
  const result: Anthropic.ToolResultBlockParam = { type: 'tool_result', tool_use_id: 'x', content: 'x'.repeat(20000) };
  assert.equal(await feature.transformToolResult?.(result), result);
  assert.equal('context_management' in original, false);
  assert.equal('cache_control' in original, false);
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
  assert.equal(feature.contextCompactionVersion!(), 0);
  const compacted = await feature.beforeModelRequest!(original, summarize);
  assert.equal(feature.contextCompactionVersion!(), 1);
  assert.match(compacted.messages[0].content as string, /APRICOT/);
  assert.deepEqual(compacted.messages.slice(2), original.messages.slice(2));
  assert.ok(estimateTokens(compacted) < estimateTokens(original));
  await feature.beforeModelRequest!(original, summarize);
  assert.equal(calls, 1);
  assert.equal(feature.contextCompactionVersion!(), 1);
  assert.equal(feature.fork!('worker').contextCompactionVersion!(), 0);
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


test('forced compaction summarizes a single turn and remains active below the normal threshold', async () => {
  const feature = createContextFeature();
  const original: ModelRequest = { model: 'local', max_tokens: 100, messages: [{ role: 'user', content: 'Remember ORCHID ' + 'x'.repeat(5000) }] };
  let calls = 0;
  const summarize: ModelCall = async () => { calls++; return response('Remember ORCHID.'); };
  const compacted = await feature.compactContext!(original, summarize);
  assert.ok(estimateTokens(compacted) < estimateTokens(original));
  assert.match(JSON.stringify(compacted.messages), /ORCHID/);
  await feature.beforeModelRequest!(original, summarize);
  assert.equal(calls, 1);
});

test('forced compaction reuses the active summary across tool rounds and incrementally summarizes only new history', async () => {
  const feature = createContextFeature({ compactAt: 90000 });
  const original = request();
  const before = structuredClone(original);
  let summaries = 0;
  const summarize: ModelCall = async input => {
    summaries++;
    if (summaries > 1) {
      assert.doesNotMatch(input.messages[0].content as string, /x{100}/, 'previously summarized raw history must stay out of summary requests');
      assert.match(input.messages[0].content as string, /APRICOT/);
    }
    return response(`APRICOT remembered; progress summary ${summaries}.`);
  };
  await feature.compactContext!(original, summarize);
  await feature.compactContext!(original, summarize);
  assert.equal(summaries, 1, 'forced reuse alone must not summarize an existing summary');
  const appendRound = (id: string) => {
    original.messages.push(
      { role: 'assistant', content: [{ type: 'tool_use', id, name: 'read_file', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `result ${id}` }] },
    );
  };
  for (const id of ['a', 'b', 'c']) {
    appendRound(id);
    const active = await feature.beforeModelRequest!(original, summarize);
    assert.doesNotMatch(JSON.stringify(active.messages), /x{100}/);
    assert.equal(summaries, 1, 'small growth after compaction must not launch another summary');
  }
  assert.equal(feature.contextCompactionVersion!(), 1);
  const active = await feature.beforeModelRequest!(original, summarize);
  const compactedAgain = await feature.compactContext!(active, summarize);
  assert.equal(summaries, 2);
  appendRound('d');
  const reused = await feature.beforeModelRequest!(original, summarize);
  assert.equal(summaries, 2);
  assert.deepEqual(reused.messages.slice(0, 2), compactedAgain.messages.slice(0, 2));
  assert.deepEqual(reused.messages.slice(-4), original.messages.slice(-4));
  assert.deepEqual(original.messages.slice(0, before.messages.length), before.messages);
});

test('request window compacts a long single turn before inference and preserves the exact task and latest tool pair', async () => {
  const feature = createContextFeature({ compactAt: 90000, maxInputTokens: 1500, summaryTokens: 100 });
  const original: ModelRequest = { model: 'test', max_tokens: 100, system: 'policy', messages: [
    { role: 'user', content: 'Fix APRICOT. Do not change the public API.' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'old', name: 'read_file', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'old', content: 'x'.repeat(16000) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'latest', name: 'read_file', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'latest', content: 'latest diagnostic' }] },
  ] };
  const before = structuredClone(original);
  let calls = 0;
  const active = await feature.beforeModelRequest!(original, async input => {
    calls++;
    assert.ok(estimateTokens(input) <= 1500, 'summary requests must also fit');
    return response('APRICOT requires repair; no changes have been verified.');
  });
  assert.ok(calls > 1, 'oversized history must be summarized in bounded chunks');
  assert.ok(estimateTokens(active) <= 1500);
  assert.ok(active.messages.some(message => message.content === original.messages[0].content));
  assert.deepEqual(active.messages.slice(-2), original.messages.slice(-2));
  assert.deepEqual(original, before);
  await feature.beforeModelRequest!(original, async () => assert.fail('Reuse cached summary'));
});

test('a task that cannot fit pauses without summarizing away the user requirements', async () => {
  const feature = createContextFeature({ maxInputTokens: 500 });
  const original: ModelRequest = { model: 'test', max_tokens: 100, messages: [{ role: 'user', content: 'requirement '.repeat(1000) }] };
  await assert.rejects(async () => feature.beforeModelRequest!(original, async () => assert.fail('Cannot summarize the only task')), /Agent paused/);
  assert.equal(feature.contextCompactionVersion!(), 0);
});
