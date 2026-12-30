import type { Readable } from 'node:stream';

type DebuggerInput = Readable & { isTTY?: boolean; isRaw?: boolean; setRawMode?: (raw: boolean) => unknown };

/** Installed only after the picker closes; the returned cleanup owns terminal restoration. */
export function startDebuggerInput(input: DebuggerInput, cycle: () => void, cancel: () => void): () => void {
  const paused = input.readableFlowing !== true;
  const raw = input.isRaw ?? false;
  const onData = (chunk: Buffer | string) => {
    const text = chunk.toString();
    // Ignore escape packets/pastes rather than interpreting their embedded letters as keys.
    if (!/^[v\x03]+$/.test(text)) return;
    for (const key of text) {
      if (key === '\x03') { cancel(); break; }
      cycle();
    }
  };
  if (input.isTTY) input.setRawMode?.(true);
  input.on('data', onData);
  input.resume();
  return () => {
    input.off('data', onData);
    if (input.isTTY) input.setRawMode?.(raw);
    if (paused) input.pause();
  };
}
