import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { containerPlan, runContainer, shellRuntime } from '../../../src/features/isolation/index.ts';

test('runtime configuration defaults to host and requires an explicit local image for containers', () => {
  assert.deepEqual(shellRuntime({}), { runtime: 'host' });
  assert.deepEqual(shellRuntime({ SHELL_RUNTIME: 'docker', SHELL_CONTAINER_IMAGE: 'node:26-bookworm' }), { runtime: 'docker', image: 'node:26-bookworm' });
  assert.equal(shellRuntime({ SHELL_RUNTIME: 'podman', SHELL_CONTAINER_IMAGE: 'local/image:tag' }).runtime, 'podman');
  assert.throws(() => shellRuntime({ SHELL_RUNTIME: 'unknown' }), /SHELL_RUNTIME/);
  for (const image of ['', '-bad', 'bad image']) assert.throws(() => shellRuntime({ SHELL_RUNTIME: 'docker', SHELL_CONTAINER_IMAGE: image }), /SHELL_CONTAINER_IMAGE/);
});

test('container command is fixed, offline and bounded to the resolved project directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'container-plan-'));
  const outside = await mkdtemp(join(tmpdir(), 'container-outside-'));
  try {
    await mkdir(join(root, 'src'));
    await symlink(outside, join(root, 'escape'));
    for (const runtime of ['docker', 'podman'] as const) {
      const plan = await containerPlan(runtime, 'node:26', 'printf hello', 'src', root);
      assert.equal(plan.runtime, runtime);
      for (const flag of ['--pull=never', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128']) assert.ok(plan.args.includes(flag));
      assert.equal(plan.args.includes('--userns=keep-id'), process.platform === 'linux' && runtime === 'podman');
      assert.ok(plan.args.includes(`type=bind,source=${await import('node:fs/promises').then(fs => fs.realpath(root))},target=/workspace`));
      assert.deepEqual(plan.args.slice(-5), ['--entrypoint', '/bin/bash', 'node:26', '-c', 'printf hello']);
      assert.equal(plan.args[plan.args.indexOf('--workdir') + 1], '/workspace/src');
    }
    await assert.rejects(containerPlan('docker', 'node:26', 'true', outside, root), /inside it/);
    await assert.rejects(containerPlan('docker', 'node:26', 'true', 'escape', root), /inside it/);
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});

test('container failures request cleanup, and report when cleanup cannot be confirmed', async () => {
  const plan = { runtime: 'docker' as const, name: 'agent-lolo-synthetic', args: ['run'] };
  const calls: string[] = [];
  const failed = async () => { throw new Error('synthetic failure'); };
  const remove = async (runtime: string, name: string) => { calls.push(`${runtime}:${name}`); };
  await assert.rejects(runContainer(plan, 123, failed, remove), /synthetic failure/);
  assert.deepEqual(calls, ['docker:agent-lolo-synthetic']);
  await assert.rejects(runContainer(plan, 123, failed, async () => { throw new Error('offline'); }), /cleanup could not be confirmed/i);
  const result = await runContainer(plan, 123, async (_binary, _args, options) => { assert.equal(options?.timeoutMs, 123); return { stdout: 'ok', stderr: '', exitCode: 0 }; }, async () => assert.fail('successful run must auto-remove'));
  assert.equal(result.stdout, 'ok');
});
