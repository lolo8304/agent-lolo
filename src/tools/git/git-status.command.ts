import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { gitPrefix, checkedGitPath, stagedFilesSafe, githubRemote } from '../shared/git.ts';
import { openSafeFile } from '../../features/file-access/index.ts';

export function createGitStatus(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'git_status',
    description: 'Inspect working tree and index status without changing files.',
    schema: z.object({cwd: z.string().min(1).default('.').describe('Local repository directory')}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'git', args: [...gitPrefix, 'status', '--short', '--branch'], cwd: input.cwd });
    },
  });
}
export default createGitStatus();
