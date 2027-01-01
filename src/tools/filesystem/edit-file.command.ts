import { openSafeFile, replaceFileContents } from '../../features/file-access/index.ts';
import { z } from 'zod';
import { defineTool } from '../command.ts';

export default defineTool({
  name: 'edit_file',
  description: 'Replace exact text in an existing UTF-8 file. Read first and copy a small unique block from the literal read_file source block. Preserve every source backslash exactly; omit code fences and any number| line prefixes. Do not pre-escape the source; escape only once when encoding tool-call JSON. By default the old text must occur exactly once; replaceAll replaces every occurrence. Fails without writing if no match or ambiguous.',
  schema: z.object({
    path: z.string().min(1),
    oldText: z.string().min(1).describe('Exact existing source text, preserving whitespace and literal backslashes. Use the decoded read_file content/text value, not its JSON representation. Do not pre-escape or JSON.stringify this value; tool-call JSON encoding supplies the one required escaping layer.'),
    newText: z.string().describe('Literal replacement source text; may be empty to delete the matching text. Do not pre-escape or JSON.stringify this value; escape only once when encoding the tool-call JSON.'),
    replaceAll: z.boolean().optional(),
  }).strict(),
  permission: 'write',
  async run({ path, oldText, newText, replaceAll }) {
    const { path: absolutePath, file } = await openSafeFile(path, true);
    try {
    const content = await file.readFile('utf8');
    const parts = content.split(oldText);
    const replacements = parts.length - 1;
    if (replacements === 0) throw new Error('No matching text found; file unchanged. Use exact decoded read_file content or line text for oldText, not its JSON-escaped representation. Do not double escape backslashes. Compare with the existing read result, or read the current affected lines if needed, then retry with a small unique block.');
    if (!replaceAll && replacements > 1) throw new Error('Multiple matches; provide unique oldText or set replaceAll');
    await replaceFileContents(file, parts.join(newText));
    return { path: absolutePath, replacements };
    } finally { await file.close(); }
  },
});
