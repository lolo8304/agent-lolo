import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import type { HarnessFeature } from '../feature.ts';
import { cancellationSignal } from '../cancellation/index.ts';
import { eventSchema, usageSchema, type TelemetryData, type TelemetryEvent } from './schema.ts';
export type { TelemetryEvent, TelemetryData, TelemetryMetadata } from './schema.ts';

interface Scope {
  runId: string; scopeId: string; role: 'lead' | 'phase'; parentSpanId: string | null;
  started: number; clock: () => number; features: readonly HarnessFeature[];
  requestKind?: 'summary';
}
const scopes = new AsyncLocalStorage<Scope>();

/** Metadata observers are optional and best effort; they cannot change execution outcomes. */
export function telemetry(type: TelemetryEvent['type'], data: TelemetryData | (() => TelemetryData), extra: Partial<TelemetryEvent> = {}): void {
  const scope = scopes.getStore();
  if (!scope) return;
  let value: TelemetryData;
  try { value = typeof data === 'function' ? data() : data; } catch { return; }
  const parsed = eventSchema.safeParse({ version: 1, type, data: value, runId: scope.runId, scopeId: scope.scopeId, role: scope.role,
    parentSpanId: scope.parentSpanId, at: new Date().toISOString(), offsetMs: Math.max(0, scope.clock() - scope.started), ...extra });
  if (!parsed.success) return;
  for (const feature of scope.features) {
    try { void Promise.resolve(feature.onTelemetry?.(structuredClone(parsed.data))).catch(() => {}); }
    catch { /* Observability never fails or retries an actual operation. */ }
  }
}

export function withTelemetry<T>(features: readonly HarnessFeature[], clock: (() => number) | undefined, operation: () => Promise<T>): Promise<T> {
  const observers = features.filter(feature => feature.onTelemetry);
  if (!observers.length) return operation();
  const parent = scopes.getStore();
  const now = parent?.clock ?? clock ?? (() => performance.now());
  return scopes.run({ runId: parent?.runId ?? randomUUID(), scopeId: randomUUID(), role: parent ? 'phase' : 'lead',
    parentSpanId: parent?.parentSpanId ?? null, started: parent?.started ?? now(), clock: now, features: observers },
  () => traceSpan('turn', {}, operation));
}

export function asSummary<T>(operation: () => Promise<T>): Promise<T> {
  const scope = scopes.getStore();
  return scope ? scopes.run({ ...scope, requestKind: 'summary' }, operation) : operation();
}
export function requestKind(final: boolean): 'ordinary' | 'summary' | 'final' {
  return scopes.getStore()?.requestKind ?? (final ? 'final' : 'ordinary');
}

export interface TraceSpanControl { set(data: TelemetryData): void; elapsed(): number; emit(type: TelemetryEvent['type'], data: TelemetryData): void }

export async function traceSpan<T>(name: NonNullable<TelemetryEvent['name']>, initial: TelemetryData | (() => TelemetryData),
  operation: (span: TraceSpanControl) => Promise<T>): Promise<T> {
  const scope = scopes.getStore();
  if (!scope) return operation({ set() {}, elapsed: () => 0, emit() {} });
  let data: TelemetryData = {};
  try { data = { ...(typeof initial === 'function' ? initial() : initial) }; } catch { /* Metadata is optional. */ }
  const id = randomUUID(), started = scope.clock();
  let outcome: TelemetryEvent['outcome'] = 'succeeded';
  telemetry('span.start', data, { name, spanId: id });
  try {
    return await scopes.run({ ...scope, parentSpanId: id }, () => operation({
      set(value) { data = { ...data, ...value }; }, elapsed: () => Math.max(0, scope.clock() - started),
      emit(type, value) { scopes.run({ ...scope, parentSpanId: id }, () => telemetry(type, value, { spanId: id })); },
    }));
  } catch (error) {
    const kind = error instanceof Error ? error.name : '';
    const deadline = error instanceof Error && /^Agent paused: task deadline reached/.test(error.message);
    const cancelled = cancellationSignal()?.aborted;
    outcome = cancelled ? 'cancelled' : kind === 'BudgetPausedError' || kind === 'ContextPausedError' ? 'paused' : 'failed';
    data.reason = deadline ? 'deadline' : cancelled ? 'cancelled' : kind === 'BudgetPausedError' ? 'budget' : kind === 'ContextPausedError' ? 'context' : kind === 'WorkflowCompletionError' ? 'workflow' : 'error';
    throw error;
  } finally {
    if (outcome === 'succeeded' && (data.result === 'failed' || data.result === 'unknown')) outcome = 'failed';
    telemetry('span.end', data, { name, spanId: id, durationMs: Math.max(0, scope.clock() - started), outcome });
  }
}

export function telemetryUsage(usage: Anthropic.Usage | undefined): TelemetryData['usage'] {
  const parsed = usageSchema.safeParse(usage ? { input: usage.input_tokens, output: usage.output_tokens,
    cacheRead: usage.cache_read_input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0 } : null);
  return parsed.success ? parsed.data : null;
}
export function telemetryStop(reason: unknown): NonNullable<TelemetryData['stopReason']> {
  return ['end_turn', 'tool_use', 'max_tokens', 'stop_sequence', 'pause_turn', 'refusal', 'model_context_window_exceeded'].includes(String(reason))
    ? reason as NonNullable<TelemetryData['stopReason']> : 'unknown';
}
