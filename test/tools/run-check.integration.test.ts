import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTool, tools } from '../../src/tools.ts';

const invoke = (args: string[], timeoutMs = 1000) => runTool({ id: 'check', name: 'run_check', input: {
  executable: process.execPath, args, target: 'fixture', cwd: '.', timeoutMs,
} }, tools);

test('verification executes literal arguments and records both diagnostics and completion', async () => {
  const result = await invoke(['-e', 'process.stdout.write(process.argv[1]);process.stderr.write("summary");', '$(never-execute)']);
  assert.equal(result.is_error, undefined);
  const value = JSON.parse(result.content as string);
  assert.equal(value.status, 'passed');
  assert.equal(value.exitCode, 0);
  assert.equal(value.stdout, '$(never-execute)');
  assert.equal(value.stderr, 'summary');
  assert.equal(value.target, 'fixture');
  assert.ok(value.durationMs >= 0);
});

test('verification failures and timeouts remain tool errors with structured output', async () => {
  for (const [args, timeoutMs, status, exitCode] of [
    [['-e', 'process.stderr.write("first diagnostic\\n");process.exit(7)'], 1000, 'failed', 7],
    [['-e', 'console.log("assertions passed but still running");setInterval(()=>{},100)'], 250, 'timed_out', null],
  ] as const) {
    const result = await invoke([...args], timeoutMs);
    assert.equal(result.is_error, true);
    const value = JSON.parse(result.content as string);
    assert.equal(value.status, status);
    assert.equal(value.exitCode, exitCode);
    if (status === 'timed_out') assert.match(value.stdout, /assertions passed/);
    else assert.match(value.stderr, /first diagnostic/);
  }
});
