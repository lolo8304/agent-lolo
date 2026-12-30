import { constants } from 'node:fs';
import { harnessDirectory } from '../home/index.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { lstat, realpath, open } from 'node:fs/promises';
import { resolve, dirname, basename, win32, posix } from 'node:path';

/** Pure classification permits cross-platform policy tests without reading real secrets. */
export function protectedPathReason(input: string, platform: NodeJS.Platform = process.platform): string | undefined {
  input = input.replace(/ \(deleted\)$/, '');
  if (input.includes('\0')) return 'NUL in path';
  const windows = platform === 'win32' || /^[a-z]:[\\/]|^\\\\/i.test(input);
  if (windows && (/^\\\\/.test(input) || /^\/\//.test(input))) return 'Windows UNC/device path';
  let path = windows ? win32.normalize(input).replaceAll('\\', '/').toLowerCase() : posix.normalize(input);
  if (!windows) path = path.replace(/^\/private(?=\/(?:etc|var|tmp)(?:\/|$))/i, '');
  if (platform === 'darwin') path = path.toLowerCase();
  const lower = path.toLowerCase();
  let stateTokens = resolve(harnessDirectory(), 'tokens').replaceAll('\\', '/');
  if (!windows) stateTokens = stateTokens.replace(/^\/private(?=\/(?:etc|var|tmp)(?:\/|$))/i, '');
  if (windows || platform === 'darwin') stateTokens = stateTokens.toLowerCase();
  if (path === stateTokens || path.startsWith(`${stateTokens}/`)) return 'harness authentication tokens';
  const stateSessions = stateTokens.slice(0, -'tokens'.length) + 'sessions';
  if (path === stateSessions || path.startsWith(`${stateSessions}/`)) return 'harness conversation history';
  if (/(?:^|\/)\.harness\/sessions(?:\/|$)/i.test(path)) return 'harness conversation history';
  if (windows && path.slice(2).includes(':')) return 'Windows alternate data stream';
  if (/(?:^|\/)\.(?:ssh|aws|azure|kube|gnupg)(?:\/|$)/i.test(path)) return 'credential directory';
  if (/(?:^|\/)\.harness\/tokens(?:\/|$)/i.test(path)) return 'harness authentication tokens';
  if (/(?:^|\/)\.config\/(?:gh|gcloud)(?:\/|$)/i.test(path)) return 'CLI credentials';
  if (/(?:^|\/)\.(?:docker\/config\.json|codex\/auth\.json|ollama\/(?:config\.json|id_ed25519)|claude\/\.credentials\.json)$/i.test(path)) return 'application credentials';
  const name = (windows ? win32.basename(input) : basename(path)).toLowerCase();
  if (/^\.env(?:\.|$)/.test(name) && !/^\.env\.(?:example|sample|template)$/.test(name)) return 'environment secrets';
  if (/^(?:\.git-credentials|\.netrc|_netrc|\.npmrc|\.pypirc|\.bash_history|\.zsh_history|id_rsa|id_ed25519|id_ecdsa|id_dsa)$/.test(name)) return 'credentials or shell history';
  if (/\.(?:pem|key|p12|pfx|keychain|keychain-db)$/.test(name)) return 'private key or keychain';
  if (/^\/(?:proc|sys|dev|root)(?:\/|$)/.test(path)) return 'system/device/process path';
  if (/^\/etc\/(?:passwd|shadow|gshadow|sudoers|sudoers\.d|ssh|security|ssl\/private|pki\/private|krb5\.keytab)(?:\/|$)/.test(path)) return 'system credentials or security configuration';
  if (/^\/(?:run\/secrets|var\/run\/secrets|var\/lib\/(?:kubelet|etcd)|var\/db\/(?:dslocal|shadow)|system\/library\/keychains|library\/keychains)(?:\/|$)/i.test(path)) return 'system credentials';
  if (/(?:^|\/)library\/keychains(?:\/|$)/i.test(path)) return 'macOS keychain';
  if (windows && (/(?:^|\/)windows\/(?:system32\/config|ntds|system32\/drivers\/etc)(?:\/|$)/.test(lower)
    || /(?:^|\/)users\/[^/]+\/ntuser\.dat$/.test(lower)
    || /(?:^|\/)microsoft\/(?:credentials|protect|vault|crypto)(?:\/|$)/.test(lower))) return 'Windows credentials or registry';
  return undefined;
}

export interface FileAccessRequest { path: string; reason: string }
const accessScope = new AsyncLocalStorage<(access: FileAccessRequest) => Promise<boolean>>();

export function withFileAccess<T>(authorize: (access: FileAccessRequest) => Promise<boolean>, action: () => Promise<T>): Promise<T> {
  return accessScope.run(authorize, action);
}

async function check(path: string, explicitReason?: string): Promise<void> {
  const reason = explicitReason ?? protectedPathReason(path);
  if (!reason) return;
  const authorize = accessScope.getStore();
  if (authorize ? await authorize({ path, reason }) : process.env.GUARD_RAILS === 'off') return;
  throw new Error(`Protected file access denied: ${reason} (${path})`);
}

// Resolve links without reading file contents; authorization happens before open/read/write.
async function resolveTarget(input: string, allowMissing: boolean): Promise<string> {
  const absolute = resolve(input);
  try { return await realpath(absolute); }
  catch (error) {
    if (!allowMissing || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const parent = dirname(absolute);
    if (parent === absolute) throw error;
    return resolve(await resolveTarget(parent, true), basename(absolute));
  }
}

/** Resolve every link component, then authorize lexical and actual protected targets. */
export async function safePath(input: string, allowMissing = false): Promise<string> {
  const absolute = resolve(input);
  await check(absolute);
  const canonical = await resolveTarget(input, allowMissing);
  if (canonical !== absolute) await check(canonical);
  return canonical;
}

/** Metadata only, used to enrich the tool approval before any contents are read. */
export async function inspectFileAccess(input: unknown, name: string): Promise<FileAccessRequest[]> {
  if (!input || typeof input !== 'object') return [];
  const args = input as { path?: unknown; paths?: unknown; cwd?: unknown };
  const paths = typeof args.path === 'string' ? [args.path] : Array.isArray(args.paths) ? args.paths.filter((path): path is string => typeof path === 'string') : [];
  if (name === 'list_files' && paths.length === 0) paths.push('.');
  const cwd = name.startsWith('git_') && typeof args.cwd === 'string' ? args.cwd : '.';
  const found = new Map<string, FileAccessRequest>();
  for (const path of paths) {
    const absolute = resolve(cwd, path);
    const lexicalReason = protectedPathReason(absolute);
    // UNC resolution can initiate network authentication: ask before touching it.
    if (lexicalReason === 'Windows UNC/device path') {
      found.set(`${absolute}:${lexicalReason}`, { path: absolute, reason: lexicalReason });
      continue;
    }
    const canonical = await resolveTarget(absolute, true);
    for (const target of [absolute, canonical]) {
      const reason = protectedPathReason(target);
      if (reason) found.set(`${target}:${reason}`, { path: target, reason });
    }
    if (process.platform === 'linux') {
      try {
        if ((await lstat(canonical)).nlink > 1) found.set(`${canonical}:hard-linked file`, { path: canonical, reason: 'hard-linked file' });
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
  }
  return [...found.values()];
}

export async function openSafeFile(input: string, writable = false) {
  const path = await safePath(input);
  const before = await lstat(path);
  if (!before.isFile()) throw new Error('Path is not a regular file');
  const flags = (writable ? constants.O_RDWR : constants.O_RDONLY)
    | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const file = await open(path, flags);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) throw new Error('File changed while checking access');
    if (process.platform === 'linux') {
      // Verify the opened descriptor itself, not just an earlier pathname lookup.
      await check(await realpath(`/proc/self/fd/${file.fd}`));
      if (stat.nlink > 1) await check(path, 'hard-linked file');
    }
    return { path, file, stat };
  } catch (error) {
    await file.close();
    throw error;
  }
}

export async function replaceFileContents(file: Awaited<ReturnType<typeof open>>, content: string): Promise<void> {
  const buffer = Buffer.from(content, 'utf8');
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await file.write(buffer, offset, buffer.length - offset, offset);
    if (!bytesWritten) throw new Error('Could not write file');
    offset += bytesWritten;
  }
  await file.truncate(buffer.length);
}
