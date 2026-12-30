import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { gitPrefix, checkedGitPath, stagedFilesSafe, githubRemote } from '../shared/git.ts';
import { openSafeFile } from '../../features/file-access/index.ts';

export function createGitCommit(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'git_commit',
    description: 'Create a commit from the current index after checking staged paths for protected files. Commit hooks may execute.',
    schema: z.object({cwd: z.string().min(1).default('.').describe('Local repository directory'), message: z.string().min(1).max(10000)}).strict(),
    permission: 'write',
    async run(input) {
      await stagedFilesSafe(input.cwd, run);
      return run({ binary: 'git', args: [...gitPrefix, 'commit', '--message', input.message], cwd: input.cwd });
    },
  });
}
export default createGitCommit();
