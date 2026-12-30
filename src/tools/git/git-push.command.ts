import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { gitPrefix, checkedGitPath, stagedFilesSafe, githubRemote } from '../shared/git.ts';
import { openSafeFile } from '../../features/file-access/index.ts';

export function createGitPush(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'git_push',
    description: 'Push an explicitly named branch to a GitHub remote over HTTPS, using browser-authenticated gh credentials. No force-push.',
    schema: z.object({cwd: z.string().min(1).default('.').describe('Local repository directory'), remote: value.default('origin'), branch: z.string().regex(/^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'Explicit branch name only; no force, deletion, or refspec syntax')}).strict(),
    permission: 'write',
    async run(input) {
      const remote = await run({ binary: 'git', args: [...gitPrefix, 'remote', 'get-url', input.remote], cwd: input.cwd });
      const url = githubRemote(remote.stdout);
      return run({ binary: 'git', args: [...gitPrefix, '-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', url, input.branch], cwd: input.cwd, auth: 'github' });
    },
  });
}
export default createGitPush();
