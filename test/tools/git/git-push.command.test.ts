import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGitPush } from '../../../src/tools/git/git-push.command.ts';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';

test('git_push builds bounded argument vectors with the expected permission and authentication', async () => {
  const calls: CLIRequest[] = [];
  const tool = createGitPush(async request => {
    calls.push(request);
    return { stdout: request.args.includes('get-url') ? 'git@github.com:owner/project.git' : '', stderr: '', exitCode: 0 };
  });
  assert.equal(tool.permission, 'write');
  await tool.run({"cwd": ".", "branch": "feature"});
  assert.ok(calls.length >= 1);
  const call = calls.at(-1)!;
  assert.equal(call.binary, 'git');
  assert.equal(call.auth, 'github');
  await assert.rejects(tool.run({ branch: '+main' }));
  await assert.rejects(tool.run({ branch: ':main' }));
});
