import { Chalk } from 'chalk';
import { sanitizeTerminalText, sanitizeTerminalOutput } from '../console/sanitize.ts';

export interface DebugSnapshot {
  id: string;
  title?: string;
  updatedAt: string;
  messages: { role: string; content: unknown }[];
}

export function parseDebugSnapshot(text: string, id: string): DebugSnapshot {
  const value = JSON.parse(text);
  if (value?.version !== 1 || value.id !== id || typeof value.updatedAt !== 'string' ||
      !Array.isArray(value.messages) || value.messages.some((m: unknown) =>
        !m || typeof m !== 'object' || !('role' in m) || !['user', 'assistant'].includes(String(m.role)) || !('content' in m))) {
    throw new Error('Invalid session snapshot');
  }
  return value;
}

/** Compare block positions, including replacements/rollbacks, rather than assuming append-only files. */
export function debugUpdate(current: DebugSnapshot, previous?: DebugSnapshot, options: { verbosity?: 0 | 1 | 2; color?: boolean } = {}): string {
  const verbosity = options.verbosity ?? 0;
  const chalk = new Chalk({ level: options.color ? 1 : 0 });
  const lines: string[] = [];
  if (previous && current.messages.length < previous.messages.length) lines.push('History shortened; current snapshot follows.');
  const old = previous && current.messages.length >= previous.messages.length ? previous : undefined;
  for (const [index, message] of current.messages.entries()) {
    const blocks = Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }];
    const before = old?.messages[index];
    const prior = before && before.role === message.role
      ? Array.isArray(before.content) ? before.content : [{ type: 'text', text: before.content }] : [];
    if (prior.length > blocks.length) lines.push(`Message ${index + 1}: blocks removed.`);
    for (const [offset, block] of blocks.entries()) {
      if (JSON.stringify(block) === JSON.stringify(prior[offset])) continue;
      const b: Record<string, unknown> = block && typeof block === 'object' ? block as Record<string, unknown> : { type: 'unknown', value: block };
      if (b.type !== 'text' && !(b.type === 'tool_use' && verbosity >= 1) && verbosity < 2) continue;
      let label: string;
      let body: unknown;
      switch (b.type) {
        case 'text': label = message.role === 'user' ? 'USER INPUT' : 'AGENT TEXT'; body = b.text; break;
        case 'thinking': label = 'AGENT HIDDEN (saved thinking)'; body = b.thinking; break;
        case 'redacted_thinking': label = 'AGENT HIDDEN'; body = '[redacted by provider]'; break;
        case 'tool_use': label = `TOOL CALL ${b.name} (${b.id})`; body = b.input; break;
        case 'tool_result': label = `TOOL RESULT (${b.tool_use_id})${b.is_error ? ' ERROR' : ''}`; body = b.content; break;
        default: label = `${message.role.toUpperCase()} ${b.type}`; body = b;
      }
      const text = sanitizeTerminalText(`[${index + 1}.${offset + 1}] ${label}\n${typeof body === 'string' ? body : JSON.stringify(body, null, 2)}`);
      const style = b.type === 'tool_use' ? chalk.yellow : b.type === 'tool_result' ? chalk.blue : chalk.white;
      lines.push(style(text));
    }
  }
  if (!lines.length) return '';
  if (verbosity > 0) lines.unshift(sanitizeTerminalText(`Update ${current.updatedAt}`));
  return sanitizeTerminalOutput(lines.join('\n\n') + '\n', options.color ?? false);
}
