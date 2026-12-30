import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout } from 'node:timers/promises';
import { startDebuggerInput } from '../src/features/sessions/debugger-input.ts';
import { harnessDirectory } from '../src/features/home/index.ts';
import { sanitizeTerminalText } from '../src/features/console/sanitize.ts';
import { debugUpdate, parseDebugSnapshot, type DebugSnapshot } from '../src/features/sessions/debugger.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const root = join(harnessDirectory(), 'sessions');
const write = (text: string) => process.stdout.write(sanitizeTerminalText(text));
const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());
const load = async (id: string) => parseDebugSnapshot(await readFile(join(root, id, 'context.json'), 'utf8'), id);

async function main() {
  if (process.argv.includes('--help')) {
    write('Usage: ./debugger.sh [-v|-vv] [session-uuid | --context <filename>]\nDefault: user/agent text. -v: add tool requests. -vv: all saved blocks.\nLists saved sessions and follows context.json every 250ms. HARNESS_HOME overrides ~/.harness. Press v to cycle verbosity; Ctrl+C exits.\n');
    return;
  }
  const args: string[] = [];
  let verbosity: 0 | 1 | 2 = 0;
  const rawArgs = process.argv.slice(2);
  for (let index = 0; index < rawArgs.length; index++) {
    const arg = rawArgs[index]!;
    if (arg === '-v') verbosity = Math.max(verbosity, 1) as 1 | 2;
    else if (arg === '-vv') verbosity = 2;
    else {
      args.push(arg);
      if (arg === '--context' && rawArgs[index + 1] !== undefined) args.push(rawArgs[++index]!);
    }
  }
  const color = Boolean(process.stdout.isTTY) && process.env.NO_COLOR === undefined;
  const explicit = args[0] === '--context';
  if (explicit ? args.length !== 2 || !args[1] : args.length > 1 || (args[0] && !uuid.test(args[0]))) {
    throw new Error('Expected a session UUID or --context <filename>; use --help for usage.');
  }
  let id = explicit ? undefined : args[0];
  let contextPath = explicit ? resolve(args[1]!) : undefined;
  if (!id && !contextPath) {
    const sessions: DebugSnapshot[] = [];
    const entries = await readdir(root, { withFileTypes: true }).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isDirectory() || !uuid.test(entry.name)) continue;
      try { sessions.push(await load(entry.name)); }
      catch { write(`Skipping unreadable session ${entry.name}\n`); }
    }
    sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (!sessions.length) { write('No saved sessions. New sessions appear after the first successful Q&A.\n'); return; }
    for (const [index, session] of sessions.entries()) {
      const title = sanitizeTerminalText(session.title ?? 'Untitled session').replace(/[\n\t]/g, ' ');
      write(`${index + 1}. ${new Date(session.updatedAt).toLocaleString()} | ${title} | ${session.id}\n`);
    }
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const choice = (await input.question('Choose session number: ', { signal: controller.signal })).trim();
      const number = /^\d+$/.test(choice) ? Number(choice) : 0;
      id = sessions[number - 1]?.id;
      if (!id) throw new Error('Invalid session number.');
    } finally { input.close(); }
  }
  contextPath ??= join(root, id!, 'context.json');
  const readContext = async () => {
    const text = await readFile(contextPath, 'utf8');
    const expectedId = id ?? (JSON.parse(text) as { id?: unknown })?.id;
    if (typeof expectedId !== 'string' || !uuid.test(expectedId)) throw new Error('Invalid session ID in context file');
    return parseDebugSnapshot(text, expectedId);
  };
  // Fail clearly for an invalid explicit file before entering the live retry loop.
  if (explicit) await readContext();
  write(`Following ${contextPath}. Saved checkpoints only; hidden thinking appears only when recorded. Press v to cycle verbosity; Ctrl+C exits.\n`);
  let previous: DebugSnapshot | undefined;
  let lastError = '';
  const stopInput = startDebuggerInput(process.stdin, () => {
    verbosity = ((verbosity + 1) % 3) as 0 | 1 | 2;
    write(`Verbosity: ${['normal', '-v', '-vv'][verbosity]}\n`);
  }, () => controller.abort());
  try {
    while (!controller.signal.aborted) {
      try {
        const current = await readContext();
        if (JSON.stringify(current) !== JSON.stringify(previous)) process.stdout.write(debugUpdate(current, previous, { verbosity, color }));
        previous = current;
        lastError = '';
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message !== lastError) write(`Waiting for readable snapshot: ${message}\n`);
        lastError = message;
      }
      await setTimeout(250, undefined, { signal: controller.signal });
    }
  } finally { stopInput(); }
}
main().catch(error => {
  if (controller.signal.aborted) return;
  process.stderr.write(sanitizeTerminalText(`Debugger: ${error instanceof Error ? error.message : String(error)}\n`));
  process.exitCode = 1;
});
