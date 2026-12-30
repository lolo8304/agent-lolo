import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGitDiff } from '../../../src/tools/git/git-diff.command.ts';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';

test('git_diff builds bounded argument vectors with the expected permission and authentication', async () => {
  const calls: CLIRequest[] = [];
  const tool = createGitDiff(async request => {
    calls.push(request);
    return { stdout: request.args.includes('get-url') ? 'git@github.com:owner/project.git' : '', stderr: '', exitCode: 0 };
  });
  assert.equal(tool.permission, 'read');
  await tool.run({"cwd": ".", "path": "package.json", "staged": true});
  assert.ok(calls.length >= 1);
  const call = calls.at(-1)!;
  assert.equal(call.binary, 'git');
  assert.equal(call.auth, undefined);
});
