import { createHash } from 'node:crypto';
import type { HarnessFeature, ToolCall } from '../feature.ts';
import { toolOutcome } from './evidence.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { resolve } from 'node:path';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}

function fingerprint(call: ToolCall): string {
  let input = call.input;
  if (call.name === 'bash' && input && typeof input === 'object') {
    const { timeoutMs: _timeout, ...operation } = input as Record<string, unknown>;
    const command = typeof operation.command === 'string' && /^[\t ]*npm[\t ]+(?:test|run(?:-script)?[\t ]+test)[\t ]*$/.test(operation.command) ? 'npm test' : operation.command;
    input = { ...operation, command, cwd: typeof operation.cwd === 'string' || operation.cwd === undefined ? resolve(operation.cwd ?? '.') : operation.cwd };
  }
  return createHash('sha256').update(JSON.stringify([call.name, canonical(input)])).digest('hex');
}

/** Counts observed failures; never retries a tool, changes consent or stores payloads. */
export function createLoopFeature(maxRepeatedFailures: number): HarnessFeature {
  if (!Number.isSafeInteger(maxRepeatedFailures) || maxRepeatedFailures < 1) throw new Error('maxRepeatedFailures must be a positive safe integer');
  const failures = new Map<string, number>();
  let reason: string | undefined;
  let retained: readonly Anthropic.MessageParam[] = [];
  return {
    name: 'progress:loops',
    fork: () => createLoopFeature(maxRepeatedFailures),
    onTurnStart(_prompt, history) { failures.clear(); reason = undefined; retained = history; },
    pauseReason() {
      // Completion hooks may fail after our observer. Consult the final checkpoint
      // before the next sequential tool or model request, without replaying it.
      const latest = retained.at(-1);
      if (latest?.role === 'user' && Array.isArray(latest.content)
        && latest.content.some(block => block.type === 'tool_result' && toolOutcome(block) === 'unknown')) {
        reason = 'tool outcome is unknown; inspect the retained results before continuing';
      }
      return reason;
    },
    onToolEnd(call, result) {
      const key = fingerprint(call);
      if (!result.is_error) { failures.delete(key); return; }
      if (toolOutcome(result) === 'unknown') {
        reason = 'tool outcome is unknown; inspect the retained results before continuing';
        return;
      }
      const count = (failures.get(key) ?? 0) + 1;
      failures.set(key, count);
      if (count >= maxRepeatedFailures) reason = `repeated tool failure limit reached (${maxRepeatedFailures}); inspect the retained results and change the approach before continuing`;
      if (failures.size > 64) failures.delete(failures.keys().next().value!);
    },
  };
}
