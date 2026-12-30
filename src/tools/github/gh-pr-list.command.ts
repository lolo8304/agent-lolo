import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';


export function createGhPrList(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'gh_pr_list',
    description: 'List GitHub pull requests as JSON. Opens browser authentication when necessary.',
    schema: z.object({repo, state: z.enum(['open', 'closed', 'merged', 'all']).default('open'), limit: z.number().int().min(1).max(100).default(30)}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'gh', args: ['pr', 'list', '--repo', input.repo, '--state', input.state, '--limit', String(input.limit), '--json', 'number,title,state,url,headRefName,baseRefName'], auth: 'github' });
    },
  });
}
export default createGhPrList();
