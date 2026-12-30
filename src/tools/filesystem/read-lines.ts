export interface NumberedLine { line: number; text: string }
export const DEFAULT_LINE_COUNT = 200;
export const MAX_LINE_COUNT = 1000;

/** Scan one already-approved descriptor through an injected chunk reader, without reopening paths. */
export async function readLineRange(
  read: (buffer: Buffer) => Promise<number>,
  startLine: number,
  endLine: number,
  options: { maxScanBytes?: number; maxOutputBytes?: number; signal?: AbortSignal } = {},
) {
  const maxScan = options.maxScanBytes ?? 64 * 1024 * 1024;
  const maxOutput = options.maxOutputBytes ?? 1024 * 1024;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const lines: NumberedLine[] = [];
  let scanned = 0;
  let outputBytes = 0;
  let current = 1;
  let text = '';
  let hasContent = false;
  let skipLF = false;
  let done = false;
  let nextLine: number | null = null;

  const append = (part: string) => {
    if (!part) return;
    if (current > endLine) { nextLine = current; done = true; return; }
    hasContent = true;
    if (current < startLine) return;
    outputBytes += Buffer.byteLength(part, 'utf8');
    if (outputBytes > maxOutput) throw new Error('Line range exceeds 1 MiB text output limit; request fewer lines or use byte offset/length for an oversized line');
    text += part;
  };
  const finish = () => {
    if (current > endLine) { nextLine = current; done = true; return; }
    if (current >= startLine) lines.push({ line: current, text });
    current++;
    text = '';
    hasContent = false;
  };
  const consume = (chunk: string) => {
    if (!chunk || done) return;
    let cursor = 0;
    if (skipLF) { if (chunk.startsWith('\n')) cursor = 1; skipLF = false; }
    const endings = /\r\n|[\r\n]/g;
    endings.lastIndex = cursor;
    for (let match = endings.exec(chunk); match; match = endings.exec(chunk)) {
      append(chunk.slice(cursor, match.index));
      if (done) return;
      finish();
      if (done) return;
      cursor = match.index + match[0].length;
      if (match[0] === '\r' && cursor === chunk.length) skipLF = true;
    }
    append(chunk.slice(cursor));
  };

  while (!done) {
    options.signal?.throwIfAborted();
    const buffer = Buffer.alloc(Math.min(64 * 1024, maxScan - scanned + 1));
    const length = await read(buffer);
    if (!length) {
      consume(decoder.decode());
      if (!done && hasContent) finish();
      break;
    }
    scanned += length;
    if (scanned > maxScan) throw new Error('Line scan exceeds 64 MiB limit; use byte offset/length for this file');
    consume(decoder.decode(buffer.subarray(0, length), { stream: true }));
  }
  return { startLine, endLine: lines.at(-1)?.line ?? null, nextLine, lines };
}
