import ansiEscapes from 'ansi-escapes';
import { Chalk } from 'chalk';
import type { Key } from 'node:readline';
import type { Interface } from 'node:readline/promises';
import type { ReadStream, WriteStream } from 'node:tty';
import { sanitizeTerminalText } from '../console/sanitize.ts';
import type { SessionRecord } from './index.ts';

type Metadata = Omit<SessionRecord, 'messages'>;

/** User text is plain ASCII in this fixed-cell layout, never terminal instructions. */
function cells(value: string, width: number): string {
  return sanitizeTerminalText(value).replace(/[^\x20-\x7e]/g, '?').slice(0, width).padEnd(width);
}

export function pickerFrame(sessions: readonly Metadata[], selected: number, columns: number, rows: number, color = false): string {
  const width = Math.max(8, Math.min(106, columns - 2));
  const visible = Math.max(1, Math.min(12, rows - 7));
  const start = Math.max(0, Math.min(selected - Math.floor(visible / 2), sessions.length - visible));
  const style = new Chalk({ level: color ? 1 : 0 });
  const lines = [
    `┌${'─'.repeat(width - 2)}┐`,
    `│${cells(' Sessions - Up/Down select, Enter resume, Esc cancel', width - 2)}│`,
    `├${'─'.repeat(width - 2)}┤`,
  ];
  const displayed = sessions.slice(start, start + visible);
  for (const [offset, session] of displayed.entries()) {
    const active = start + offset === selected;
    const line = `│${cells(`${active ? '> ' : '  '}${session.id}  ${session.updatedAt.slice(0, 16)}  ${session.cwd}`, width - 2)}│`;
    lines.push(active ? style.inverse(line) : line);
  }
  if (!displayed.length) lines.push(`│${cells(' No saved sessions', width - 2)}│`);
  lines.push(`├${'─'.repeat(width - 2)}┤`, `│${cells(` ${sessions.length ? selected + 1 : 0}/${sessions.length} sessions`, width - 2)}│`, `└${'─'.repeat(width - 2)}┘`);
  const x = Math.max(0, Math.floor((columns - width) / 2));
  const y = Math.max(0, Math.floor((rows - lines.length) / 2));
  // Only library-generated cursor controls bypass the untrusted-output sanitizer.
  return ansiEscapes.eraseScreen + lines.map((line, index) => ansiEscapes.cursorTo(x, y + index) + line).join('');
}

export async function pickSession(sessions: readonly Metadata[], input: ReadStream, output: WriteStream): Promise<string | undefined> {
  if (!input.isTTY || !output.isTTY) return undefined;
  const listeners = input.rawListeners('keypress');
  for (const listener of listeners) input.removeListener('keypress', listener as (...args: unknown[]) => void);
  const wasRaw = input.isRaw;
  input.setRawMode(true);
  let selected = 0;
  try {
    output.write(ansiEscapes.enterAlternativeScreen + ansiEscapes.cursorHide);
    return await new Promise<string | undefined>(resolve => {
      const draw = () => output.write(pickerFrame(sessions, selected, output.columns ?? 80, output.rows ?? 24, !('NO_COLOR' in process.env)));
      const finish = (id?: string) => {
        input.removeListener('keypress', keypress);
        input.removeListener('end', cancel);
        output.removeListener('resize', draw);
        resolve(id);
      };
      const cancel = () => finish();
      const keypress = (_text: string, key: Key) => {
        if (key?.name === 'escape' || (key?.ctrl && key.name === 'c')) finish();
        else if (key?.name === 'return') finish(sessions[selected]?.id);
        else if (key?.name === 'up' || key?.name === 'down') {
          selected = Math.max(0, Math.min(sessions.length - 1, selected + (key.name === 'up' ? -1 : 1)));
          draw();
        }
      };
      input.on('keypress', keypress);
      input.once('end', cancel);
      output.on('resize', draw);
      draw();
    });
  } finally {
    output.write(ansiEscapes.cursorShow + ansiEscapes.exitAlternativeScreen);
    input.setRawMode(Boolean(wasRaw));
    for (const listener of listeners) input.on('keypress', listener as (...args: unknown[]) => void);
  }
}

/** The hotkey is active only at the idle user prompt, never during approvals. */
export async function sessionPrompt(terminal: Interface, input: ReadStream, choose: () => Promise<string | undefined>): Promise<{ line?: string; session?: string }> {
  if (!input.isTTY) return { line: await terminal.question('\nyou> ') };
  const controller = new AbortController();
  const hotkey = (text: string, key: Key) => {
    // macOS may send Option+L as the composed character ¬, or as Meta+L.
    if ((key?.meta && key.name === 'l') || text === '¬') controller.abort();
  };
  input.prependListener('keypress', hotkey);
  try { return { line: await terminal.question('\nyou> ', { signal: controller.signal }) }; }
  catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally { input.removeListener('keypress', hotkey); }
  terminal.write(null, { ctrl: true, name: 'u' });
  return { session: await choose() };
}
