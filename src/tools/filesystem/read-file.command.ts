import { openSafeFile } from '../../features/file-access/index.ts';
import { z } from 'zod';
import { defineTool } from '../command.ts';
import { readLineRange, DEFAULT_LINE_COUNT, MAX_LINE_COUNT } from './read-lines.ts';
import { cancellationSignal } from '../../features/cancellation/index.ts';

export default defineTool({
  name: 'read_file',
  description: 'Read a UTF-8 file. Complete successful results are displayed to the model as literal source blocks with path/paging metadata; backslashes in source are shown exactly as stored, not JSON-escaped. Numbered pages display number|text: omit that prefix and code fences when copying source into edit_file. Reuse contents and numbered lines already returned; request only missing or clipped ranges unless checking for changes. Prefer inclusive 1-based startLine/endLine for code inspection: returns lines [{line,text}], actual endLine and nextLine for paging, with exact indentation and no line endings/BOM in text. Default line page: 200, maximum 1000 lines and 1 MiB text; scan capped at 64 MiB. Do not combine line ranges with byte offset/length. Without a range, returns content up to 1 MiB. Legacy byte ranges return content, offset and nextOffset. Paths resolve from the working directory. Reuses protected-file approval and descriptor checks.',
  schema: z.object({
    path: z.string().min(1).describe('File path, for example src/index.ts; relative to the project working directory or absolute'),
    offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional().describe('Starting byte offset, defaults to zero'),
    length: z.number().int().min(1).max(1024 * 1024).optional().describe('Maximum bytes to read; use a small range for clipped results'),
    startLine: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional().describe('First 1-based line, inclusive; defaults to 1 when endLine is provided'),
    endLine: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional().describe('Last line, inclusive; defaults to at most 200 lines from startLine. Maximum range: 1000 lines'),
  }).strict().superRefine((input, context) => {
    if (input.startLine === undefined && input.endLine === undefined) return;
    if (input.offset !== undefined || input.length !== undefined) context.addIssue({ code: 'custom', message: 'Do not combine line ranges with byte offset/length' });
    const first = input.startLine ?? 1;
    const last = input.endLine ?? Math.min(Number.MAX_SAFE_INTEGER, first + DEFAULT_LINE_COUNT - 1);
    if (last < first) context.addIssue({ code: 'custom', path: ['endLine'], message: 'endLine must be at least startLine' });
    if (last - first >= MAX_LINE_COUNT) context.addIssue({ code: 'custom', path: ['endLine'], message: 'Line ranges may contain at most 1000 lines' });
  }),
  run: async ({ path, offset, length: requestedLength, startLine, endLine }) => {
    const { path: absolutePath, file, stat } = await openSafeFile(path);
    try {
      if (startLine !== undefined || endLine !== undefined) {
        const first = startLine ?? 1;
        const last = endLine ?? Math.min(Number.MAX_SAFE_INTEGER, first + DEFAULT_LINE_COUNT - 1);
        return { path: absolutePath, ...await readLineRange(async buffer => (await file.read(buffer, 0, buffer.length, null)).bytesRead,
          first, last, { signal: cancellationSignal() }) };
      }
      const paged = offset !== undefined || requestedLength !== undefined;
      const buffer = Buffer.alloc(paged ? requestedLength ?? 12000 : 1024 * 1024 + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, paged ? (offset ?? 0) + length : null);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      if (length > 1024 * 1024) throw new Error('File exceeds 1 MiB read limit');
      const result = { path: absolutePath, content: buffer.subarray(0, length).toString('utf8') };
      if (!paged) return result;
      const end = (offset ?? 0) + length;
      return { ...result, offset: offset ?? 0, nextOffset: end < stat.size ? end : null };
    } finally {
      await file.close();
    }
  },
  permission: 'read',
});
