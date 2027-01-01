import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCommandResult } from '../../../src/features/context/command-result.ts';
import { createContextFeature } from '../../../src/features/context/index.ts';

test('command clipping preserves valid JSON, exit status and final failure instead of hiding the tail', async () => {
  const content = JSON.stringify({ stdout: 'START\n' + 'x'.repeat(9000) + '\nFINAL TEST FAILURE', stderr: 'ERR\n' + '🌍\n'.repeat(6000) + '\nLAST ERROR', exitCode: 1, signal: 'SIGTERM' });
  const feature = createContextFeature({ maxResult: 1000, structuredResults: true });
  const result = await feature.transformToolResult!({ type: 'tool_result', tool_use_id: 'check', is_error: true, content });
  assert.ok((result.content as string).length <= 1000);
  const parsed = JSON.parse(result.content as string);
  assert.equal(parsed.exitCode, 1); assert.equal(parsed.signal, 'SIGTERM'); assert.equal(parsed.truncated, true);
  assert.match(parsed.stdout, /START.*cut.*FINAL TEST FAILURE/s);
  assert.match(parsed.stderr, /LAST ERROR/);
  assert.equal(result.is_error, true);
  for (const value of ['tiny', 'x'.repeat(1000), JSON.stringify({ stdout: 'x'.repeat(1000) }), 'null']) assert.equal(fitCommandResult(value, 256), undefined);
  assert.ok(fitCommandResult(JSON.stringify({ stdout: 'x'.repeat(1000), stderr: '', exitCode: 0 }), 256));
});

test('standard result fitting preserves verification status and target with the final diagnostic', async () => {
  const feature = createContextFeature({ maxResult: 1000 });
  const result = await feature.transformToolResult!({ type: 'tool_result', tool_use_id: 'check', is_error: true, content: JSON.stringify({
    stdout: 'first error\n' + 'x'.repeat(12000) + '\nFAIL final summary', stderr: '', exitCode: 1, status: 'failed', target: 'unit tests', durationMs: 25,
  }) });
  const value = JSON.parse(result.content as string);
  assert.equal(value.status, 'failed');
  assert.equal(value.target, 'unit tests');
  assert.equal(value.durationMs, 25);
  assert.match(value.stdout, /first error.*FAIL final summary/s);
});

test('the smallest result allowance still retains structured status for long verification labels', async () => {
  const feature = createContextFeature({ maxResult: 256 });
  const result = await feature.transformToolResult!({ type: 'tool_result', tool_use_id: 'check', is_error: true, content: JSON.stringify({
    stdout: 'x'.repeat(10000), stderr: 'y'.repeat(10000), exitCode: 1, status: 'failed', target: 't'.repeat(120), durationMs: 100000,
  }) });
  assert.ok((result.content as string).length <= 256);
  const value = JSON.parse(result.content as string);
  assert.equal(value.status, 'failed');
  assert.equal(value.exitCode, 1);
  assert.equal(value.targetTruncated, true);
});

test('clipping script diagnostics retains the failed stage and syntax validation outcome', async () => {
  const feature = createContextFeature({ maxResult: 256 });
  const result = await feature.transformToolResult!({ type: 'tool_result', tool_use_id: 'script', is_error: true, content: JSON.stringify({
    stdout: 'x'.repeat(10000), stderr: 'first\n' + 'x'.repeat(10000) + '\nlast', exitCode: 1, status: 'failed', stage: 'execution', syntaxValidated: true, language: 'javascript', durationMs: 25,
  }) });
  const value = JSON.parse(result.content as string);
  assert.equal(value.stage, 'execution');
  assert.equal(value.syntaxValidated, true);
  assert.equal(value.status, 'failed');
});
