import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGhIssueCreate } from '../../../src/tools/github/gh-issue-create.command.ts';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';

test('gh_issue_create builds bounded argument vectors with the expected permission and authentication', async () => {
  const calls: CLIRequest[] = [];
  const tool = createGhIssueCreate(async request => {
    calls.push(request);
    return { stdout: request.args.includes('get-url') ? 'git@github.com:owner/project.git' : '', stderr: '', exitCode: 0 };
  });
  assert.equal(tool.permission, 'write');
  await tool.run({"repo": "owner/project", "title": "title", "body": "body"});
  assert.ok(calls.length >= 1);
  const call = calls.at(-1)!;
  assert.equal(call.binary, 'gh');
  assert.equal(call.auth, 'github');
  assert.equal(call.input, "body");
  assert.ok(call.args.includes('--body-file'));
});
