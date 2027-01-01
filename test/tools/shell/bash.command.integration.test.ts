import { test } from 'node:test';
import assert from 'node:assert/strict';
import runShell from '../../../src/tools/shell/bash.command.ts';
import { runTool } from '../../../src/tools.ts';

test('captures shell stdout and stderr', async () => {
  const value = await runShell.run({ command: 'printf hello; printf diagnostic >&2' }) as { stdout: string; stderr: string; exitCode: number; status: string };
  assert.equal(value.stdout, 'hello');
  assert.equal(value.stderr, 'diagnostic');
  assert.equal(value.exitCode, 0);
  assert.equal(value.status, 'passed');
});

test('returns nonzero exits as tool errors with output', async () => {
  const result = await runTool({ id: 'shell', name: 'bash', input: { command: 'printf failed >&2; exit 7' } }, [runShell]);
  assert.equal(result.is_error, true);
  const content = JSON.parse(result.content as string);
  assert.equal(content.exitCode, 7);
  assert.equal(content.stderr, 'failed');
});

test('enforces shell timeout', async () => {
  await assert.rejects(runShell.run({ command: 'exec sleep 5', timeoutMs: 30 }), /timed_out/);
});

test('a failing pipeline is a tool error even when its consumer succeeds', async () => {
  const result = await runTool({ id: 'pipeline', name: 'bash', input: { command: 'printf "FAIL test\\n"; (exit 7) | cat' } }, [runShell]);
  assert.equal(result.is_error, true);
  assert.equal(JSON.parse(result.content as string).exitCode, 7);
});

test('malformed heredoc closing lines are rejected before creating a repair script', async () => {
  const { mkdtemp, readdir, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const cwd = await mkdtemp(join(tmpdir(), 'harness-heredoc-'));
  try {
    const result = await runTool({ id: 'repair', name: 'bash', input: { cwd, command: "cat > repair.js << 'SCRIPT'\nconsole.log('repair');\nSCRIPT && node repair.js" } }, [runShell]);
    assert.equal(result.is_error, true);
    assert.match(result.content as string, /heredoc.*alone/i);
    assert.deepEqual(await readdir(cwd), []);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('syntax errors are diagnosed before earlier commands can execute', async () => {
  const result = await runTool({ id: 'syntax', name: 'bash', input: { command: 'printf must-not-run; if' } }, [runShell]);
  assert.equal(result.is_error, true);
  const value = JSON.parse(result.content as string);
  assert.equal(value.stage, 'syntax');
  assert.equal(value.stdout, '');
  assert.match(value.stderr, /syntax error/);
});

test('valid quoted and tab-stripped heredocs retain their literal content', async () => {
  const value = await runShell.run({ command: "cat << 'TEXT'\n$(literal)\nTEXT\ncat <<- 'NEXT'\n\tsecond\n\tNEXT" }) as { stdout: string };
  assert.equal(value.stdout, '$(literal)\nsecond\n');
});
