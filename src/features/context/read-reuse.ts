import type Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { toolOutcome } from '../progress/evidence.ts';

interface Observation {
  digest: string;
  results: { message: number; block: number; id: string; length: number }[];
}

/** Collapse identical observations, keeping the latest full result in the request.
 * No filesystem cache: tools still run through authorization and read fresh data.
 * Saved history is untouched; every projected result keeps its tool_use_id.
 */
export function deduplicateFileReads(messages: Anthropic.MessageParam[], isReadOnly: (name: string) => boolean = name => name === 'read_file'): Anthropic.MessageParam[] {
  const calls = new Map<string, { name: string; key?: string }>();
  const observations = new Map<string, Observation>();
  const replacements = new Map<number, Map<number, string>>();
  const flush = (path: string) => {
    const observation = observations.get(path);
    if (!observation) return;
    const latest = observation.results.at(-1)!;
    const note = `Identical file read omitted; use the returned content in later read_file result ${JSON.stringify(latest.id)}. Only identical returned text is collapsed; clipped text remains clipped.`;
    for (const result of observation.results.slice(0, -1)) {
      if (note.length >= result.length) continue;
      const blocks = replacements.get(result.message) ?? new Map<number, string>();
      blocks.set(result.block, note);
      replacements.set(result.message, blocks);
    }
    observations.delete(path);
  };
  const flushAll = () => { for (const path of observations.keys()) flush(path); };

  for (const [messageIndex, message] of messages.entries()) {
    if (!Array.isArray(message.content)) continue;
    for (const [blockIndex, block] of message.content.entries()) {
      if (block.type === 'tool_use') {
        const input = block.input as Record<string, unknown> | null;
        const key = block.name === 'read_file' && input && typeof input.path === 'string' && isReadOnly(block.name)
          ? JSON.stringify([resolve(input.path), input.offset ?? null, input.length ?? null, input.startLine ?? null, input.endLine ?? null]) : undefined;
        calls.set(block.id, { name: block.name, key });
        // Use the registered permission, not a name allowlist. Unknown commands
        // and commands that could write files (even if they fail) form a barrier.
        if (!isReadOnly(block.name)) flushAll();
      }
      if (block.type !== 'tool_result') continue;
      const call = calls.get(block.tool_use_id);
      if (block.is_error) {
        if (!['not-executed', 'denied'].includes(toolOutcome(block))) flushAll();
        continue;
      }
      if (call?.name !== 'read_file' || !call.key || typeof block.content !== 'string') {
        if (!call || !isReadOnly(call.name)) flushAll();
        continue;
      }
      const digest = createHash('sha256').update(block.content).digest('hex');
      const previous = observations.get(call.key);
      if (previous && previous.digest !== digest) flush(call.key);
      const observation = observations.get(call.key) ?? { digest, results: [] };
      observation.results.push({ message: messageIndex, block: blockIndex, id: block.tool_use_id, length: block.content.length });
      observations.set(call.key, observation);
    }
  }
  flushAll();
  if (!replacements.size) return messages;
  return messages.map((message, index) => {
    const blocks = replacements.get(index);
    if (!blocks || message.role === 'system' || !Array.isArray(message.content)) return message;
    return { ...message, content: message.content.map((block, blockIndex) => {
      const content = blocks.get(blockIndex);
      return content !== undefined && block.type === 'tool_result' ? { ...block, content } : block;
    }) };
  });
}
