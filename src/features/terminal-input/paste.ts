import { sanitizeTerminalText } from '../console/sanitize.ts';

/** In-memory paste references belong to one prompt, never to a session or readline history. */
export class PasteStore {
  private readonly values = new Map<string, string>();
  private next = 1;

  insert(content: string): string {
    if (!/[\r\n]/.test(content)) return sanitizeTerminalText(content).replace(/[\r\n]/g, ' ');
    const reference = `{{insert-${this.next++}}}`;
    this.values.set(reference, content);
    return reference;
  }

  submit(line: string, onExpanded?: (line: string) => void): string {
    let replaced = false;
    // One pass preserves reference-like text inside pasted data literally.
    const expanded = line.replace(/\{\{insert-\d+\}\}/g, reference => {
      const content = this.values.get(reference);
      if (content === undefined) return reference;
      replaced = true;
      return content;
    });
    this.clear();
    if (replaced) onExpanded?.(expanded);
    return expanded;
  }

  clear(): void {
    this.values.clear();
    this.next = 1;
  }
}
