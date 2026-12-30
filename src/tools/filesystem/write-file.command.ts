import { mkdir, open } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { safePath, openSafeFile, replaceFileContents } from '../../features/file-access/index.ts';
import { defineTool } from '../command.ts';

export default defineTool({
  name: 'write_file',
  description: 'Write UTF-8 text to a file, replacing existing content. Creates missing parent directories. Relative paths resolve from the agent working directory.',
  schema: z.object({ path: z.string().min(1), content: z.string() }).strict(),
  run: async ({ path, content }) => {
    const absolutePath = await safePath(path, true);
    await mkdir(dirname(absolutePath), { recursive: true });
    await safePath(dirname(absolutePath));
    let file;
    try { file = await open(absolutePath, 'wx', 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      file = (await openSafeFile(absolutePath, true)).file;
    }
    try { await replaceFileContents(file, content); }
    finally { await file.close(); }
    return { path: absolutePath, bytesWritten: Buffer.byteLength(content, 'utf8') };
  },
  permission: 'write',
});
