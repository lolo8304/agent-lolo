import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcess, type ProcessRunner } from '../../tools/shared/process.ts';
import type { TelemetryMetadata } from './schema.ts';

export const settingEnvironment: Record<string, string> = {
  model: 'MODEL', profile: 'EXECUTION_PROFILE', guardRails: 'GUARD_RAILS', skills: 'SKILLS', phases: 'PHASES',
  contextStrategy: 'CONTEXT_STRATEGY', contextMargin: 'CONTEXT_MARGIN', maxPhases: 'MAX_PHASES', phaseMaxSteps: 'PHASE_MAX_STEPS', phaseMaxTokens: 'PHASE_MAX_TOKENS',
  contextWindow: 'CONTEXT_WINDOW', maxInputTokens: 'CONTEXT_WINDOW', maxTokens: 'MAX_OUTPUT_TOKENS', maxResult: 'MAX_RESULT',
  maxSteps: 'MAX_STEPS', maxToolRounds: 'MAX_TOOL_ROUNDS', maxTaskTokens: 'MAX_TOKENS', maxTaskMs: 'MAX_TASK_MS', modelTimeoutMs: 'MODEL_TIMEOUT_MS',
  compactAt: 'COMPACT_AT', summaryTokens: 'SUMMARY_TOKENS', maxRepeatedFailures: 'MAX_REPEATED_FAILURES', maxToolCallsPerResponse: 'MAX_TOOL_CALLS_PER_RESPONSE', toolGroups: 'TOOL_GROUPS',
};
export function configurationProvenance(sources: Record<string, string>, flags: { model?: string; profile?: string; 'guard-rails'?: string; streaming?: boolean } = {}): NonNullable<TelemetryMetadata['provenance']> {
  const result: Record<string, string> = {};
  for (const [key, env] of Object.entries(settingEnvironment)) {
    result[key] = process.env[env] ? sources[env] ?? 'environment' : 'default';
  }
  if (flags.model !== undefined) result.model = 'cli';
  if (flags.profile !== undefined) result.profile = 'cli';
  if (flags['guard-rails'] !== undefined) result.guardRails = 'cli';
  result.streaming = flags.streaming !== undefined ? 'cli' : 'default';
  return result as NonNullable<TelemetryMetadata['provenance']>;
}

/** Best-effort local source identity only; never persist paths, status output or errors. */
export async function readSourceRevision(run: ProcessRunner = runProcess, directory = fileURLToPath(new URL('../../../', import.meta.url))): Promise<NonNullable<TelemetryMetadata['source']>> {
  const unavailable = { revision: null, dirty: null };
  const options = { cwd: directory, timeoutMs: 1000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } };
  try {
    const root = (await run('git', ['rev-parse', '--show-toplevel'], options)).stdout.trim();
    if (resolve(root) !== resolve(directory)) return unavailable;
    const revision = (await run('git', ['rev-parse', 'HEAD'], options)).stdout.trim();
    if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(revision)) return unavailable;
    const status = await run('git', ['-c', 'core.fsmonitor=false', 'status', '--porcelain', '--untracked-files=normal'], options);
    return { revision, dirty: Boolean(status.stdout.trim()) };
  } catch { return unavailable; }
}
