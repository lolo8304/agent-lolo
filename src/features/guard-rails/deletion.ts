import { AsyncLocalStorage } from 'node:async_hooks';
import type { ToolCall } from '../feature.ts';
import type { ToolCommand } from '../../tools/command.ts';

/** Explicit delete operations always ask; common shell deletion forms are conservative matches. */
export function requiresDeleteConfirmation(call: ToolCall, command?: ToolCommand): boolean {
  if (call.name === 'delete_file' || command?.permission === 'delete') return true;
  if (!['bash', 'run_check', 'run_python', 'run_javascript'].includes(call.name) || !call.input || typeof call.input !== 'object') return false;
  const input = call.input as { command?: unknown; executable?: unknown; args?: unknown; code?: unknown };
  const text = call.name === 'bash' ? input.command : [input.code, input.executable, ...(Array.isArray(input.args) ? input.args : [])].join(' ');
  return typeof text === 'string' && (
    /\b(?:rm|rmdir|unlink|shred|remove-item|erase|del)\b/i.test(text)
    || /\bfind\b[\s\S]*-delete\b/i.test(text)
    || /\bgit\s+(?:clean|rm)\b/i.test(text)
    || /\b(?:os\.(?:remove|unlink)|shutil\.rmtree|fs\.(?:rm|unlink|rmdir)(?:Sync)?)\s*\(/i.test(text)
  );
}


const deletionScope = new AsyncLocalStorage<boolean>();
export function withDeletionApproval<T>(approved: boolean, action: () => Promise<T>): Promise<T> {
  return deletionScope.run(approved, action);
}
export function assertDeletionApproved(): void {
  if (deletionScope.getStore() !== true) throw new Error('File deletion requires explicit one-time confirmation through the harness');
}
