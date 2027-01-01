import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { ToolCall } from '../feature.ts';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}

/** Display metadata does not make a failed operation a different operation. */
export function operationFingerprint(call: ToolCall): string {
  let input = call.input;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const { task_description: _description, ...operation } = input as Record<string, unknown>;
    input = operation;
    if (call.name === 'bash') {
      const { timeoutMs: _timeout, ...arguments_ } = operation;
      const command = typeof arguments_.command === 'string' && /^[\t ]*npm[\t ]+(?:test|run(?:-script)?[\t ]+test)[\t ]*$/.test(arguments_.command) ? 'npm test' : arguments_.command;
      input = { ...arguments_, command, cwd: typeof arguments_.cwd === 'string' || arguments_.cwd === undefined ? resolve(arguments_.cwd ?? '.') : arguments_.cwd };
    }
  }
  return createHash('sha256').update(JSON.stringify([call.name, canonical(input)])).digest('hex');
}
