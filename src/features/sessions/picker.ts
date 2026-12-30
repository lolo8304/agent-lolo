import { promptKeyboard, inputAction } from '../terminal-input/index.ts';
import stringWidth from 'string-width';
import { formatSession } from './presentation.ts';
import ansiEscapes from 'ansi-escapes';
import { Chalk } from 'chalk';
import type { Key } from 'node:readline';
import type { Interface } from 'node:readline/promises';
import type { ReadStream, WriteStream } from 'node:tty';
import { sanitizeTerminalText } from '../console/sanitize.ts';
import type { SessionRecord } from './index.ts';

type Metadata = Omit<SessionRecord, 'messages'>;

/** Count display cells while preserving Unicode titles and rejecting terminal controls. */
function cells(value: string, width: number): string {
  const text = sanitizeTerminalText(value).replace(/\s+/gu, ' ');
  let result = '';
  let used = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
    const size = stringWidth(segment);
    if (used + size > width) break;
    result += segment;
    used += size;
  }
  return result + ' '.repeat(width - used);
}

export function pickerFrame(sessions: readonly Metadata[], selected: number, columns: number, rows: number, color = false): string {
  const width = Math.max(8, Math.min(160, columns - 2));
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
    const line = `│${cells(`${active ? '> ' : '  '}${formatSession(session)}`, width - 2)}│`;
    lines.push(active ? style.inverse(line) : line);
  }
  if (!displayed.length) lines.push(`│${cells(' No saved sessions', width - 2)}│`);
  lines.push(`├${'─'.repeat(width - 2)}┤`, `│${cells(` ${sessions.length ? selected + 1 : 0}/${sessions.length} sessions`, width - 2)}│`, `└${'─'.repeat(width - 2)}┘`);
  const x = Math.max(0, Math.floor((columns - width) / 2));
  const y = Math.max(0, Math.floor((rows - lines.length) / 2));
  // Only library-generated cursor controls bypass the untrusted-output sanitizer.
  return ansiEscapes.eraseScreen + lines.map((line, index) => ansiEscapes.cursorTo(x, y + index) + line).join('');
}

export async function pickSession(sessions: readonly Metadata[], input: ReadStream, output: WriteStream, options: { signal?: AbortSignal; onInterrupt?: () => void } = {}): Promise<string | undefined> {
  if (!input.isTTY || !output.isTTY || options.signal?.aborted) return undefined;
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
        options.signal?.removeEventListener('abort', cancel);
        resolve(id);
      };
      const cancel = () => finish();
      const keypress = (_text: string, key: Key) => {
        if ((key?.ctrl && key.name === 'c') || inputAction(key?.sequence ?? _text) === 'interrupt') { options.onInterrupt?.(); finish(); }
        else if (key?.name === 'escape') finish();
        else if (key?.name === 'return') finish(sessions[selected]?.id);
        else if (key?.name === 'up' || key?.name === 'down') {
          selected = Math.max(0, Math.min(sessions.length - 1, selected + (key.name === 'up' ? -1 : 1)));
          draw();
        }
      };
      options.signal?.addEventListener('abort', cancel, { once: true });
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

/** Prompt-only bindings never intercept tool approvals or an executing turn. */
export async function sessionPrompt(terminal: Interface, input: ReadStream, choose: () => Promise<string | undefined>, signal?: AbortSignal): Promise<{ line?: string; session?: string; exit?: boolean; interrupted?: boolean }> {
  if (!input.isTTY) return { line: await terminal.question('\nyou> ') };
  const lines: string[] = [];
  while (true) {
    const controller = new AbortController();
    let action: 'picker' | 'newline' | 'exit' | 'interrupt' | undefined;
    let pending = '';
    const cleanup = await promptKeyboard(input, (_data, keyAction) => {
      if (keyAction === 'exit' || keyAction === 'interrupt') {
        action = keyAction;
        controller.abort();
        return true;
      }
      if (keyAction === 'newline') {
        action = 'newline';
        pending = terminal.line;
        controller.abort();
        return true;
      }
      if (keyAction === 'picker') {
        action = 'picker';
        controller.abort();
        return true;
      }
      return false;
    });
    try {
      const line = await terminal.question(lines.length ? '' : '\nyou> ', { signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal });
      return { line: [...lines, line].join('\n') };
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      await cleanup();
    }
    if (action === 'exit' || action === 'interrupt') return { exit: true, interrupted: action === 'interrupt' };
    const previousPrompt = terminal.getPrompt();
    terminal.setPrompt('');
    terminal.write(null, { ctrl: true, name: 'u' });
    terminal.setPrompt(previousPrompt);
    if (action === 'newline') { lines.push(pending); continue; }
    return { session: await choose() };
  }
}
