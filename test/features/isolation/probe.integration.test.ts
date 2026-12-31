import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { containerPlan } from '../../../src/features/isolation/index.ts';

const execute = promisify(execFile);
const script = fileURLToPath(new URL('../../../scripts/verify-shell-container.mjs', import.meta.url));

test('standalone probe uses harness configuration and matches the backend container flags', { skip: process.platform === 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'container-probe-test-'));
  const project = join(root, 'project');
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  const capture = join(root, 'arguments');
  try {
    await mkdir(join(project, '.harness'), { recursive: true });
    await mkdir(bin); await mkdir(home);
    await writeFile(join(project, '.harness', '.env'), 'SHELL_RUNTIME=podman\nSHELL_CONTAINER_IMAGE=project:image\n');
    await writeFile(join(home, '.env'), 'SHELL_RUNTIME=docker\nSHELL_CONTAINER_IMAGE=home:image\n');
    const fake = join(bin, 'podman');
    await writeFile(fake, `#!/bin/sh\nprintf '%s\\n' "$@" > "$FAKE_CAPTURE"\nwhile [ "$#" -gt 0 ]; do\n  if [ "$1" = '--mount' ]; then\n    shift\n    path=\${1#type=bind,source=}\n    path=\${path%,target=/workspace}\n    printf verified > "$path/workspace-result.txt"\n    exit 0\n  fi\n  shift\ndone\nexit 1\n`);
    await chmod(fake, 0o700);
    await copyFile(fake, join(bin, 'docker'));
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, HARNESS_HOME: home, FAKE_CAPTURE: capture, SHELL_CONTAINER_IMAGE: 'explicit:image' };
    delete env.SHELL_RUNTIME;
    const { stdout } = await execute(process.execPath, [script], { cwd: project, env });
    assert.match(stdout, /Verified podman/);
    assert.match(stdout, /does not verify the installed agent/);
    const actual = (await readFile(capture, 'utf8')).trimEnd().split('\n');
    const expected = (await containerPlan('podman', 'explicit:image', 'ignored command', project, project)).args;
    const normalize = (args: string[]) => args.map((arg, index) => args[index - 1] === '--name' ? '<name>'
      : args[index - 1] === '--mount' ? '<mount>' : args[index - 1] === '-c' ? '<command>' : arg);
    assert.deepEqual(normalize(actual), normalize(expected));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('probe refuses host mode and does not require TypeScript', async () => {
  const root = await mkdtemp(join(tmpdir(), 'container-probe-host-'));
  try {
    const env = { ...process.env, HARNESS_HOME: root, SHELL_RUNTIME: 'host', SHELL_CONTAINER_IMAGE: 'fixture:image' };
    await assert.rejects(execute(process.execPath, [script], { cwd: root, env }), /defaults to host execution/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
