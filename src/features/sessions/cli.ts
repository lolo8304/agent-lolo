import { taskModeSchema } from '../task/schema.ts';
import { modelNameSchema } from '../ollama/index.ts';
import { executionProfile } from '../models/profile.ts';
import { parseArgs } from 'node:util';
import { z } from 'zod';

export const HELP = `Usage: agent-lolo [--command <text>] [--help] [--list] [--clean] [-s <uuid>] [--streaming] [-v|-vv] [--profile <name>] [--model <name>] [--guard-rails <mode>] [--telemetry <uuid>]

  --command, -c   Submit an initial prompt automatically, then continue interactively
  --help, -h       Show this help without connecting to Ollama
  --list          List saved sessions without connecting to Ollama
  --telemetry     Report a saved session timeline/usage without connecting to Ollama
  -v / -vv        Verbose tool calls / additionally tool results (overrides VERBOSE)
  --model         Local Ollama model for this run (overrides MODEL)
  --profile       standard or local-small for this run (overrides EXECUTION_PROFILE)
  --guard-rails   off, simple, or strict for this run (overrides GUARD_RAILS)
  --task-mode     auto, analysis, verify, or change (run-only scope)
  --streaming     Stream responses; show thinking dots until the first token
  --clean         Delete all saved sessions after explicit confirmation
  --session, -s   Resume a saved session UUID and its conversation

A new UUID is allocated unless -s is supplied; saved from the first assistant text response, then checkpointed after every response and tool result.
State: $HOME/.harness (override with HARNESS_HOME).
Tools work in the current repository; resuming does not change directories.
Profile: --profile, then EXECUTION_PROFILE from the environment/shared .env (default standard).
Model: --model, then MODEL environment variable. Inside the agent: /exit, Ctrl+D, or Ctrl+C to quit.
Shift+Enter: newline (requires distinct terminal key sequence); Enter: send.
Option+V: cycle verbosity 0 -> 1 -> 2 -> 0 for this run.
Option+M / Ctrl+M: choose and save the default model.
Option+L: sessions; Up/Down select, Enter resume, Escape cancel.
Backspace/Delete: confirm removal of selected session. A dot marks the active item.
`;

export function cliOptions(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, allowPositionals: false, options: {
    'task-mode': { type: 'string' }, command: { type: 'string', short: 'c' }, help: { type: 'boolean', short: 'h' }, list: { type: 'boolean' }, telemetry: { type: 'string' }, clean: { type: 'boolean' }, streaming: { type: 'boolean' }, verbose: { type: 'boolean', short: 'v', multiple: true }, session: { type: 'string', short: 's' }, profile: { type: 'string' }, model: { type: 'string' }, 'guard-rails': { type: 'string' },
  } });
  if ([values.help, values.list, values.clean, values.session !== undefined, values.telemetry !== undefined].filter(Boolean).length > 1) throw new Error('Use --help, --list, --clean, --telemetry, or -s separately');
  if (values.command !== undefined && !values.command.trim()) throw new Error('--command requires a nonempty prompt');
  if (values.command !== undefined && (values.help || values.list || values.clean || values.telemetry !== undefined)) throw new Error('Use --command separately from --help, --list, --clean, or --telemetry');
  if (values['task-mode'] !== undefined) taskModeSchema.parse(values['task-mode']);
  if (values.model !== undefined) values.model = modelNameSchema.parse(values.model);
  if (values.profile !== undefined) executionProfile(values.profile);
  if (values['guard-rails'] !== undefined) z.enum(['off', 'simple', 'strict']).parse(values['guard-rails']);
  if (values.telemetry !== undefined) z.uuid().parse(values.telemetry);
  if (values.session !== undefined) z.uuid().parse(values.session);
  return values as typeof values & { 'task-mode'?: import('../task/schema.ts').TaskDefinition['mode'] };
}
