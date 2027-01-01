import type Anthropic from '@anthropic-ai/sdk';

/** Present source literally to the model while retaining structured JSON in history.
 * Only complete successful read_file results are decoded; clipped/other results
 * keep their existing representation. This never changes tool-call arguments.
 */
export function literalFileReads(messages: Anthropic.MessageParam[], isReadOnly: (name: string) => boolean): Anthropic.MessageParam[] {
  const reads = new Set<string>();
  return messages.map(message => {
    if (message.role === 'system' || !Array.isArray(message.content)) return message;
    let changed = false;
    const content = message.content.map(block => {
      if (block.type === 'tool_use' && block.name === 'read_file' && isReadOnly(block.name)) reads.add(block.id);
      if (block.type !== 'tool_result' || block.is_error || !reads.has(block.tool_use_id) || typeof block.content !== 'string') return block;
      let value: Record<string, unknown>;
      try { value = JSON.parse(block.content); } catch { return block; }
      if (!value || typeof value.path !== 'string') return block;
      const { content: source, lines, ...metadata } = value;
      let text: string;
      let label: string;
      if (typeof source === 'string' && lines === undefined) {
        text = source;
        label = 'Literal file content (copy source exactly; backslashes are not JSON-escaped):';
      } else if (Array.isArray(lines) && source === undefined && lines.every(line =>
        line && Number.isSafeInteger(line.line) && line.line > 0 && typeof line.text === 'string')) {
        text = lines.map(line => `${line.line}|${line.text}`).join('\n');
        label = 'Literal source lines (number|text; omit the number and | when editing; backslashes are not JSON-escaped):';
      } else return block;
      // File text may contain Markdown fences itself. Use a longer delimiter.
      let longestFence = 2;
      for (const match of text.matchAll(/`+/g)) longestFence = Math.max(longestFence, match[0].length);
      const fence = '`'.repeat(longestFence + 1);
      changed = true;
      return { ...block, content: `File read metadata: ${JSON.stringify(metadata)}\n${label}\n${fence}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}` };
    });
    return changed ? { ...message, content } : message;
  });
}
