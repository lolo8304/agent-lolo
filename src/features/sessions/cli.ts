import { parseArgs } from 'node:util';
import { z } from 'zod';

export const HELP = `Usage: lolo-agent-harness [--help] [--list] [-s <uuid>]

  --help, -h       Show this help without connecting to Ollama
  --list          List saved sessions without connecting to Ollama
  --session, -s   Resume a saved session UUID and its conversation

A new UUID session is created for every interactive run unless -s is supplied.
State: $HOME/.harness (override with HARNESS_HOME).
Tools work in the current repository; resuming does not change directories.
Model: MODEL environment variable. Inside the agent: /exit to quit.
Option+L: boxed session picker; Up/Down select, Enter resume, Escape cancel.
`;

export function cliOptions(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, allowPositionals: false, options: {
    help: { type: 'boolean', short: 'h' }, list: { type: 'boolean' }, session: { type: 'string', short: 's' },
  } });
  if ([values.help, values.list, values.session !== undefined].filter(Boolean).length > 1) throw new Error('Use --help, --list, or -s separately');
  if (values.session !== undefined) z.uuid().parse(values.session);
  return values;
}
