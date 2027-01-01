import { resolve } from 'node:path';
import { z } from 'zod';
import { captureProcess, type CapturedProcessResult } from './process.ts';
import { requiresDeleteConfirmation, assertDeletionApproved } from '../../features/guard-rails/deletion.ts';

export const scriptFields = {
  code: z.string().min(1).max(1024 * 1024),
  args: z.array(z.string().regex(/^[^\0]*$/)).max(256).default([]),
  cwd: z.string().min(1).optional(),
  timeoutMs: z.number().int().min(1).max(20000).optional(),
};

interface ScriptRequest {
  name: 'run_python' | 'run_javascript';
  language: 'python' | 'javascript';
  executable: string;
  syntaxArgs: readonly string[];
  executionArgs: readonly string[];
  code: string;
  args: readonly string[];
  cwd?: string;
  timeoutMs?: number;
}

/** Two supervised, shell-free stages sharing one deadline and the same source. */
export async function runValidatedScript(request: ScriptRequest, capture = captureProcess, now = () => performance.now()) {
  if (requiresDeleteConfirmation({ id: '', name: request.name, input: { code: request.code, args: request.args } })) assertDeletionApproved();
  const started = now();
  const timeoutMs = request.timeoutMs ?? 20000;
  const options = { cwd: resolve(request.cwd ?? '.'), input: request.code, timeoutMs };
  const syntax = await capture(request.executable, request.syntaxArgs, options);
  const finish = (result: CapturedProcessResult, stage: 'syntax' | 'execution') => {
    const value = { ...result, language: request.language, stage, syntaxValidated: stage === 'execution',
      durationMs: Math.max(0, now() - started), validationDurationMs: syntax.durationMs };
    if (value.status !== 'passed') throw new Error(JSON.stringify(value));
    return value;
  };
  if (syntax.status !== 'passed') return finish(syntax, 'syntax');
  const remaining = Math.floor(timeoutMs - (now() - started));
  if (remaining <= 0) return finish({ stdout: '', stderr: '', exitCode: null, signal: null, status: 'timed_out', durationMs: 0,
    error: 'Script deadline reached after syntax validation; execution did not start.' }, 'execution');
  return finish(await capture(request.executable, [...request.executionArgs, ...request.args], { ...options, timeoutMs: remaining }), 'execution');
}
