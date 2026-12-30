import { promptKeyboard } from '../terminal-input/index.ts';
import { PasteStore } from '../terminal-input/paste.ts';
import { pickItem, pickerFrame as frame, type PickerOptions } from '../picker/index.ts';
import { formatSession } from './presentation.ts';
import type { Interface } from 'node:readline/promises';
import type { ReadStream, WriteStream } from 'node:tty';
import type { SessionRecord } from './index.ts';

type Metadata = Omit<SessionRecord, 'messages'>;
export function pickerFrame(sessions: readonly Metadata[], selected: number, columns: number, rows: number, color = false, currentId?: string): string {
  return frame(sessions.map(session => ({ id: session.id, label: formatSession(session), current: session.id === currentId })), selected, columns, rows, color, { title: 'Sessions', noun: 'session', verb: 'resume' });
}
export async function pickSession(sessions: readonly Metadata[], input: ReadStream, output: WriteStream, options: Pick<PickerOptions, 'signal' | 'onInterrupt' | 'onDelete' | 'currentId'> = {}): Promise<string | undefined> {
  return pickItem(sessions.map(session => ({ id: session.id, label: formatSession(session), current: session.id === options.currentId })), input, output, { ...options, title: 'Sessions', noun: 'session', verb: 'resume' });
}

/** Idle prompt bindings preserve drafts; active-turn verbosity is wired separately by the CLI. */
export async function sessionPrompt(terminal: Interface, input: ReadStream, choose: () => Promise<string | undefined>, signal?: AbortSignal, chooseModel?: () => Promise<void>, verbosity?: { get: () => number; toggle: () => void }): Promise<{ line?: string; expandedPaste?: boolean; session?: string; exit?: boolean; interrupted?: boolean }> {
  const prompt = () => `\nyou${verbosity?.get() === 1 ? ' verbose' : verbosity?.get() === 2 ? ' verbose2' : ''}> `;
  if (!input.isTTY) return { line: await terminal.question(prompt()) };
  const pastes = new PasteStore();
  try {
    const lines: string[] = [];
    let prefill = '';
    while (true) {
      signal?.throwIfAborted();
      const controller = new AbortController();
      let action: 'picker' | 'newline' | 'exit' | 'interrupt' | 'model' | 'verbosity' | undefined;
      let pending = '';
      const cleanup = await promptKeyboard(input, (data, keyAction) => {
        if (keyAction === 'paste') {
          terminal.write(pastes.insert(data.slice(6, -6)));
          return true;
        }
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
        if (keyAction === 'verbosity' && verbosity) {
          action = 'verbosity';
          pending = terminal.line;
          controller.abort();
          return true;
        }
        if (keyAction === 'model' && chooseModel) {
          action = 'model';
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
        const answer = terminal.question(lines.length ? '' : prompt(), { signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal });
        if (prefill) { terminal.write(prefill); prefill = ''; }
        const line = await answer;
        let expandedPaste = false;
        const submitted = pastes.submit([...lines, line].join('\n'), () => { expandedPaste = true; });
        return { line: submitted, expandedPaste };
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
      if (action === 'verbosity') { verbosity!.toggle(); prefill = pending; continue; }
      if (action === 'model') { await chooseModel!(); prefill = pending; continue; }
      return { session: await choose() };
    }
  } finally { pastes.clear(); }
}
