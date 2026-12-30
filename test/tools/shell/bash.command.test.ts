import { test } from 'node:test';
import assert from 'node:assert/strict';
import runShell from '../../../src/tools/shell/bash.command.ts';
import { runTool } from '../../../src/tools.ts';

test('captures shell stdout and stderr', async () => {
  assert.deepEqual(await runShell.run({ command: 'printf hello; printf diagnostic >&2' }), {
    stdout: 'hello', stderr: 'diagnostic', exitCode: 0, signal: null,
  });
});

test('returns nonzero exits as tool errors with output', async () => {
  const result = await runTool({ id: 'shell', name: 'bash', input: { command: 'printf failed >&2; exit 7' } }, [runShell]);
  assert.equal(result.is_error, true);
  const content = JSON.parse(result.content as string);
  assert.equal(content.exitCode, 7);
  assert.equal(content.stderr, 'failed');
});

test('enforces shell timeout', async () => {
  await assert.rejects(runShell.run({ command: 'exec sleep 5', timeoutMs: 30 }), /SIGTERM/);
});
