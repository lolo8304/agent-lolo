import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubEnvironment } from '../../../src/features/authentication/github.ts';
import type { ProcessRunner } from '../../../src/tools/shared/process.ts';

test('GitHub opens browser login on missing credentials and stores gh configuration privately', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'github-auth-'));
  const previous = process.cwd();
  process.chdir(directory);
  const previousHome = process.env.HARNESS_HOME; process.env.HARNESS_HOME = join(directory, '.harness');
  try {
    const calls: string[][] = [];
    let loggedIn = false;
    const runner: ProcessRunner = async (_binary, args, options) => {
      calls.push([...args]);
      assert.equal(options?.env?.GH_TOKEN, undefined);
      if (args.includes('status') && !loggedIn) throw new Error('not logged in');
      if (args.includes('login')) {
        assert.equal(options?.interactive, true);
        assert.ok(args.includes('--web'));
        await writeFile(join(options!.env!.GH_CONFIG_DIR!, 'hosts.yml'), 'synthetic-placeholder-not-a-real-token');
        loggedIn = true;
      }
      return { stdout: '', stderr: '', exitCode: 0 };
    };
    const env = await githubEnvironment(runner);
    assert.match(env.GH_CONFIG_DIR!, /\.harness\/tokens\/github$/);
    await githubEnvironment(runner);
    assert.equal(calls.filter(args => args.includes('login')).length, 1);
    if (process.platform !== 'win32') assert.equal((await stat(join(env.GH_CONFIG_DIR!, 'hosts.yml'))).mode & 0o777, 0o700);
  } finally { if (previousHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previousHome;
    process.chdir(previous); await rm(directory, { recursive: true, force: true }); }
});

test('authentication errors do not return provider output containing credentials', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'github-auth-fail-'));
  const previous = process.cwd(); process.chdir(directory);
  const previousHome = process.env.HARNESS_HOME; process.env.HARNESS_HOME = join(directory, '.harness');
  try {
    await assert.rejects(githubEnvironment(async () => { throw new Error('do-not-echo-provider-secret'); }), error => {
      assert.doesNotMatch((error as Error).message, /do-not-echo/);
      return /browser authentication failed/.test((error as Error).message);
    });
  } finally { if (previousHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previousHome;
    process.chdir(previous); await rm(directory, { recursive: true, force: true }); }
});

test('GitHub credential symlinks are rejected before invoking gh', async () => {
  const { mkdir, symlink } = await import('node:fs/promises');
  const directory = await mkdtemp(join(tmpdir(), 'gh-link-'));
  const previous = process.cwd(); process.chdir(directory);
  const previousHome = process.env.HARNESS_HOME; process.env.HARNESS_HOME = join(directory, '.harness');
  try {
    const storage = join(directory, '.harness', 'tokens', 'github'); await mkdir(storage, { recursive: true });
    const target = join(directory, 'target'); await writeFile(target, 'synthetic'); await symlink(target, join(storage, 'hosts.yml'));
    await assert.rejects(githubEnvironment(async () => assert.fail('Must reject before gh runs')), /symbolic link|regular private file/);
  } finally { if (previousHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previousHome;
    process.chdir(previous); await rm(directory, { recursive: true, force: true }); }
});
