import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTool, tools } from '../../../src/tools.ts';
import { runTools } from '../../../src/run-tools.ts';
import { createGuardRailsFeature } from '../../../src/features/guard-rails/index.ts';
import { runValidatedScript } from '../../../src/tools/shared/validated-script.ts';
import type { CapturedProcessResult } from '../../../src/tools/shared/process.ts';

const success: CapturedProcessResult = { status: 'passed', exitCode: 0, signal: null, stdout: '', stderr: '', durationMs: 8 };
const script = { name: 'run_python' as const, language: 'python' as const, executable: 'python3', syntaxArgs: ['-c', 'syntax'], executionArgs: ['-'], code: 'print(1)', args: [], timeoutMs: 20 };

test('syntax validation consumes the same deadline instead of granting execution another full timeout', async () => {
  let time = 0;
  let calls = 0;
  const result = await runValidatedScript(script, async (_binary, _args, options) => {
    if (++calls === 1) { time = 8; return success; }
    assert.equal(options?.timeoutMs, 12);
    return { ...success, stdout: 'executed' };
  }, () => time);
  assert.equal(result.stdout, 'executed');
  assert.equal(result.syntaxValidated, true);
  assert.equal(calls, 2);
});

test('an exhausted syntax-stage deadline never starts script execution', async () => {
  let time = 0, calls = 0;
  await assert.rejects(runValidatedScript(script, async () => {
    if (++calls > 1) assert.fail('Execution started after the deadline');
    time = 21;
    return success;
  }, () => time), error => {
    const value = JSON.parse((error as Error).message);
    assert.equal(value.status, 'timed_out');
    assert.equal(value.syntaxValidated, true);
    assert.match(value.error, /execution did not start/);
    return true;
  });
  assert.equal(calls, 1);
});

test('unavailable interpreters return syntax-stage errors and never attempt execution', async () => {
  let calls = 0;
  await assert.rejects(runValidatedScript(script, async () => {
    calls++;
    return { ...success, status: 'failed', exitCode: null, error: 'spawn python3 ENOENT' };
  }, () => 0), error => {
    const value = JSON.parse((error as Error).message);
    assert.equal(value.stage, 'syntax');
    assert.equal(value.syntaxValidated, false);
    assert.match(value.error, /ENOENT/);
    return true;
  });
  assert.equal(calls, 1);
});

test('script schemas reject flags, invalid module modes, NUL arguments and oversized timeouts before spawning', async () => {
  for (const name of ['run_python', 'run_javascript']) {
    for (const input of [ { code: 'pass', flags: ['-e'] }, { code: 'pass', timeoutMs: 20001 }, { code: '' }, { code: 'pass', args: ['bad\0arg'] }, { code: 'pass', moduleMode: 'esm' } ]) {
      const result = await runTool({ id: 'invalid', name, input }, tools);
      assert.equal(result.is_error, true);
      assert.match(result.content as string, /(?:unrecognized|invalid|too_|Too)/i);
    }
  }
});

test('scripts require execute approval and denied calls never invoke an interpreter', async () => {
  let prompts = 0;
  const results = await runTools(['run_python', 'run_javascript'].map(name => ({ type: 'tool_use', caller: { type: 'direct' as const }, id: name, name, input: { code: 'must not execute' } })), {
    tools, features: [createGuardRailsFeature({ mode: 'simple', confirm: async () => { prompts++; return 'deny'; } })],
  });
  assert.equal(prompts, 2);
  assert.ok(results.every(result => result.is_error && /denied by guard rails/.test(result.content as string)));
});

test('recognized destructive scripts still need fresh deletion approval even in off mode', async () => {
  let prompts = 0;
  const guard = createGuardRailsFeature({ mode: 'off', confirm: async call => { prompts++; assert.equal(call.alwaysConfirm, true); return 'deny'; } });
  for (const [name, code] of [['run_python', 'import os; os.remove("fixture")'], ['run_javascript', 'fs.rmSync("fixture")']]) {
    const tool = tools.find(tool => tool.definition.name === name)!;
    await assert.rejects(tool.run({ code }), /one-time confirmation/);
    for (let attempt = 0; attempt < 2; attempt++) {
      const results = await runTools([{ type: 'tool_use', caller: { type: 'direct' as const }, id: name, name, input: { code } }], { tools, features: [guard] });
      assert.equal(results[0].is_error, true);
      assert.match(results[0].content as string, /denied/);
    }
  }
  assert.equal(prompts, 4);
});
