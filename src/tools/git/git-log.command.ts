import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { gitPrefix, checkedGitPath, stagedFilesSafe, githubRemote } from '../shared/git.ts';
import { openSafeFile } from '../../features/file-access/index.ts';

export function createGitLog(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'git_log',
    description: 'Read recent commit metadata without patches or external diff helpers.',
    schema: z.object({cwd: z.string().min(1).default('.').describe('Local repository directory'), limit: z.number().int().min(1).max(100).default(10)}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'git', args: [...gitPrefix, 'log', `-${input.limit}`, '--no-patch', '--format=%h %ad %s', '--date=iso-strict'], cwd: input.cwd });
    },
  });
}
export default createGitLog();
