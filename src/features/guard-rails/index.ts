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

interface GateOptions {
  mode: GuardRailsMode;
  confirm: (call: ToolCall) => Promise<GateDecision | boolean>;
  sessionAllowed?: Set<string>;
  sensitiveAllowed?: Set<string>;
  simpleAllowed?: ReadonlySet<string>;
  remember?: (name: string) => Promise<void>;
  requireApproval?: boolean;
  requireEveryTime?: boolean;
}

export async function gate(call: ToolCall, command: ToolCommand | undefined, options: GateOptions): Promise<boolean> {
  if (options.requireEveryTime) {
    try {
      const answer = await options.confirm({ ...call, alwaysConfirm: true });
      return answer === true || answer === 'once';
    } catch { return false; }
  }
  if (options.mode === 'off') return true;
  if ((options.requireApproval ? options.sensitiveAllowed : options.sessionAllowed)?.has(call.name)) return true;
  if (options.mode === 'simple' && !options.requireApproval) {
    // An explicit project list replaces the metadata-based defaults.
    if (options.simpleAllowed ? options.simpleAllowed.has(call.name)
      : !ASK_FIRST.has(call.name) && command?.permission === 'read') return true;
  }
  try {
    const decision = await options.confirm(call);
    if (decision === 'always') {
      await options.remember?.(call.name);
      options.sessionAllowed?.add(call.name);
      if (options.requireApproval) options.sensitiveAllowed?.add(call.name);
      return true;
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
  const sensitiveAllowed = new Set<string>();
  const sessionAllowed = options.policy?.sessionAllowed ?? new Set<string>();
  return {
    name: 'guard-rails',
    authorizeFile(access, call) {
      return gate({ ...call, fileAccess: [access] }, undefined, {
        mode, confirm: options.confirm, sessionAllowed, sensitiveAllowed, requireApproval: true,
        remember: options.policy ? name => options.policy!.allowForSession(name) : undefined,
      });
    },
    authorizeTool(call, command) {
      return gate(call, command, {
        mode,
        requireApproval: Boolean(call.fileAccess?.length),
        requireEveryTime: requiresDeleteConfirmation(call, command),
        confirm: options.confirm,
        sessionAllowed, sensitiveAllowed,
        simpleAllowed: options.policy?.simpleAllowed,
        remember: options.policy ? name => options.policy!.allowForSession(name) : undefined,
      });
    },
  };
}
