import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';


export function createGhPrView(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'gh_pr_view',
    description: 'Read a GitHub pull request and its checks as JSON using browser-authenticated credentials.',
    schema: z.object({repo, number: z.number().int().positive()}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'gh', args: ['pr', 'view', String(input.number), '--repo', input.repo, '--json', 'number,title,body,state,url,statusCheckRollup'], auth: 'github' });
    },
  });
}
export default createGhPrView();
