import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createK8SDescribe } from '../../../src/tools/kubernetes/k8s-describe.command.ts';
import type { CLIRequest } from '../../../src/tools/shared/cli.ts';

test('k8s_describe builds bounded argument vectors with the expected permission and authentication', async () => {
  const calls: CLIRequest[] = [];
  const tool = createK8SDescribe(async request => {
    calls.push(request);
    return { stdout: request.args.includes('get-url') ? 'git@github.com:owner/project.git' : '', stderr: '', exitCode: 0 };
  });
  assert.equal(tool.permission, 'read');
  await tool.run({"resource": "pods", "name": "demo"});
  assert.ok(calls.length >= 1);
  const call = calls.at(-1)!;
  assert.equal(call.binary, 'kubectl');
  assert.equal(call.auth, 'kubernetes');
});
