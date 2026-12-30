import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGitLog } from '../../../src/tools/git/git-log.command.ts';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';

test('git_log builds bounded argument vectors with the expected permission and authentication', async () => {
  const calls: CLIRequest[] = [];
  const tool = createGitLog(async request => {
    calls.push(request);
    return { stdout: request.args.includes('get-url') ? 'git@github.com:owner/project.git' : '', stderr: '', exitCode: 0 };
  });
  assert.equal(tool.permission, 'read');
  await tool.run({"cwd": ".", "limit": 2});
  assert.ok(calls.length >= 1);
  const call = calls.at(-1)!;
  assert.equal(call.binary, 'git');
  assert.equal(call.auth, undefined);
});
