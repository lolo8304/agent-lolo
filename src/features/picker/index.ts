import ansiEscapes from 'ansi-escapes';
import { Chalk } from 'chalk';
import stringWidth from 'string-width';
import { emitKeypressEvents, type Key } from 'node:readline';
import type { ReadStream, WriteStream } from 'node:tty';
import { sanitizeTerminalText } from '../console/sanitize.ts';
import { inputAction } from '../terminal-input/index.ts';

export interface PickerItem { id: string; label: string; current?: boolean }
export interface PickerOptions {
  title: string;
  noun: string;
  verb?: string;
  currentId?: string;
  signal?: AbortSignal;
  onInterrupt?: () => void;
  onDelete?: (id: string) => Promise<boolean>;
}
interface FrameOptions extends Pick<PickerOptions, 'title' | 'noun' | 'verb'> {
  confirmDelete?: boolean;
  deleting?: boolean;
  error?: string;
  allowDelete?: boolean;
}

function cells(value: string, width: number, suffix = ''): string {
  const suffixWidth = stringWidth(suffix);
  let result = '';
  let used = 0;
  const text = sanitizeTerminalText(value).replace(/\s+/gu, ' ');
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
    const size = stringWidth(segment);
    if (used + size > width - suffixWidth) break;
    result += segment;
    used += size;
  }
  return result + suffix + ' '.repeat(width - used - suffixWidth);
}

export function pickerFrame(items: readonly PickerItem[], selected: number, columns: number, rows: number, color: boolean, options: FrameOptions): string {
  const width = Math.max(8, Math.min(160, columns - 2));
  const visible = Math.max(1, Math.min(12, rows - 7));
  const start = Math.max(0, Math.min(selected - Math.floor(visible / 2), items.length - visible));
  const style = new Chalk({ level: color ? 1 : 0 });
  const heading = options.confirmDelete
    ? `Delete selected ${options.noun}? Enter: delete, Esc: cancel`
    : `${options.title} - Up/Down select, Enter ${options.verb ?? 'select'}, Esc cancel${options.allowDelete ? ', Backspace/Delete remove' : ''}`;
  const lines = [`┌${'─'.repeat(width - 2)}┐`, `│${cells(` ${heading}`, width - 2)}│`, `├${'─'.repeat(width - 2)}┤`];
  for (const [offset, item] of items.slice(start, start + visible).entries()) {
    const active = start + offset === selected;
    const marker = item.current ? ' ●' : '';
    const line = `│${cells(`${active ? '> ' : '  '}${item.label}`, width - 2, marker)}│`;
    lines.push(active ? style.inverse(line) : line);
  }
  if (!items.length) lines.push(`│${cells(` No saved ${options.noun}s`, width - 2)}│`);
  const status = options.error ?? (options.deleting ? 'Deleting...' : options.confirmDelete ? 'Confirm deletion once; this cannot be undone.' : `${items.length ? selected + 1 : 0}/${items.length} ${options.noun}s`);
  lines.push(`├${'─'.repeat(width - 2)}┤`, `│${cells(` ${status}`, width - 2)}│`, `└${'─'.repeat(width - 2)}┘`);
  const x = Math.max(0, Math.floor((columns - width) / 2));
  const y = Math.max(0, Math.floor((rows - lines.length) / 2));
  return ansiEscapes.eraseScreen + lines.map((line, index) => ansiEscapes.cursorTo(x, y + index) + line).join('');
}

/** Shared modal: only fixed library controls/styles bypass terminal text filtering. */
export async function pickItem(initial: readonly PickerItem[], input: ReadStream, output: WriteStream, options: PickerOptions): Promise<string | undefined> {
  if (!input.isTTY || !output.isTTY || options.signal?.aborted) return undefined;
  emitKeypressEvents(input);
  const listeners = input.rawListeners('keypress');
  for (const listener of listeners) input.removeListener('keypress', listener as (...args: unknown[]) => void);
  const wasRaw = input.isRaw;
  let items = [...initial];
  let selected = Math.max(0, items.findIndex(item => item.id === options.currentId));
  let confirmDelete = false;
  let deleting = false;
  let error: string | undefined;
  let closed = false;
  try {
    input.setRawMode(true);
    input.resume();
    output.write(ansiEscapes.enterAlternativeScreen + ansiEscapes.cursorHide);
    return await new Promise<string | undefined>(resolve => {
      const draw = () => {
        if (!closed) output.write(pickerFrame(items, selected, output.columns ?? 80, output.rows ?? 24, !('NO_COLOR' in process.env), { ...options, confirmDelete, deleting, error, allowDelete: Boolean(options.onDelete) }));
      };
      const finish = (id?: string) => {
        if (closed) return;
        closed = true;
        input.removeListener('keypress', keypress);
        input.removeListener('end', cancel);
        output.removeListener('resize', draw);
        options.signal?.removeEventListener('abort', cancel);
        resolve(id);
      };
      const cancel = () => finish();
      const removeSelected = async () => {
        const id = items[selected]?.id;
        if (!id || !options.onDelete) return;
        deleting = true;
        draw();
        try {
          if (await options.onDelete(id)) {
            items = items.filter(item => item.id !== id);
            selected = Math.max(0, Math.min(selected, items.length - 1));
          } else error = 'Session was not deleted.';
        } catch (failure) { error = failure instanceof Error ? failure.message : String(failure); }
        finally { deleting = false; confirmDelete = false; draw(); }
      };
      const keypress = (text: string, key: Key) => {
        if ((key?.ctrl && key.name === 'c') || inputAction(key?.sequence ?? text) === 'interrupt') { options.onInterrupt?.(); finish(); return; }
        if (deleting) return;
        if (key?.name === 'escape') {
          if (confirmDelete) { confirmDelete = false; error = undefined; draw(); }
          else finish();
        } else if (key?.name === 'return') {
          if (confirmDelete) void removeSelected();
          else finish(items[selected]?.id);
        } else if (key?.name === 'backspace' || key?.name === 'delete') {
          if (options.onDelete && items.length) { confirmDelete = true; error = undefined; draw(); }
        } else if (!confirmDelete && (key?.name === 'up' || key?.name === 'down')) {
          selected = Math.max(0, Math.min(items.length - 1, selected + (key.name === 'up' ? -1 : 1)));
          error = undefined;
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
