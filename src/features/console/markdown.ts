import { Marked } from 'marked';
import { markedTerminal } from 'marked-terminal';
import { sanitizeTerminalText, sanitizeTerminalOutput } from './sanitize.ts';

const parser = new Marked(markedTerminal({
  images: false,
  hyperlinks: false,
  reflowText: false,
  showSectionPrefix: false,
}));

/** Convert Markdown using terminal-library styles, without loading images or URLs. */
export function markdownToConsole(markdown: string, color = true): string {
  // Remove model-supplied terminal controls before the renderer creates its own.
  const rendered = parser.parse(sanitizeTerminalText(markdown), { async: false });
  return sanitizeTerminalOutput(rendered, color).trimEnd();
}
