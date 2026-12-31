import { createHash } from 'node:crypto';
import type { ToolCommand } from '../../tools/command.ts';
import type { HarnessFeature, ToolCall } from '../feature.ts';
import { requiresDeleteConfirmation } from './deletion.ts';
import type { ToolPolicy } from './tool-policy.ts';

export type GuardRailsMode = 'off' | 'simple' | 'strict';
export type GateDecision = 'once' | 'always' | 'deny';

export function parseGuardRailsMode(value: string = 'simple'): GuardRailsMode {
  if (value === 'off' || value === 'simple' || value === 'strict') return value;
  throw new Error('GUARD_RAILS must be off, simple, or strict');
}

export function parseGateDecision(answer: string): GateDecision {
  switch (answer.trim().toLowerCase()) {
    case '1': case 'o': case 'once': case 'y': case 'yes': return 'once';
    case '2': case 'a': case 'always': return 'always';
    default: return 'deny';
  }
}

export const ASK_FIRST: ReadonlySet<string> = new Set(['write_file', 'edit_file', 'replace_line', 'bash', 'git_add', 'git_commit', 'git_push', 'gh_pr_create', 'gh_issue_create', 'k8s_apply', 'k8s_delete']);

/** Stable JSON ordering makes equivalent argument objects share an approval key. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)]),
  );
  return value;
}

export function permissionHash(call: ToolCall, permission?: ToolCommand['permission']): string {
  return createHash('sha256').update(JSON.stringify(canonical({
    name: call.name, input: call.input, cwd: process.cwd(), fileAccess: call.fileAccess ?? [], permission: permission ?? 'unspecified',
    shell: call.name === 'bash' ? { runtime: process.env.SHELL_RUNTIME ?? 'host', image: process.env.SHELL_CONTAINER_IMAGE ?? '' } : undefined,
  }))).digest('hex');
}

interface GateOptions {
  mode: GuardRailsMode;
  confirm: (call: ToolCall) => Promise<GateDecision | boolean>;
  decisions?: Map<string, 'always' | 'deny'>;
  simpleAllowed?: ReadonlySet<string>;
  remember?: (hash: string, decision: 'always' | 'deny') => Promise<void>;
  requireApproval?: boolean;
  requireEveryTime?: boolean;
}

export async function gate(call: ToolCall, command: ToolCommand | undefined, options: GateOptions): Promise<boolean> {
  const promptCall: ToolCall = { ...call, permission: command?.permission ?? 'unspecified' };
  if (options.requireEveryTime) {
    try {
      const answer = await options.confirm({ ...promptCall, alwaysConfirm: true });
      return answer === true || answer === 'once';
    } catch { return false; }
  }
  if (options.mode === 'off') return true;
  const hash = permissionHash(call, command?.permission);
  const remembered = options.decisions?.get(hash);
  if (remembered) return remembered === 'always';
  if (options.mode === 'simple' && !options.requireApproval) {
    // An explicit project list replaces the metadata-based defaults.
    if (options.simpleAllowed ? options.simpleAllowed.has(call.name)
      : !ASK_FIRST.has(call.name) && command?.permission === 'read') return true;
  }
  try {
    const decision = await options.confirm(promptCall);
    if (decision === 'always' || decision === 'deny' || decision === false) {
      const saved = decision === 'always' ? 'always' : 'deny';
      await options.remember?.(hash, saved);
      options.decisions?.set(hash, saved);
      return saved === 'always';
    }
    // Boolean confirmations remain compatible with programmatic callers.
    return decision === 'once' || decision === true;
  } catch {
    return false;
  }
}

export function createGuardRailsFeature(options: {
  mode: GuardRailsMode;
  confirm: GateOptions['confirm'];
  policy?: ToolPolicy;
}): HarnessFeature {
  const mode = parseGuardRailsMode(options.mode);
  const decisions = options.policy?.decisions ?? new Map<string, 'always' | 'deny'>();
  const remember = options.policy
    ? (hash: string, decision: 'always' | 'deny') => options.policy!.remember(hash, decision) : undefined;
  return {
    name: 'guard-rails',
    authorizeFile(access, call) {
      return gate({ ...call, fileAccess: [access] }, undefined, {
        mode, confirm: options.confirm, decisions, requireApproval: true, remember,
      });
    },
    authorizeTool(call, command) {
      return gate(call, command, {
        mode,
        requireApproval: Boolean(call.fileAccess?.length),
        requireEveryTime: requiresDeleteConfirmation(call, command),
        confirm: options.confirm,
        decisions,
        simpleAllowed: options.policy?.simpleAllowed,
        remember,
      });
    },
  };
}
