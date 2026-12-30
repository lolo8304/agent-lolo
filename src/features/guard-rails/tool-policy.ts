import { mkdir, readFile, writeFile, lstat, open, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { constants } from 'node:fs';
import { harnessDirectory, PRIVATE_MODE } from '../home/index.ts';
import { writePrivateFile } from '../authentication/store.ts';

export const DEFAULT_SIMPLE_TOOLS = ['calculate', 'list_files', 'read_file', 'git_status', 'git_diff', 'git_log', 'gh_pr_list', 'gh_pr_view', 'gh_issue_list', 'k8s_context', 'k8s_get', 'k8s_describe', 'k8s_logs'];
const toolName = /^[a-zA-Z0-9_-]{1,128}$/;

/** One process-session's approvals plus the home-directory simple-mode configuration. */
export class ToolPolicy {
  readonly decisions = new Map<string, 'always' | 'deny'>();
  readonly simpleAllowed: ReadonlySet<string>;
  private readonly manualPath: string;

  private constructor(directory: string, names: string[]) {
    this.manualPath = join(directory, 'manual-tools.txt');
    this.simpleAllowed = new Set(names);
  }

  static async open(directory = harnessDirectory()): Promise<ToolPolicy> {
    await mkdir(directory, { recursive: true, mode: PRIVATE_MODE });
    const directoryStat = await lstat(directory);
    if (directoryStat.isSymbolicLink()) throw new Error('Policy directory cannot be a symbolic link');
    if (process.getuid && directoryStat.uid !== process.getuid()) throw new Error('Policy directory must belong to the current user');
    if (process.platform !== 'win32') await chmod(directory, PRIVATE_MODE);
    const simplePath = join(directory, 'allow-simple-tools.txt');
    try {
      await writeFile(simplePath, DEFAULT_SIMPLE_TOOLS.join('\n') + '\n', { flag: 'wx', mode: PRIVATE_MODE });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    if (!(await lstat(simplePath)).isFile()) throw new Error('Policy must be a regular file, not a symbolic link');
    const names = (await readFile(simplePath, 'utf8')).split(/\r?\n/)
      .map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    if (names.some(name => !toolName.test(name))) throw new Error('Invalid tool name in allow-simple-tools.txt');
    const policy = new ToolPolicy(directory, names);
    // Session approvals must never silently carry into a later process session.
    await writePrivateFile(policy.manualPath, '');
    return policy;
  }

  async remember(hash: string, decision: 'always' | 'deny'): Promise<void> {
    if (!/^[a-f0-9]{64}$/.test(hash) || !['always', 'deny'].includes(decision)) throw new Error('Invalid permission decision');
    if (this.decisions.get(hash) === decision) return;
    // Persist before granting: a failed write cannot silently grant approval.
    const file = await open(this.manualPath, constants.O_WRONLY | constants.O_APPEND | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW), PRIVATE_MODE);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1) throw new Error('Manual approvals must be a regular file');
      await file.writeFile(`${hash} ${decision}\n`);
    } finally { await file.close(); }
    this.decisions.set(hash, decision);
  }
}
