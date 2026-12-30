import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';


export function createGhIssueList(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'gh_issue_list',
    description: 'List GitHub issues as JSON using browser authentication.',
    schema: z.object({repo, state: z.enum(['open', 'closed', 'all']).default('open'), limit: z.number().int().min(1).max(100).default(30)}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'gh', args: ['issue', 'list', '--repo', input.repo, '--state', input.state, '--limit', String(input.limit), '--json', 'number,title,state,url'], auth: 'github' });
    },
  });
}
export default createGhIssueList();
