export const MAX_RESULT = 12_000;

/** Bound the whole result, including a visible recovery hint. */
export function fit(output: string, maxResult = MAX_RESULT): string {
  if (!Number.isSafeInteger(maxResult) || maxResult < 256) throw new Error('maxResult must be an integer of at least 256');
  if (output.length <= maxResult) return output;
  const note = `\n[cut: original result has ${output.length} characters. Read fewer lines with read_file startLine/endLine (or byte offset/length), or narrow the request.]`;
  let prefix = output.slice(0, maxResult - note.length);
  // Avoid cutting a UTF-16 surrogate pair in half.
  if (/[\uD800-\uDBFF]$/.test(prefix)) prefix = prefix.slice(0, -1);
  return prefix + note;
}
