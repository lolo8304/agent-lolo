import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGhPrView } from '../../../src/tools/github/gh-pr-view.command.ts';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';

test('gh_pr_view builds bounded argument vectors with the expected permission and authentication', async () => {
  const calls: CLIRequest[] = [];
  const tool = createGhPrView(async request => {
    calls.push(request);
    return { stdout: request.args.includes('get-url') ? 'git@github.com:owner/project.git' : '', stderr: '', exitCode: 0 };
  });
  assert.equal(tool.permission, 'read');
  await tool.run({"repo": "owner/project", "number": 3});
  assert.ok(calls.length >= 1);
  const call = calls.at(-1)!;
  assert.equal(call.binary, 'gh');
  assert.equal(call.auth, 'github');
});
