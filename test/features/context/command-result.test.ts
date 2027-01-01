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
