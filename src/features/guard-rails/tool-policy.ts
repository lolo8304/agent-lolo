import { mkdir, readFile, writeFile, lstat, open } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { constants } from 'node:fs';
import { writePrivateFile } from '../authentication/store.ts';

export const DEFAULT_SIMPLE_TOOLS = ['calculate', 'list_files', 'read_file', 'git_status', 'git_diff', 'git_log', 'gh_pr_list', 'gh_pr_view', 'gh_issue_list', 'k8s_context', 'k8s_get', 'k8s_describe', 'k8s_logs'];
const toolName = /^[a-zA-Z0-9_-]{1,128}$/;

/** One process-session's approvals plus the project simple-mode configuration. */
export class ToolPolicy {
  readonly sessionAllowed = new Set<string>();
  readonly simpleAllowed: ReadonlySet<string>;
  private readonly manualPath: string;

  private constructor(directory: string, names: string[]) {
    this.manualPath = join(directory, 'manual-tools.txt');
    this.simpleAllowed = new Set(names);
  }

  static async open(directory = resolve('.harness')): Promise<ToolPolicy> {
    await mkdir(directory, { recursive: true });
    if ((await lstat(directory)).isSymbolicLink()) throw new Error('Policy directory cannot be a symbolic link');
    const simplePath = join(directory, 'allow-simple-tools.txt');
    try {
      await writeFile(simplePath, DEFAULT_SIMPLE_TOOLS.join('\n') + '\n', { flag: 'wx' });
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

  async allowForSession(name: string): Promise<void> {
    if (!toolName.test(name)) throw new Error('Invalid tool name for session approval');
    if (this.sessionAllowed.has(name)) return;
    // Persist before granting: a failed write cannot silently grant approval.
    const file = await open(this.manualPath, constants.O_WRONLY | constants.O_APPEND | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW), 0o600);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1) throw new Error('Manual approvals must be a regular file');
      await file.writeFile(`${name}\n`);
    } finally { await file.close(); }
    this.sessionAllowed.add(name);
  }
}
