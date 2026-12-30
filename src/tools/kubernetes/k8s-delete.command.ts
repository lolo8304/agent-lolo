import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { resource } from '../shared/kubernetes.ts';
import { readManifest } from '../shared/git.ts';

export function createK8SDelete(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'k8s_delete',
    description: 'Delete one explicitly named allow-listed Kubernetes resource after authorization. No delete-all or arbitrary flags.',
    schema: z.object({context: value.optional().describe('Explicit kubeconfig context, or current context'), namespace: value.default('default'), resource, name: value}).strict(),
    permission: 'delete',
    async run(input) {
      return run({ binary: 'kubectl', args: ['delete', input.resource, input.name, '--namespace', input.namespace, '--wait=false'], context: input.context, auth: 'kubernetes' });
    },
  });
}
export default createK8SDelete();
