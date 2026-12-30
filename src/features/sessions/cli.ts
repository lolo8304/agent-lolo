import { parseArgs } from 'node:util';
import { z } from 'zod';

export const HELP = `Usage: lolo-agent-harness [--help] [--list] [--clean] [-s <uuid>] [--streaming] [-v|-vv]

  --help, -h       Show this help without connecting to Ollama
  --list          List saved sessions without connecting to Ollama
  -v / -vv        Verbose tool calls / additionally tool results (overrides VERBOSE)
  --streaming     Stream responses; show thinking dots until the first token
  --clean         Delete all saved sessions after explicit confirmation
  --session, -s   Resume a saved session UUID and its conversation

A new UUID is allocated unless -s is supplied; saved only after the first completed Q&A.
State: $HOME/.harness (override with HARNESS_HOME).
Tools work in the current repository; resuming does not change directories.
Model: MODEL environment variable. Inside the agent: /exit, Ctrl+D, or Ctrl+C to quit.
Shift+Enter: newline (requires distinct terminal key sequence); Enter: send.
Option+L: boxed session picker; Up/Down select, Enter resume, Escape cancel.
`;

export function cliOptions(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, allowPositionals: false, options: {
    help: { type: 'boolean', short: 'h' }, list: { type: 'boolean' }, clean: { type: 'boolean' }, streaming: { type: 'boolean' }, verbose: { type: 'boolean', short: 'v', multiple: true }, session: { type: 'string', short: 's' },
  } });
  if ([values.help, values.list, values.clean, values.session !== undefined].filter(Boolean).length > 1) throw new Error('Use --help, --list, --clean, or -s separately');
  if (values.session !== undefined) z.uuid().parse(values.session);
  return values;
}
