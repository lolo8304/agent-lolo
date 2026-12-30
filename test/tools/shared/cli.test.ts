import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCLI } from '../../../src/tools/shared/cli.ts';

test('the production CLI runner executes a local Git command without browser authentication', async () => {
  const result = await runCLI({ binary: 'git', args: ['--version'], cwd: '.' });
  assert.match(result.stdout, /^git version/);
});

test('GitHub commands never inherit ambient tokens after selecting browser-store authentication', { skip: process.platform === 'win32' }, async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'gh-environment-'));
  const previous = { cwd: process.cwd(), path: process.env.PATH, token: process.env.GH_TOKEN, home: process.env.HARNESS_HOME };
  try {
    await writeFile(join(directory, 'gh'), `#!${process.execPath}\nif (process.argv.includes('status')) process.exit(0); process.stdout.write(process.env.GH_TOKEN ? 'ambient-token-present' : 'browser-store-only');\n`, { mode: 0o700 });
    process.chdir(directory); process.env.HARNESS_HOME = join(directory, '.harness'); process.env.PATH = `${directory}:${previous.path}`; process.env.GH_TOKEN = 'synthetic-ambient-fixture';
    const result = await runCLI({ binary: 'gh', args: ['pr', 'list'], auth: 'github' });
    assert.equal(result.stdout, 'browser-store-only');
  } finally {
    process.chdir(previous.cwd);
    if (previous.home === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previous.home;
    if (previous.path === undefined) delete process.env.PATH; else process.env.PATH = previous.path;
    if (previous.token === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = previous.token;
    await rm(directory, { recursive: true, force: true });
  }
});
