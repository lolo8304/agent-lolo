import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { isToolXMLParseError, recoverToolCall, ModelToolCallError } from '../../../src/features/model-recovery/index.ts';
import type { ModelRequest } from '../../../src/features/feature.ts';

const request: ModelRequest = { model: 'local', max_tokens: 10, messages: [{ role: 'user', content: 'tool' }], tools: [{ name: 'read_file', input_schema: { type: 'object' } }] };
const parserError = () => Anthropic.APIError.generate(500, { error: { type: 'api_error', message: 'XML syntax error on line 3: element <function> closed by </parameter>' } }, undefined, new Headers());
const response = { content: [], stop_reason: 'end_turn' } as unknown as Anthropic.Message;

test('recognizes the actual SDK error and excludes other failures', () => {
  assert.equal(isToolXMLParseError(parserError()), true);
  for (const error of [null, 'XML syntax error', new Error('XML syntax error'), Object.assign(new Error('XML syntax error'), { status: 500 }), Object.assign(new Error('XML syntax error in function'), { status: 400 }), Object.assign(new Error('unavailable'), { status: 500 })]) {
    assert.equal(isToolXMLParseError(error), false);
  }
});

test('does not retry generic server errors, connection failures, or requests without tools', async () => {
  for (const [input, error] of [[request, new Error('offline')], [request, Object.assign(new Error('unavailable'), { status: 500 })], [{ ...request, tools: undefined }, parserError()]] as const) {
    let calls = 0;
    await assert.rejects(recoverToolCall(input, async () => { calls++; throw error; }));
    assert.equal(calls, 1);
  }
});

test('bounds retries and retains the original error as cause', async () => {
  let calls = 0;
  const retries: number[] = [];
  await assert.rejects(recoverToolCall(request, async () => { calls++; throw parserError(); }, async attempt => { retries.push(attempt); }), error => error instanceof ModelToolCallError && error.cause instanceof Anthropic.APIError);
  assert.equal(calls, 3);
  assert.deepEqual(retries, [1, 2]);
});

test('corrects system blocks without mutating the request and returns the successful response', async () => {
  for (const system of [undefined, 'original system', [{ type: 'text' as const, text: 'original system' }]]) {
    const input = { ...request, system };
    const original = JSON.stringify(input);
    let calls = 0;
    const result = await recoverToolCall(input, async current => {
      if (++calls === 1) throw parserError();
      assert.equal(current.temperature, 0);
      assert.match(JSON.stringify(current.system), /valid tool call/);
      assert.equal(current.messages, input.messages);
      return response;
    });
    assert.equal(result, response);
    assert.equal(JSON.stringify(input), original);
  }
});
