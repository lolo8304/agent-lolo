import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import type { ModelRequest, ToolCall } from '../feature.ts';
import type { AgentTool } from '../../tools.ts';
import { toolOutcome } from '../progress/evidence.ts';
import { taskDefinitionSchema, type TaskDefinition, type TaskSnapshot, type TaskBlocker } from './schema.ts';
export type { TaskDefinition, TaskSnapshot } from './schema.ts';

type Check = TaskSnapshot['checks'][number] & { generation: number };
const nextActions: Record<TaskBlocker['code'], string> = {
  verification_failed: 'Inspect the first diagnostic, make one supported repair, then rerun the same failing check.',
  verification_missing: 'Run the missing verification targets before claiming completion.',
  verification_stale: 'Rerun the verification checks after the latest change or command that could modify files.',
  permission: 'Obtain the required permission before retrying the denied operation.',
  scope: 'Use tools allowed by the requested task scope; do not perform the blocked operation.',
  outcome_unknown: 'Inspect the retained results and actual state before any retry; the operation may already have executed.',
  operation_failed: 'Inspect the failed operation and its diagnostic before retrying or changing the approach.',
  target_limit: 'Narrow the task to at most 32 verification identities.',
  budget: 'Review the retained results and narrow the remaining work before continuing with a new task budget.',
  deadline: 'Inspect completed and interrupted operations before continuing with a smaller task.',
  repair_limit: 'Review the failed attempts and change the approach before another repair.',
  cancelled: 'Inspect retained checkpoints before resuming; do not replay unknown operations.',
  context: 'Reduce the task or context requirements before continuing.',
  workflow: 'Inspect the unmet trusted postconditions or final-response protocol before claiming completion.',
  transport: 'Resolve the model/request failure before continuing; completed tool results are retained.',
};
function blocker(code: TaskBlocker['code'], detail: string): TaskBlocker { return { code, detail: detail.slice(0, 1200), nextAction: nextActions[code] }; }
function diagnostic(result: Anthropic.ToolResultBlockParam): { text: string; value: Record<string, unknown> } {
  const raw = typeof result.content === 'string' ? result.content : '';
  let value: Record<string, unknown> = {};
  try { const parsed = JSON.parse(raw); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed; } catch { /* Plain authorization/schema failures. */ }
  const text = [value.stderr, value.stdout].filter(part => typeof part === 'string' && part.trim()).join('\n') || raw;
  return { text: text.trim().slice(0, 800), value };
}
function category(value: Record<string, unknown>, text: string): Check['category'] {
  if (value.status === 'timed_out') return 'timeout';
  if (value.stage === 'syntax' || /SyntaxError|error TS1\d{3}/.test(text)) return 'syntax';
  if (/error TS\d+/.test(text)) return 'types';
  if (/Cannot find module|ModuleNotFound|ERR_MODULE_NOT_FOUND|failed to parse|test suite failed to run/i.test(text)) return 'runner';
  if (/TypeError|ReferenceError|RangeError/.test(text)) return 'runtime';
  if (/AssertionError|expect\(|Expected:|FAIL\b/.test(text)) return 'assertion';
  return 'process';
}

/** Observed execution facts, never a semantic oracle or an approval grant. */
export class TaskProgress {
  private readonly definition;
  private value: TaskSnapshot | null = null;
  private readonly checks = new Map<string, Check>();
  private generation = 0;
  private executed = false;
  private trusted = false;
  private issue: TaskBlocker | null = null;
  private failureTool: string | undefined;
  constructor(definition: TaskDefinition, privateNotify: (snapshot: TaskSnapshot) => void = () => {}) {
    this.definition = taskDefinitionSchema.parse(definition);
    if (new Set(this.definition.requiredTargets).size !== this.definition.requiredTargets.length) throw new Error('Task verification targets must be unique');
    this.notify = privateNotify;
  }
  private readonly notify: (snapshot: TaskSnapshot) => void;
  get snapshot(): TaskSnapshot | null { return this.value ? structuredClone(this.value) : null; }
  start(prompt: string): void {
    this.checks.clear(); this.generation = 0; this.executed = false; this.trusted = false; this.issue = null; this.failureTool = undefined;
    for (const target of this.definition.requiredTargets) this.checks.set(`required:${target}`, { target, commandHash: null, status: 'not_run', category: 'process', diagnostic: '', generation: -1 });
    this.value = { version: 1, mode: this.definition.mode, objective: (this.definition.objective ?? prompt).slice(0, 512), state: 'inspecting', terminal: false,
      verification: 'not_run', mutationCount: 0, checks: [], latestObservation: null, blocker: null };
    this.publish();
  }
  private publish(): void {
    if (!this.value) return;
    this.value.checks = [...this.checks.values()].map(({ generation, ...check }) => ({ ...check, status: check.status === 'passed' && generation !== this.generation ? 'stale' : check.status }));
    const statuses = this.value.checks.map(check => check.status);
    this.value.verification = this.trusted ? 'contract' : this.issue?.code === 'outcome_unknown' || statuses.includes('unknown') ? 'unknown'
      : statuses.includes('failed') ? 'failed' : statuses.includes('stale') ? 'stale' : statuses.includes('not_run') ? 'not_run'
      : statuses.length ? 'checks_passed' : this.value.mutationCount || (this.definition.mode === 'change' || this.definition.mode === 'verify') ? 'not_run' : this.executed ? 'unverified' : 'not_required';
    this.notify(structuredClone(this.value));
  }
  scopeReason(call: ToolCall, tool?: AgentTool): string | undefined {
    const mode = this.definition.mode;
    if (mode === 'analysis' && tool?.permission !== 'read' || mode === 'verify' && tool?.permission !== 'read' && call.name !== 'run_check') {
      return `Task scope blocks ${call.name.slice(0, 128)} in ${mode} mode. No operation was executed.`;
    }
    return undefined;
  }
  project(request: ModelRequest): ModelRequest {
    if (!this.value) return request;
    const tools = request.tools?.filter(tool => !('name' in tool) || this.definition.mode !== 'analysis' && this.definition.mode !== 'verify'
      || this.allowedNames?.has(tool.name));
    if (this.definition.mode === 'auto' && !this.value.mutationCount && !this.checks.size && !this.issue) return { ...request, ...(request.tools ? { tools } : {}) };
    const data = { mode: this.value.mode, state: this.value.state, verification: this.value.verification,
      requiredChecks: this.value.checks.length, failedChecks: this.value.checks.filter(check => check.status === 'failed').length,
      missingChecks: this.value.checks.filter(check => check.status === 'not_run' || check.status === 'stale' || check.status === 'unknown').length };
    const guidance = 'Task progress (application state): ' + JSON.stringify(data) + '\nA successful edit does not clear a failed check. Reuse observed results; do not weaken or rename checks to hide failures. Once the requested work and required checks are satisfied, answer directly. If blocked, report the observed blocker and next action. Process success alone is not semantic verification.';
    return { ...request, ...(request.tools ? { tools } : {}), system: Array.isArray(request.system) ? [...request.system, { type: 'text', text: guidance }] : [request.system, guidance].filter(Boolean).join('\n\n') };
  }
  private allowedNames?: Set<string>;
  registerTools(tools: readonly AgentTool[]): void { this.allowedNames = new Set(tools.filter(tool => !this.scopeReason({ id: '', name: tool.definition.name, input: {} }, tool)).map(tool => tool.definition.name)); }
  filterTools(request: ModelRequest): ModelRequest {
    return request.tools && (this.definition.mode === 'analysis' || this.definition.mode === 'verify')
      ? { ...request, tools: request.tools.filter(tool => 'name' in tool && this.allowedNames?.has(tool.name)) } : request;
  }
  begin(call: ToolCall, tool?: AgentTool): void {
    if (!this.value) return;
    this.value.state = call.name === 'run_check' ? this.value.mutationCount || this.checks.size && [...this.checks.values()].some(check => check.commandHash) ? 'verifying' : 'reproducing'
      : tool?.permission === 'write' || tool?.permission === 'delete' ? 'repairing' : 'inspecting';
    this.publish();
  }
  observe(call: ToolCall, result: Anthropic.ToolResultBlockParam, tool?: AgentTool): void {
    if (!this.value) return;
    const outcome = toolOutcome(result), detail = diagnostic(result);
    this.value.latestObservation = { tool: call.name.slice(0, 128), outcome, diagnostic: outcome === 'succeeded' ? '' : detail.text };
    if (outcome === 'unknown' || outcome === 'denied' || /^Task scope blocks/.test(detail.text)) {
      this.issue = blocker(outcome === 'unknown' ? 'outcome_unknown' : outcome === 'denied' ? 'permission' : 'scope', detail.text); this.publish(); return;
    }
    if (outcome === 'not-executed') { this.publish(); return; }
    if (outcome === 'succeeded' && this.failureTool === call.name && this.issue?.code === 'operation_failed') this.issue = null;
    const input = call.input as Record<string, unknown> | null;
    if (call.name === 'run_check' && input && typeof input.target === 'string' && typeof input.executable === 'string' && Array.isArray(input.args) && input.args.every(arg => typeof arg === 'string')) {
      const target = input.target.slice(0, 120);
      const hash = createHash('sha256').update(JSON.stringify([resolve(typeof input.cwd === 'string' ? input.cwd : '.'), input.executable, input.args])).digest('hex');
      const key = `${target}:${hash}`;
      this.checks.delete(`required:${target}`);
      if (!this.checks.has(key) && this.checks.size >= 32) this.issue = blocker('target_limit', 'Too many distinct verification identities.');
      else {
        const passed = !result.is_error && detail.value.status === 'passed' && detail.value.exitCode === 0 && detail.value.signal == null;
        const failed = result.is_error || detail.value.status === 'failed' || detail.value.status === 'timed_out' || typeof detail.value.exitCode === 'number' && detail.value.exitCode !== 0;
        this.checks.set(key, { target, commandHash: hash, status: passed ? 'passed' : failed ? 'failed' : 'unknown', generation: this.generation,
          category: category(detail.value, detail.text), diagnostic: passed ? '' : detail.text });
      }
      this.value.state = [...this.checks.values()].every(check => check.status === 'passed' && check.generation === this.generation) ? 'ready' : this.value.mutationCount ? 'verifying' : 'reproducing';
    } else if (outcome === 'succeeded') {
      if (tool?.permission !== 'read') { this.executed = true; this.generation++; }
      if (tool?.permission === 'write' || tool?.permission === 'delete') { this.value.mutationCount++; this.value.state = 'repairing'; }
    } else if (tool?.permission !== 'read') {
      this.issue = blocker('operation_failed', detail.text); this.failureTool = call.name;
    }
    this.publish();
  }
  trustedReady(): void { if (this.value) { this.trusted = true; this.value.state = 'ready'; this.publish(); } }
  finish(): TaskSnapshot {
    const value = this.value!;
    const failed = value.checks.find(check => check.status === 'failed');
    const unknown = value.checks.find(check => check.status === 'unknown');
    const missing = value.checks.filter(check => check.status === 'not_run');
    const stale = value.checks.filter(check => check.status === 'stale');
    if (this.trusted) { value.state = 'verified'; value.blocker = null; }
    else if (this.issue) { value.state = 'blocked'; value.blocker = this.issue; }
    else if (failed) { value.state = 'blocked'; value.blocker = blocker('verification_failed', `Target ${JSON.stringify(failed.target)}: ${failed.diagnostic}`); }
    else if (unknown) { value.state = 'blocked'; value.blocker = blocker('outcome_unknown', `No reliable result for ${JSON.stringify(unknown.target)}.`); }
    else if (missing.length) { value.state = 'blocked'; value.blocker = blocker('verification_missing', `Missing targets: ${missing.map(check => JSON.stringify(check.target)).join(', ')}.`); }
    else if (stale.length) { value.state = 'blocked'; value.blocker = blocker('verification_stale', `Stale targets: ${stale.map(check => JSON.stringify(check.target)).join(', ')}.`); }
    else if ((this.definition.mode === 'change' || this.definition.mode === 'verify' || value.mutationCount > 0) && !value.checks.length) { value.state = 'blocked'; value.blocker = blocker('verification_missing', 'The task requires a recorded fresh verification check.'); }
    else value.state = 'completed';
    value.terminal = true; this.publish(); return this.snapshot!;
  }
  fail(error: unknown, signal: AbortSignal): void {
    if (!this.value) return;
    const name = error instanceof Error ? error.name : '';
    const message = error instanceof Error ? error.message : '';
    const code = /^Agent paused: task deadline reached/.test(message) ? 'deadline' : signal.aborted ? 'cancelled' : name === 'BudgetPausedError' ? /repair attempt|repeated tool failure/.test(message) ? 'repair_limit' : 'budget'
      : name === 'ContextPausedError' ? 'context' : name === 'WorkflowCompletionError' ? 'workflow' : 'transport';
    this.value.state = 'blocked'; this.value.terminal = true; this.value.blocker = blocker(code, `Task stopped: ${code}. Completed results remain in the retained history.`); this.publish();
  }
}

export function formatTaskReport(task: TaskSnapshot): string {
  const lines = [`Task ${task.state}${task.blocker ? `: ${task.blocker.code}` : ''}.`, `Changes observed: ${task.mutationCount}. Verification: ${task.verification}.`];
  for (const status of ['passed', 'failed', 'stale', 'not_run', 'unknown']) {
    const checks = task.checks.filter(check => check.status === status);
    if (checks.length) lines.push(`Checks ${status}: ${checks.map(check => JSON.stringify(check.target)).join(', ')}.`);
  }
  if (task.blocker) lines.push(`Blocker: ${JSON.stringify(task.blocker.detail)}`, `Next action: ${task.blocker.nextAction}`);
  return lines.join('\n');
}
