import { z } from 'zod';
import { safePath } from '../../features/file-access/index.ts';
import { githubEnvironment } from '../../features/authentication/github.ts';
import { kubernetesConfig } from '../../features/authentication/kubernetes.ts';
import { runProcess, type ProcessResult } from './process.ts';

export const value = z.string().min(1).regex(/^(?!-)[^\0\r\n]+$/, 'Expected a value, not a CLI option');
export const repo = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/).describe('GitHub owner/repository');
export interface CLIRequest {
  binary: 'git' | 'gh' | 'kubectl';
  args: string[];
  cwd?: string;
  input?: string;
  auth?: 'github' | 'kubernetes';
  context?: string;
}
export type CommandRunner = (request: CLIRequest) => Promise<ProcessResult>;

export const runCLI: CommandRunner = async request => {
  let env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat', GH_PAGER: 'cat' };
  let args = [...request.args];
  if (request.auth === 'github') {
    // Replace the environment: merging would resurrect omitted ambient token variables.
    env = { ...await githubEnvironment(), GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat', GH_PAGER: 'cat' };
  }
  if (request.auth === 'kubernetes') {
    const config = await kubernetesConfig(request.context);
    args = ['--kubeconfig', config, '--request-timeout=30s', ...args];
  }
  const result = await runProcess(request.binary, args, { cwd: request.cwd ? await safePath(request.cwd) : undefined, env, input: request.input, inheritInput: request.auth === 'kubernetes' && request.input === undefined, timeoutMs: request.auth === 'kubernetes' ? 300000 : 60000 });
  return result;
};
