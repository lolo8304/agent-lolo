import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { resource } from '../shared/kubernetes.ts';
import { readManifest } from '../shared/git.ts';

export function createK8SLogs(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'k8s_logs',
    description: 'Read bounded pod logs through the configured browser-login plugin; does not exec into containers.',
    schema: z.object({context: value.optional().describe('Explicit kubeconfig context, or current context'), namespace: value.default('default'), pod: value, container: value.optional(), tail: z.number().int().min(1).max(2000).default(100)}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'kubectl', args: ['logs', input.pod, '--namespace', input.namespace, '--tail', String(input.tail), ...(input.container ? ['--container', input.container] : [])], context: input.context, auth: 'kubernetes' });
    },
  });
}
export default createK8SLogs();
