import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';


export function createGhIssueCreate(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'gh_issue_create',
    description: 'Create a GitHub issue with an explicit title and body. Uses browser authentication and stdin for body text.',
    schema: z.object({repo, title: z.string().min(1).max(500), body: z.string().max(60000)}).strict(),
    permission: 'write',
    async run(input) {
      return run({ binary: 'gh', args: ['issue', 'create', '--repo', input.repo, '--title', input.title, '--body-file', '-'], input: input.body, auth: 'github' });
    },
  });
}
export default createGhIssueCreate();
