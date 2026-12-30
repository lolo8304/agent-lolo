import { z } from 'zod';
import { defineTool } from '../command.ts';
import { runCLI, value, repo, type CommandRunner } from '../shared/cli.ts';
import { resource } from '../shared/kubernetes.ts';
import { readManifest } from '../shared/git.ts';

export function createK8SContext(run: CommandRunner = runCLI) {
  return defineTool({
    name: 'k8s_context',
    description: 'Read the current local kubeconfig context name. Does not contact the cluster or expose credentials.',
    schema: z.object({context: value.optional()}).strict(),
    permission: 'read',
    async run(input) {
      return run({ binary: 'kubectl', args: [...(input.context ? ['--context', input.context] : []), 'config', 'current-context'] });
    },
  });
}
export default createK8SContext();
