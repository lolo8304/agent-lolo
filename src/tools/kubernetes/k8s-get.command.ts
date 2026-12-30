import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { resource } from '../shared/kubernetes.ts';
import { readManifest } from '../shared/git.ts';

export function createK8SGet(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'k8s_get',
    description: 'Read allow-listed Kubernetes resources as JSON through the configured browser-login plugin. Secrets and arbitrary resources are not supported.',
    schema: z.object({context: value.optional().describe('Explicit kubeconfig context, or current context'), namespace: value.default('default'), resource, name: value.optional()}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'kubectl', args: ['get', input.resource, ...(input.name ? [input.name] : []), '--namespace', input.namespace, '-o', 'json'], context: input.context, auth: 'kubernetes' });
    },
  });
}
export default createK8SGet();
