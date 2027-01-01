import { settingEnvironment } from '../telemetry/metadata.ts';
import { lstat, open, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { parseEnv } from 'node:util';
import { join, resolve } from 'node:path';
import { executionProfile } from '../models/profile.ts';

/** Read only the checked descriptor, with bounded UTF-8 and no links or file substitution. */
async function configurationFile(path: string): Promise<Record<string, string> | undefined> {
  let before;
  try { before = await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error(`Configuration must be a regular file with one link: ${path}`);
  const canonical = await realpath(path);
  const file = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.nlink !== 1
      || (process.platform === 'linux' && await realpath(`/proc/self/fd/${file.fd}`) !== canonical)) throw new Error(`Configuration changed while opening: ${path}`);
    const limit = 1024 * 1024;
    if (stat.size > limit) throw new Error(`Configuration exceeds 1 MiB: ${path}`);
    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > limit) throw new Error(`Configuration exceeds 1 MiB: ${path}`);
    return Object.fromEntries(Object.entries(parseEnv(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length))))
      .filter((entry): entry is [string, string] => entry[1] !== undefined));
  } finally { await file.close(); }
}

/** Base layers first, then selected profile layers; process settings and CLI selection win. */
export async function loadConfiguration(home: string, cwd = process.cwd(), profileOverride?: string): Promise<{ loaded: string[]; project: string; sources: Record<string, string> }> {
  if (profileOverride !== undefined) executionProfile(profileOverride);
  const project = resolve(cwd, '.harness', '.env');
  const loaded: string[] = [];
  const sources: Record<string, string> = {};
  const keys = new Set(Object.values(settingEnvironment));
  const track = (values: Record<string, string>, origin: string) => { for (const key of Object.keys(values)) if (keys.has(key)) sources[key] = origin; };
  const explicit = { ...process.env };
  const values: Record<string, string> = {};
  const bases = [...new Set([resolve(home, '.env'), resolve(cwd, '.env'), project])];
  for (const path of bases) {
    const parsed = await configurationFile(path);
    if (!parsed) continue;
    Object.assign(values, parsed);
    track(parsed, path === resolve(home, '.env') ? 'home.shared' : path === project ? 'project.harness.shared' : 'project.shared');
    loaded.push(path);
  }
  const profile = executionProfile(profileOverride ?? explicit.EXECUTION_PROFILE ?? values.EXECUTION_PROFILE);
  for (const base of bases) {
    const path = `${base}.${profile}`;
    const parsed = await configurationFile(path);
    if (!parsed) continue;
    if (parsed.EXECUTION_PROFILE !== undefined && parsed.EXECUTION_PROFILE !== profile) throw new Error('Profile files cannot change EXECUTION_PROFILE; select it in the shared .env or with --profile');
    Object.assign(values, parsed);
    track(parsed, base === resolve(home, '.env') ? 'home.profile' : base === project ? 'project.harness.profile' : 'project.profile');
    loaded.push(path);
  }
  Object.assign(process.env, values, explicit);
  track(Object.fromEntries(Object.entries(explicit).filter((entry): entry is [string, string] => entry[1] !== undefined)), 'environment');
  if (profileOverride !== undefined) process.env.EXECUTION_PROFILE = profile;
  if (profileOverride !== undefined) sources.EXECUTION_PROFILE = 'cli';
  return { loaded, project, sources };
}
