import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';
import { createGitAdd } from '../../../src/tools/git/git-add.command.ts';
import { createGitCommit } from '../../../src/tools/git/git-commit.command.ts';
import { createGitDiff } from '../../../src/tools/git/git-diff.command.ts';
import { createGitLog } from '../../../src/tools/git/git-log.command.ts';
import { createGitPush } from '../../../src/tools/git/git-push.command.ts';
import { createGitStatus } from '../../../src/tools/git/git-status.command.ts';

test('git tools use literal paths, fixed arguments, and inspect the index before a synthetic commit', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'git-command-fixture-'));
  const requests: CLIRequest[] = [];
  const run = async (request: CLIRequest) => { requests.push(request); return { stdout: request.args.includes('--name-only') ? 'safe.txt\0' : '', stderr: '', exitCode: 0 }; };
  try {
    await writeFile(join(cwd, 'safe.txt'), 'fixture');
    await createGitStatus(run).run({ cwd });
    await createGitLog(run).run({ cwd, limit: 2 });
    await createGitDiff(run).run({ cwd, path: 'safe.txt', staged: true });
    await createGitAdd(run).run({ cwd, paths: ['safe.txt'] });
    await createGitCommit(run).run({ cwd, message: 'fixture message' });
    assert.deepEqual(requests.map(r => r.args.filter(a => ['status', 'log', 'diff', 'add', 'commit'].includes(a))[0]), ['status', 'log', 'diff', 'add', 'diff', 'commit']);
    assert.ok(requests.every(r => r.binary === 'git' && r.args.includes('--literal-pathspecs')));
    assert.ok(requests[2].args.includes('--no-ext-diff'));
    assert.deepEqual(requests[3].args.slice(-2), ['--', 'safe.txt']);
    assert.deepEqual(requests[5].args.slice(-2), ['--message', 'fixture message']);
    await assert.rejects(createGitLog(run).run({ cwd, limit: 101 }));
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('push uses only an explicitly named GitHub repository and rejects dangerous inputs', async () => {
  const requests: CLIRequest[] = [];
  const run = async (request: CLIRequest) => {
    requests.push(request);
    return { stdout: requests.length === 1 ? 'git@github.com:example/project.git\n' : '', stderr: '', exitCode: 0 };
  };
  await createGitPush(run).run({ cwd: '.', branch: 'feature/work' });
  assert.equal(requests[1].auth, 'github');
  assert.deepEqual(requests[1].args.slice(-3), ['push', 'https://github.com/example/project.git', 'feature/work']);
  await assert.rejects(createGitPush(run).run({ branch: 'main:other' }));
  const badRemote = async () => ({ stdout: 'https://user:password@example.invalid/repo', stderr: '', exitCode: 0 });
  await assert.rejects(createGitPush(badRemote).run({ branch: 'main' }), /GitHub HTTPS or SSH/);
});
