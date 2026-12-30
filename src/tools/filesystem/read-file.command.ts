import { openSafeFile } from '../../features/file-access/index.ts';
import { z } from 'zod';
import { defineTool } from '../command.ts';

export default defineTool({
  name: 'read_file',
  description: 'Read a UTF-8 text file. Relative paths resolve from the agent working directory. Maximum default size: 1 MiB. Use byte offset and length to retrieve smaller ranges from larger files.',
  schema: z.object({
    path: z.string().min(1).describe('File path, for example src/index.ts; relative to the project working directory or absolute'),
    offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional().describe('Starting byte offset, defaults to zero'),
    length: z.number().int().min(1).max(1024 * 1024).optional().describe('Maximum bytes to read; use a small range for clipped results'),
  }).strict(),
  run: async ({ path, offset, length: requestedLength }) => {
    const { path: absolutePath, file, stat } = await openSafeFile(path);
    try {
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
