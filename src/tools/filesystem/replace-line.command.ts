import { z } from 'zod';
import { openSafeFile, replaceFileContents } from '../../features/file-access/index.ts';

import { defineTool } from '../command.ts';

const MAX_BYTES = 1024 * 1024;
const singleLine = z.string().refine(text => !/[\r\n]/.test(text), 'Text must contain a single line without CR or LF');

export default defineTool({
  name: 'replace_line',
  description: 'Replace one existing line in a UTF-8 file up to 1 MiB. Read first: provide its 1-based line number and exact expected text, excluding its ending. Fails without writing if the line is absent or differs. Replacement text is literal and cannot contain CR/LF; empty text clears the content without removing separators and can leave an empty file when clearing its only line. Preserves all other text, existing CR/LF separators and UTF-8 BOM. Returns path, line and changed; requires write approval. Expected text guards stale reads but does not lock against concurrent writers.',
  schema: z.object({
    path: z.string().min(1).describe('Existing file path, relative to the working directory or absolute'),
    line: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).describe('1-based existing line number; a final newline does not create an extra line'),
    expectedText: singleLine.describe('Exact current line content, excluding the line ending and any initial UTF-8 BOM'),
    newText: singleLine.describe('Literal replacement for this line; empty clears its content while retaining existing separators'),
  }).strict(),
  permission: 'write',
  async run({ path, line, expectedText, newText }) {
    const { path: absolutePath, file, stat } = await openSafeFile(path, true);
    try {
      if (stat.size > MAX_BYTES) throw new Error('File exceeds 1 MiB edit limit; file unchanged');
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > MAX_BYTES) throw new Error('File exceeds 1 MiB edit limit; file unchanged');
      const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, length));
      const endings = /[\r\n]/g;
      let start = content.startsWith('\uFEFF') ? 1 : 0;
      for (let current = 1; start < content.length; current++) {
        endings.lastIndex = start;
        const end = endings.exec(content)?.index ?? content.length;
        if (current === line) {
          if (content.slice(start, end) !== expectedText) throw new Error('Expected text does not match the current line; read the file again. File unchanged');
          const changed = expectedText !== newText;
          if (changed) {
            const updated = content.slice(0, start) + newText + content.slice(end);
            if (Buffer.byteLength(updated, 'utf8') > MAX_BYTES) throw new Error('Replacement exceeds 1 MiB edit limit; file unchanged');
            await replaceFileContents(file, updated);
          }
          return { path: absolutePath, line, changed };
        }
        start = end + (content.startsWith('\r\n', end) ? 2 : 1);
      }
      throw new Error('Line number is outside the existing file; file unchanged');
    } finally { await file.close(); }
  },
});
