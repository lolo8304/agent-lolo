import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { resource } from '../shared/kubernetes.ts';
import { readManifest } from '../shared/git.ts';

export function createK8SDescribe(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'k8s_describe',
    description: 'Describe an allow-listed Kubernetes resource using the existing browser-login plugin.',
    schema: z.object({context: value.optional().describe('Explicit kubeconfig context, or current context'), namespace: value.default('default'), resource, name: value}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'kubectl', args: ['describe', input.resource, input.name, '--namespace', input.namespace], context: input.context, auth: 'kubernetes' });
    },
  });
}
export default createK8SDescribe();
