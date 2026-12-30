import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { gitPrefix, checkedGitPath, stagedFilesSafe, githubRemote } from '../shared/git.ts';
import { openSafeFile } from '../../features/file-access/index.ts';

export function createGitAdd(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'git_add',
    description: 'Stage explicitly named regular safe files. Does not stage whole directories or credential files.',
    schema: z.object({cwd: z.string().min(1).default('.').describe('Local repository directory'), paths: z.array(z.string().min(1)).min(1).max(100)}).strict(),
    permission: 'write',
    async run(input) {
      for (const path of input.paths) { const checked = await checkedGitPath(input.cwd, path); const { file } = await openSafeFile(checked); await file.close(); }
      return run({ binary: 'git', args: [...gitPrefix, 'add', '--', ...input.paths], cwd: input.cwd });
    },
  });
}
export default createGitAdd();
