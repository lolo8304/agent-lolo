import { ProcessTerminal, matchesKey, isKeyRelease, decodePrintableKey, parseKey } from '@earendil-works/pi-tui';
import { PassThrough } from 'node:stream';
import { emitKeypressEvents, type Key } from 'node:readline';
import type { ReadStream } from 'node:tty';

/** Parse complete packets before Node's legacy decoder can split extended key codes. */
export function inputAction(data: string): 'ignore' | 'newline' | 'picker' | 'submit' | 'exit' | 'interrupt' | 'model' | 'verbosity' | 'edit' | 'paste' {
  if (data.startsWith('\u001b[200~') && data.endsWith('\u001b[201~')) return 'paste';
  if (isKeyRelease(data)) return 'ignore';
  if (matchesKey(data, 'ctrl+c') || matchesKey(data, 'super+c') || parseKey(data) === 'ctrl+c' || parseKey(data) === 'super+c') return 'interrupt';
  if (matchesKey(data, 'ctrl+d') || parseKey(data) === 'ctrl+d') return 'exit';
  if (data === '\n' || data === '\u001b\r' || matchesKey(data, 'shift+enter') || matchesKey(data, 'alt+enter') || data === '\u001b[13;2~') return 'newline';
  if (data === '√' || matchesKey(data, 'alt+v')) return 'verbosity';
  if (data === '¬' || matchesKey(data, 'alt+l')) return 'picker';
  if (matchesKey(data, 'enter') || parseKey(data) === 'enter') return 'submit';
  if (data === 'µ' || matchesKey(data, 'alt+m') || matchesKey(data, 'ctrl+m') || parseKey(data) === 'ctrl+m') return 'model';
  return 'edit';
}

/** Negotiate Kitty/modifyOtherKeys while idle, then restore terminal modes on every exit. */
export async function promptKeyboard(input: ReadStream, intercept: (data: string, action: ReturnType<typeof inputAction>) => boolean): Promise<() => Promise<void>> {
  const listeners = input.rawListeners('keypress');
  for (const listener of listeners) input.removeListener('keypress', listener as (...args: unknown[]) => void);
  const decoder = new PassThrough();
  emitKeypressEvents(decoder);
  const delegate = (text: string, key: Key) => {
    for (const listener of listeners) listener.call(input, text, key);
  };
  decoder.on('keypress', delegate);
  const device = new ProcessTerminal();
  const restore = () => device.restoreOnExit('', '');
  process.once('exit', restore);
  const cleanup = async () => {
    process.removeListener('exit', restore);
    try { await device.drainInput(500, 75); }
    finally { device.stop(); }
    decoder.destroy();
    for (const listener of listeners) input.on('keypress', listener as (...args: unknown[]) => void);
    input.resume();
  };
  try {
    device.start(data => {
      const action = inputAction(data);
      if (action === 'ignore' || intercept(data, action)) return;
      if (action === 'submit') { decoder.write('\r'); return; }
      const printable = decodePrintableKey(data);
      if (printable !== undefined) { decoder.write(printable); return; }
      const identifier = data.startsWith('\u001b[') ? parseKey(data) : undefined;
      if (identifier) {
        const parts = identifier.split('+');
        const name = parts.at(-1)!.toLowerCase();
        delegate('', { sequence: data, name: name === 'enter' ? 'return' : name, ctrl: parts.includes('ctrl'), meta: parts.includes('alt'), shift: parts.includes('shift') });
      } else decoder.write(data);
    }, () => {});
  } catch (error) { await cleanup(); throw error; }
  return cleanup;
}
