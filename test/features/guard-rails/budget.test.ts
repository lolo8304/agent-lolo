import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { budget, BudgetPausedError, MAX_STEPS, MAX_TOKENS } from '../../../src/features/guard-rails/budget.ts';

const usage = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite,
} as Anthropic.Usage);

test('defaults to 25 model calls and 300000 task tokens', () => {
  const task = budget();
  assert.equal(MAX_STEPS, 25);
  assert.equal(MAX_TOKENS, 300000);
  assert.equal(task.remainingTokens, 300000);
  task.recordUsage(undefined);
  task.recordUsage({ input_tokens: 2, output_tokens: 3 } as Anthropic.Usage);
  assert.equal(task.tokens, 5);
  for (let step = 0; step < 25; step++) task.beforeModelCall();
  assert.equal(task.steps, 25);
  assert.match(task.pauseReason()!, /step limit/);
  assert.throws(() => task.beforeModelCall(), BudgetPausedError);
});

test('counts input, output, and cached input tokens and pauses at the boundary', () => {
  const task = budget({ maxSteps: 5, maxTaskTokens: 10 });
  task.beforeModelCall();
  task.recordUsage(usage(2, 3, 4, 1));
  assert.equal(task.tokens, 10);
  assert.equal(task.remainingTokens, 0);
  assert.match(task.pauseReason()!, /token limit/);
  assert.throws(() => task.beforeModelCall(), error => error instanceof BudgetPausedError && error.steps === 1 && error.tokens === 10);
});

test('rejects invalid limits and usage counters', () => {
  for (const value of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() => budget({ maxSteps: value }), /positive safe integer/);
    assert.throws(() => budget({ maxTaskTokens: value }), /positive safe integer/);
    if (value !== 0) assert.throws(() => budget().recordUsage(usage(value, 0)), /Invalid model token usage/);
  }
});


test('successful compaction resets tokens and model steps', () => {
  const task = budget({ maxSteps: 2, maxTaskTokens: 10 });
  task.beforeModelCall();
  task.recordUsage(usage(10, 0));
  task.beforeModelCall(true);
  task.recordUsage(usage(20, 1));
  task.resetAfterCompaction(3);
  assert.equal(task.tokens, 3);
  assert.equal(task.remainingTokens, 7);
  assert.equal(task.steps, 0);
  task.beforeModelCall();
  assert.equal(task.steps, 1);
  assert.throws(() => task.resetAfterCompaction(-1), /Invalid compressed/);
});
