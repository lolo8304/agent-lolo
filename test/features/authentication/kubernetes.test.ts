import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { kubernetesConfig, pluginCredential } from '../../../src/features/authentication/kubernetes.ts';

const credentials = () => ({ apiVersion: 'client.authentication.k8s.io/v1', kind: 'ExecCredential', status: { token: 'synthetic-credential-fixture', expirationTimestamp: new Date(Date.now() + 3600000).toISOString() } });
test('wraps the existing kubeconfig exec plugin without exposing its token or changing the original config', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'kube-auth-'));
  const previous = process.cwd(); process.chdir(directory);
  const previousHome = process.env.HARNESS_HOME; process.env.HARNESS_HOME = join(directory, '.harness');
  try {
    const config = { 'current-context': 'test', clusters: [{ name: 'test', cluster: { server: 'https://cluster.invalid' } }], users: [{ name: 'user', user: { exec: { command: 'browser-login', args: ['login'], env: [{ name: 'TEST_LOGIN', value: 'yes' }] }, token: 'old-fixture' } }] };
    const path = await kubernetesConfig('test', async (_binary, args) => {
      assert.ok(args.includes('view')); assert.ok(args.includes('--context'));
      return { stdout: JSON.stringify(config), stderr: '', exitCode: 0 };
    });
    const derived = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(config.users[0].user.exec.command, 'browser-login');
    assert.equal(derived.users[0].user.token, undefined);
    assert.equal(derived.users[0].user.exec.command, process.execPath);
    const spec = JSON.parse(await readFile(derived.users[0].user.exec.args[1], 'utf8'));
    let calls = 0;
    const plugin = async (binary: string, args: readonly string[], options?: { env?: NodeJS.ProcessEnv }) => {
      calls++; assert.equal(binary, 'browser-login'); assert.deepEqual(args, ['login']); assert.equal(options?.env?.TEST_LOGIN, 'yes');
      return { stdout: JSON.stringify(credentials()), stderr: '', exitCode: 0 };
    };
    assert.equal(JSON.parse(await pluginCredential(spec, plugin)).status.token, 'synthetic-credential-fixture');
    await pluginCredential(spec, plugin);
    assert.equal(calls, 1);
    if (process.platform !== 'win32') assert.equal((await stat(spec.credentialPath)).mode & 0o777, 0o700);
    await writeFile(spec.credentialPath, JSON.stringify({ ...credentials(), status: { token: 'expired', expirationTimestamp: '2000-01-01T00:00:00Z' } }));
    await pluginCredential(spec, plugin);
    assert.equal(calls, 2);
    await assert.rejects(pluginCredential({ plugin: { command: 'bad' }, credentialPath: join(directory, 'missing') }, async () => ({ stdout: 'not-json', stderr: '', exitCode: 0 })), /invalid credentials/);
    await assert.rejects(pluginCredential({ plugin: { command: 'bad' }, credentialPath: join(directory, 'missing') }, async () => ({ stdout: '{}', stderr: '', exitCode: 0 })), /ExecCredential/);
    await assert.rejects(kubernetesConfig(undefined, async () => ({ stdout: '{}', stderr: '', exitCode: 0 })), /requires an exec/);
    await assert.rejects(kubernetesConfig(undefined, async () => { throw new Error('hidden-token'); }), /Unable to read/);
  } finally { if (previousHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previousHome;
    process.chdir(previous); await rm(directory, { recursive: true, force: true }); }
});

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

test('credential cache symlinks are rejected before credentials are read', async () => {
  const { symlink } = await import('node:fs/promises');
  const directory = await mkdtemp(join(tmpdir(), 'kube-cache-link-'));
  try {
    const target = join(directory, 'target.json'); const cache = join(directory, 'cache.json');
    await writeFile(target, JSON.stringify(credentials())); await symlink(target, cache);
    await assert.rejects(pluginCredential({ plugin: { command: 'browser-login' }, credentialPath: cache }, async () => assert.fail('Must reject before invoking plugin')), /symbolic link|regular private file/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
