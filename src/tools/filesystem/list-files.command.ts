import { readdir } from 'node:fs/promises';
import { safePath } from '../../features/file-access/index.ts';
import { z } from 'zod';
import { defineTool } from '../command.ts';

export default defineTool({
  name: 'list_files',
  description: 'List immediate directory entries, including hidden files, in sorted order. Does not recurse or follow symlinks. Defaults to the working directory.',
  schema: z.object({ path: z.string().min(1).optional().describe('Directory path; defaults to .') }).strict(),
  permission: 'read',
  async run({ path }) {
    const absolutePath = await safePath(path ?? '.');
    const entries = await readdir(absolutePath, { withFileTypes: true });
    return {
      path: absolutePath,
      entries: entries.sort((a, b) => a.name.localeCompare(b.name)).map(entry => ({
        name: entry.name,
        type: entry.isSymbolicLink() ? 'symlink' : entry.isDirectory() ? 'directory' : 'file',
      })),
    };
  },
});
