import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGhIssueList } from '../../../src/tools/github/gh-issue-list.command.ts';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';

test('gh_issue_list builds bounded argument vectors with the expected permission and authentication', async () => {
  const calls: CLIRequest[] = [];
  const tool = createGhIssueList(async request => {
    calls.push(request);
    return { stdout: request.args.includes('get-url') ? 'git@github.com:owner/project.git' : '', stderr: '', exitCode: 0 };
  });
  assert.equal(tool.permission, 'read');
  await tool.run({"repo": "owner/project"});
  assert.ok(calls.length >= 1);
  const call = calls.at(-1)!;
  assert.equal(call.binary, 'gh');
  assert.equal(call.auth, 'github');
});
