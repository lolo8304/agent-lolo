import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { gitPrefix, checkedGitPath, stagedFilesSafe, githubRemote } from '../shared/git.ts';
import { openSafeFile } from '../../features/file-access/index.ts';

export function createGitDiff(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'git_diff',
    description: 'Read the diff for one explicit safe file. Credential paths and wildcard pathspecs are not allowed.',
    schema: z.object({cwd: z.string().min(1).default('.').describe('Local repository directory'), path: z.string().min(1), staged: z.boolean().default(false)}).strict(),
    permission: 'read',
    async run(input) {
      await checkedGitPath(input.cwd, input.path);
      return run({ binary: 'git', args: [...gitPrefix, 'diff', '--no-ext-diff', '--no-textconv', ...(input.staged ? ['--cached'] : []), '--', input.path], cwd: input.cwd });
    },
  });
}
export default createGitDiff();
