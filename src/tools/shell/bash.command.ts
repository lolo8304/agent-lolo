import { cancellationSignal } from '../../features/cancellation/index.ts';
import { exec } from 'node:child_process';
import { resolve } from 'node:path';
import { z } from 'zod';
import { requiresDeleteConfirmation, assertDeletionApproved } from '../../features/guard-rails/deletion.ts';
import { defineTool } from '../command.ts';
import { shellRuntime, containerPlan, runContainer } from '../../features/isolation/index.ts';

export default defineTool({
  name: 'bash',
  description: 'Run a shell command using /bin/bash. Returns stdout, stderr, and exitCode. Optional cwd resolves from the agent working directory. Output is limited to 1 MiB per stream. An optional experimental Docker/Podman backend may execute this tool in a container with the project mounted at /workspace; its working directory must stay inside the project. Other tools still run on the host.',
  schema: z.object({
    command: z.string().min(1),
    cwd: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(1).max(120000).optional(),
  }).strict(),
  run: async ({ command, cwd, timeoutMs }) => {
    if (requiresDeleteConfirmation({ name: 'bash', id: '', input: { command } })) assertDeletionApproved();
    const configured = shellRuntime();
    if (configured.runtime !== 'host') {
      const plan = await containerPlan(configured.runtime, configured.image!, command, cwd);
      return { ...await runContainer(plan, timeoutMs ?? 30000), execution: configured.runtime };
    }
    return new Promise((resolveResult, reject) => {
    exec(command, {
      cwd: resolve(cwd ?? '.'),
      shell: '/bin/bash',
      timeout: timeoutMs ?? 30000,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
      signal: cancellationSignal(),
      killSignal: cancellationSignal() ? 'SIGKILL' : 'SIGTERM',
    }, (error, stdout, stderr) => {
      const result = { stdout, stderr, exitCode: error ? error.code ?? null : 0, signal: error?.signal ?? null };
      if (error) {
        reject(new Error(JSON.stringify({ ...result, message: error.message, killed: error.killed })));
      } else {
        resolveResult(result);
      }
    });
    });
  },
});
