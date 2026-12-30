import { lstat, rm, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { defineTool } from '../command.ts';
import { assertDeletionApproved } from '../../features/guard-rails/deletion.ts';
import { safePath } from '../../features/file-access/index.ts';

export default defineTool({
  name: 'delete_file',
  description: 'Delete one explicitly named local file or symbolic link. Directory deletion requires recursive=true. Always requires a fresh one-time confirmation, including when GUARD_RAILS=off; session allow lists do not bypass it. A symlink is removed without deleting its target.',
  schema: z.object({ path: z.string().min(1), recursive: z.boolean().default(false) }).strict(),
  permission: 'delete',
  async run({ path, recursive }) {
    assertDeletionApproved();
    await safePath(path, true);
    const absolute = resolve(path);
    const stat = await lstat(absolute);
    if (stat.isDirectory()) {
      if (!recursive) throw new Error('Deleting a directory requires recursive=true');
      await rm(absolute, { recursive: true, force: false });
    } else {
      await unlink(absolute);
    }
    return { path: absolute, deleted: true };
  },
});
