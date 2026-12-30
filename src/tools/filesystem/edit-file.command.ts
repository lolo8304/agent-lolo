import { openSafeFile, replaceFileContents } from '../../features/file-access/index.ts';
import { z } from 'zod';
import { defineTool } from '../command.ts';

export default defineTool({
  name: 'edit_file',
  description: 'Replace exact text in an existing UTF-8 file. By default the old text must occur exactly once; replaceAll replaces every occurrence. Fails without writing if no match or ambiguous.',
  schema: z.object({
    path: z.string().min(1),
    oldText: z.string().min(1).describe('Exact existing text to replace'),
    newText: z.string().describe('Replacement text; may be empty to delete the matching text'),
    replaceAll: z.boolean().optional(),
  }).strict(),
  permission: 'write',
  async run({ path, oldText, newText, replaceAll }) {
    const { path: absolutePath, file } = await openSafeFile(path, true);
    try {
    const content = await file.readFile('utf8');
    const parts = content.split(oldText);
    const replacements = parts.length - 1;
    if (replacements === 0) throw new Error('No matching text found; file unchanged');
    if (!replaceAll && replacements > 1) throw new Error('Multiple matches; provide unique oldText or set replaceAll');
    await replaceFileContents(file, parts.join(newText));
    return { path: absolutePath, replacements };
    } finally { await file.close(); }
  },
});
