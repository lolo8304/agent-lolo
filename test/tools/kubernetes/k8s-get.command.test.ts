import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createK8SGet } from '../../../src/tools/kubernetes/k8s-get.command.ts';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';

test('k8s_get builds bounded argument vectors with the expected permission and authentication', async () => {
  const calls: CLIRequest[] = [];
  const tool = createK8SGet(async request => {
    calls.push(request);
    return { stdout: request.args.includes('get-url') ? 'git@github.com:owner/project.git' : '', stderr: '', exitCode: 0 };
  });
  assert.equal(tool.permission, 'read');
  await tool.run({"resource": "pods"});
  assert.ok(calls.length >= 1);
  const call = calls.at(-1)!;
  assert.equal(call.binary, 'kubectl');
  assert.equal(call.auth, 'kubernetes');
  await assert.rejects(tool.run({ resource: 'secrets' }));
  await assert.rejects(tool.run({ resource: 'pods', name: '--all' }));
});
