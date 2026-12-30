import { test } from 'node:test';
import assert from 'node:assert/strict';
import { githubRemote, stagedFilesSafe } from '../../../src/tools/shared/git.ts';

test('GitHub remotes are normalized without token URLs or unsafe providers', () => {
  assert.equal(githubRemote('git@github.com:owner/repo.git'), 'https://github.com/owner/repo.git');
  assert.equal(githubRemote('https://github.com/owner/repo'), 'https://github.com/owner/repo.git');
  for (const url of ['https://token@github.com/owner/repo', 'https://gitlab.com/owner/repo', '-option', 'local/path']) assert.throws(() => githubRemote(url), /Git remote/);
});
test('commit rejects protected files in the index before invoking git commit', async () => {
  await assert.rejects(stagedFilesSafe('.', async () => ({ stdout: '.env\0', stderr: '', exitCode: 0 })), /Protected file/);
});
