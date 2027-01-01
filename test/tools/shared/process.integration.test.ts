import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runProcess } from '../../../src/tools/shared/process.ts';

test('process runner passes literal arguments and stdin without shell evaluation', async () => {
  const result = await runProcess(process.execPath, ['-e', 'process.stdout.write(process.argv[1]); process.stdin.on("data", b => process.stderr.write(b));', '$(should-not-run)'], { input: 'input', timeoutMs: 5000 });
  assert.equal(result.stdout, '$(should-not-run)');
  assert.equal(result.stderr, 'input');
});

test('process runner enforces failures, missing binaries, timeout and output limits', async () => {
  await assert.rejects(runProcess(process.execPath, ['-e', 'process.stderr.write("failed");process.exit(7)']), /exited 7: failed/);
  await assert.rejects(runProcess('missing-harness-program-12345', []), /ENOENT/);
  await assert.rejects(runProcess(process.execPath, ['-e', 'setInterval(()=>{},100)'], { timeoutMs: 30 }), /timed out/);
  await assert.rejects(runProcess(process.execPath, ['-e', 'process.stdout.write("x".repeat(2000000))']), /output limit/);
});

test('browser/plugin diagnostics are sanitized across output chunks before display callbacks', async () => {
  const displayed: string[] = [];
  const result = await runProcess(process.execPath, ['-e', 'process.stderr.write("before\\x1b]52;c;");setTimeout(()=>process.stderr.write("payload\\x07after"),20)'], { onStderr: text => displayed.push(text) });
  assert.equal(displayed.join(''), 'beforeafter');
  // Machine/protocol data stays raw internally; only the display path is filtered.
  assert.match(result.stderr, /payload/);
});

test('timeouts terminate programs that ignore SIGTERM instead of waiting indefinitely', async () => {
  const started = Date.now();
  await assert.rejects(runProcess(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});setTimeout(()=>process.exit(0),400)'], { timeoutMs: 80 }), /timed out/);
  assert.ok(Date.now() - started < 300, 'Runner must return near its deadline, not after the program exits itself');
});

test('cancellation waits for inherited descendant pipes to close instead of leaving the child running', { timeout: 5000 }, async () => {
  const { captureProcess } = await import('../../../src/tools/shared/process.ts');
  const controller = new AbortController();
  const started = Date.now();
  const result = await captureProcess(process.execPath, ['-e', `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', 'setTimeout(()=>{},2500)'], { stdio: ['ignore', 1, 2] });
    process.stderr.write('ready');
    setInterval(()=>{},100);
  `], { signal: controller.signal, onStderr: () => controller.abort() });
  assert.equal(result.status, 'cancelled');
  assert.equal(result.signal, 'SIGKILL');
  assert.match(result.stderr, /ready/);
  assert.ok(Date.now() - started < 1500, 'the descendant must not hold captured pipes open until its natural exit');
});

test('captured Unicode output respects the byte allowance when the process exceeds its limit', async () => {
  const { captureProcess } = await import('../../../src/tools/shared/process.ts');
  const result = await captureProcess(process.execPath, ['-e', 'process.stdout.write("🌍".repeat(600000))']);
  assert.equal(result.status, 'failed');
  assert.match(result.error!, /output limit/);
  assert.ok(Buffer.byteLength(result.stdout) <= 1024 * 1024);
});

test('an escaped descendant cannot hold a cancelled task open through inherited output pipes', { timeout: 5000 }, async () => {
  const { captureProcess } = await import('../../../src/tools/shared/process.ts');
  const controller = new AbortController();
  let descendant: number | undefined;
  const started = Date.now();
  try {
    const result = await captureProcess(process.execPath, ['-e', `
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},2000)'], { detached: true, stdio: ['ignore', 1, 2] });
      process.stderr.write('descendant:' + child.pid);
      setInterval(()=>{},100);
    `], { signal: controller.signal, onStderr: text => {
      const match = /descendant:(\d+)/.exec(text);
      if (match) { descendant = Number(match[1]); controller.abort(); }
    } });
    assert.equal(result.status, 'cancelled');
    assert.ok(Date.now() - started < 1500, 'closing owned pipes must not wait for an escaped process to exit');
  } finally {
    if (descendant) { try { process.kill(descendant, 'SIGKILL'); } catch { /* Fixture already exited. */ } }
  }
});
