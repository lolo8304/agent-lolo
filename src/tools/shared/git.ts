import { openSafeFile, safePath } from '../../features/file-access/index.ts';
import type { CommandRunner } from './cli.ts';

export const gitPrefix = ['--no-pager', '--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false'];
export async function checkedGitPath(cwd: string, path: string): Promise<string> {
  const { resolve } = await import('node:path');
  return safePath(resolve(cwd, path), true);
}
export async function stagedFilesSafe(cwd: string, run: CommandRunner): Promise<void> {
  const result = await run({ binary: 'git', args: [...gitPrefix, 'diff', '--cached', '--name-only', '-z'], cwd });
  for (const path of result.stdout.split('\0').filter(Boolean)) await checkedGitPath(cwd, path);
}
export async function readManifest(path: string): Promise<string> {
  const { file, stat } = await openSafeFile(path);
  try {
    if (stat.size > 1024 * 1024) throw new Error('Manifest exceeds 1 MiB');
    return await file.readFile('utf8');
  } finally { await file.close(); }
}
export function githubRemote(url: string): string {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/.exec(url.trim());
  if (!match) throw new Error('Git remote must be a GitHub HTTPS or SSH repository without embedded credentials');
  return `https://github.com/${match[1].replace(/\.git$/, '')}.git`;
}
