import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const credentials = () => ({ apiVersion: 'client.authentication.k8s.io/v1', kind: 'ExecCredential', status: { token: 'synthetic-credential-fixture', expirationTimestamp: new Date(Date.now() + 3600000).toISOString() } });

test('credential helper returns only protocol JSON to kubectl and keeps failure output generic', async () => {
  const { runProcess } = await import('../../../src/tools/shared/process.ts');
  const { fileURLToPath } = await import('node:url');
  const directory = await mkdtemp(join(tmpdir(), 'kube-helper-'));
  try {
    const credentialPath = join(directory, 'credential.json');
    const specPath = join(directory, 'plugin.json');
    const helper = fileURLToPath(new URL('../../../src/features/authentication/kube-credential-helper.ts', import.meta.url));
    await writeFile(specPath, JSON.stringify({ credentialPath, plugin: { command: process.execPath, args: ['-e', `process.stderr.write('browser-login-status');process.stdout.write(${JSON.stringify(JSON.stringify(credentials()))})`] } }));
    const result = await runProcess(process.execPath, [helper, specPath]);
    assert.equal(JSON.parse(result.stdout).kind, 'ExecCredential');
    assert.equal(result.stderr, 'browser-login-status');
    assert.equal(JSON.parse(await readFile(credentialPath, 'utf8')).status.token, 'synthetic-credential-fixture');
    await writeFile(specPath, JSON.stringify({ credentialPath: join(directory, 'other'), plugin: { command: process.execPath, args: ['-e', 'process.stdout.write("sensitive-output");process.exit(1)'] } }));
    await assert.rejects(runProcess(process.execPath, [helper, specPath]), error => {
      assert.match((error as Error).message, /browser login failed/);
      assert.doesNotMatch((error as Error).message, /sensitive-output/);
      return true;
    });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
