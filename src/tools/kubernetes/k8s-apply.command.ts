import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { resource } from '../shared/kubernetes.ts';
import { readManifest } from '../shared/git.ts';

export function createK8SApply(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'k8s_apply',
    description: 'Apply a local safe Kubernetes manifest through browser-authenticated cluster access. This changes cluster state.',
    schema: z.object({context: value.optional().describe('Explicit kubeconfig context, or current context'), namespace: value.default('default'), path: z.string().min(1)}).strict(),
    permission: 'write',
    async run(input) {
      const manifest = await readManifest(input.path);
      return run({ binary: 'kubectl', args: ['apply', '--namespace', input.namespace, '-f', '-'], input: manifest, context: input.context, auth: 'kubernetes' });
    },
  });
}
export default createK8SApply();
