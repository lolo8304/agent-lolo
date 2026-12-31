import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import shell from '../../../src/tools/shell/bash.command.ts';

test('selected container runtime receives the shell command without host execution', { skip: process.platform === 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fake-container-runtime-'));
  const marker = join(directory, 'host-marker');
  const capture = join(directory, 'arguments');
  const executable = join(directory, 'docker');
  const before = { ...process.env };
  try {
    await writeFile(executable, '#!/bin/sh\nprintf "%s\\n" "$@" > "$FAKE_CONTAINER_CAPTURE"\nprintf "fixture output"\n');
    await chmod(executable, 0o700);
    process.env.PATH = `${directory}:${before.PATH ?? ''}`;
    process.env.FAKE_CONTAINER_CAPTURE = capture;
    process.env.SHELL_RUNTIME = 'docker';
    process.env.SHELL_CONTAINER_IMAGE = 'synthetic:local';
    const result = await shell.run({ command: `touch ${marker}` }) as { execution: string; stdout: string };
    assert.equal(result.execution, 'docker');
    assert.equal(result.stdout, 'fixture output');
    const args = await readFile(capture, 'utf8');
    assert.match(args, /--network=none/);
    assert.match(args, /synthetic:local/);
    assert.ok(args.includes(`touch ${marker}`));
    await assert.rejects(readFile(marker));
    process.env.PATH = directory;
    process.env.SHELL_RUNTIME = 'podman';
    await assert.rejects(shell.run({ command: `touch ${marker}` }), /container command failed/i);
    await assert.rejects(readFile(marker));
  } finally {
    for (const key of ['PATH', 'FAKE_CONTAINER_CAPTURE', 'SHELL_RUNTIME', 'SHELL_CONTAINER_IMAGE'] as const) {
      if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    }
    await rm(directory, { recursive: true, force: true });
  }
});
