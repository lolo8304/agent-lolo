import type { HarnessFeature } from '../feature.ts';
import { operationFingerprint } from './operation.ts';
import { toolOutcome } from './evidence.ts';
import type Anthropic from '@anthropic-ai/sdk';

/** Counts observed failures; never retries a tool, changes consent or stores payloads. */
export function createLoopFeature(maxRepeatedFailures: number): HarnessFeature {
  if (!Number.isSafeInteger(maxRepeatedFailures) || maxRepeatedFailures < 1) throw new Error('maxRepeatedFailures must be a positive safe integer');
  const failures = new Map<string, number>();
  let reason: string | undefined;
  let failedChecks = 0;
  let retained: readonly Anthropic.MessageParam[] = [];
  return {
    name: 'progress:loops',
    fork: () => createLoopFeature(maxRepeatedFailures),
    onTurnStart(_prompt, history) { failures.clear(); failedChecks = 0; reason = undefined; retained = history; },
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
      const key = operationFingerprint(call);
      if (!result.is_error) { failures.delete(key); return; }
      const outcome = toolOutcome(result);
      if (outcome === 'denied' || outcome === 'not-executed') return;
      if (outcome === 'unknown') {
        reason = 'tool outcome is unknown; inspect the retained results before continuing';
        return;
      }
      const input = call.input as Record<string, unknown> | null;
      const legacyCheck = call.name === 'bash' && typeof input?.command === 'string'
        && /\b(?:npm|pnpm|yarn|bun)\s+(?:(?:run|run-script)\s+)?(?:test|check|typecheck|build)\b|\b(?:jest|tsc)\b|\bnode\s+--test\b/.test(input.command);
      if (['run_check', 'run_python', 'run_javascript'].includes(call.name) || legacyCheck) {
        failedChecks++;
        if (failedChecks >= maxRepeatedFailures) reason = `repair attempt limit reached (${maxRepeatedFailures} failed checks); latest verification still failed. Inspect retained diagnostics and change the approach before continuing`;
      }
      const count = (failures.get(key) ?? 0) + 1;
      failures.set(key, count);
      if (count >= maxRepeatedFailures) reason = `repeated tool failure limit reached (${maxRepeatedFailures}); inspect the retained results and change the approach before continuing`;
      if (failures.size > 64) failures.delete(failures.keys().next().value!);
    },
  };
}
