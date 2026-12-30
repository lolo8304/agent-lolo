import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';


export function createGhPrCreate(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'gh_pr_create',
    description: 'Create a GitHub pull request with an explicit title and body. Uses browser authentication; body is passed through stdin.',
    schema: z.object({repo, title: z.string().min(1).max(500), body: z.string().max(60000), base: value.default('main'), head: value, draft: z.boolean().default(true)}).strict(),
    permission: 'write',
    async run(input) {
      return run({ binary: 'gh', args: ['pr', 'create', '--repo', input.repo, '--title', input.title, '--body-file', '-', '--base', input.base, '--head', input.head, ...(input.draft ? ['--draft'] : [])], input: input.body, auth: 'github' });
    },
  });
}
export default createGhPrCreate();
