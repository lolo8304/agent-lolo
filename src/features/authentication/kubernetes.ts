import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenDirectory, saveCredential, readCredential } from './store.ts';
import { runProcess, type ProcessRunner } from '../../tools/shared/process.ts';

interface ExecPlugin { command: string; args?: string[]; env?: { name: string; value: string }[]; apiVersion?: string; interactiveMode?: string; provideClusterInfo?: boolean }
export interface PluginSpec { plugin: ExecPlugin; credentialPath: string }
interface ExecCredential { kind?: string; apiVersion?: string; status?: { token?: string; expirationTimestamp?: string; clientCertificateData?: string; clientKeyData?: string } }

/** Preserve the user's existing browser-login plugin; wrap only its credential output. */
export async function kubernetesConfig(context?: string, run: ProcessRunner = runProcess): Promise<string> {
  const directory = await tokenDirectory('kubernetes');
  const args = [...(context ? ['--context', context] : []), 'config', 'view', '--minify', '--flatten', '--raw', '-o', 'json'];
  let config;
  try { config = JSON.parse((await run('kubectl', args)).stdout); }
  catch { throw new Error('Unable to read the selected local kubeconfig context'); }
  const user = config.users?.[0]?.user;
  if (!user?.exec || typeof user.exec.command !== 'string') throw new Error('Kubernetes browser authentication requires an exec login plugin in the selected kubeconfig context');
  const key = createHash('sha256').update(JSON.stringify({ context: config['current-context'], clusters: config.clusters, plugin: user.exec })).digest('hex').slice(0, 24);
  const specPath = join(directory, `${key}.plugin.json`);
  const configPath = join(directory, `${key}.kubeconfig.json`);
  const credentialPath = join(directory, `${key}.credential.json`);
  await saveCredential(specPath, { plugin: user.exec, credentialPath });
  user.exec = {
    apiVersion: user.exec.apiVersion ?? 'client.authentication.k8s.io/v1',
    command: process.execPath,
    args: [fileURLToPath(new URL('./kube-credential-helper.ts', import.meta.url)), specPath],
    interactiveMode: user.exec.interactiveMode ?? 'IfAvailable',
    provideClusterInfo: user.exec.provideClusterInfo ?? false,
  };
  // Only plugin-produced browser credentials may authenticate this derived config.
  delete user.token; delete user['token-file']; delete user.username; delete user.password;
  delete user['auth-provider']; delete user['client-certificate-data']; delete user['client-key-data'];
  await saveCredential(configPath, config);
  return configPath;
}

export async function pluginCredential(spec: PluginSpec, run: ProcessRunner = runProcess): Promise<string> {
  try {
    const cached: ExecCredential = JSON.parse(await readCredential(spec.credentialPath));
    const expires = Date.parse(cached.status?.expirationTimestamp ?? '');
    if (expires > Date.now() + 60000 && valid(cached)) return JSON.stringify(cached);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
  const env = { ...process.env };
  for (const entry of spec.plugin.env ?? []) env[entry.name] = entry.value;
  const result = await run(spec.plugin.command, spec.plugin.args ?? [], { env, inheritInput: true, timeoutMs: 300000 });
  let credentials: ExecCredential;
  try { credentials = JSON.parse(result.stdout); }
  catch { throw new Error('Kubernetes login plugin returned invalid credentials'); }
  if (!valid(credentials)) throw new Error('Kubernetes login plugin did not return an ExecCredential');
  await saveCredential(spec.credentialPath, credentials);
  return JSON.stringify(credentials);
}

function valid(value: ExecCredential): boolean {
  return value.kind === 'ExecCredential' && typeof value.apiVersion === 'string'
    && Boolean(value.status?.token || (value.status?.clientCertificateData && value.status?.clientKeyData));
}
