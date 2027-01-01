import { resolve } from 'node:path';
import { z } from 'zod';
import { defineTool } from '../command.ts';
import { captureProcess } from '../shared/process.ts';
import { requiresDeleteConfirmation, assertDeletionApproved } from '../../features/guard-rails/deletion.ts';

export default defineTool({
  name: 'run_check',
  description: 'Run one test, type check, syntax check or build using an executable and literal argument array, without shell interpretation. Supply a stable target name and cwd. Captures real exit status, duration and stdout/stderr; times out after at most 20 seconds and waits for process cleanup. passed means the command exited successfully, not proof that tests were discovered or the task is complete. No automatic retry. Use this instead of piping test output through head.',
  permission: 'execute',
  schema: z.object({
    executable: z.string().min(1).regex(/^[^\r\n\0]+$/),
    args: z.array(z.string()).max(256),
    target: z.string().trim().min(1).max(120),
    cwd: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(1).max(20000).optional(),
  }).strict(),
  run: async input => {
    if (requiresDeleteConfirmation({ id: '', name: 'run_check', input })) assertDeletionApproved();
    const result = { ...await captureProcess(input.executable, input.args, { cwd: resolve(input.cwd ?? '.'), timeoutMs: input.timeoutMs ?? 20000 }), target: input.target };
    if (result.status !== 'passed') throw new Error(JSON.stringify(result));
    return result;
  },
});
