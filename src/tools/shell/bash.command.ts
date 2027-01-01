import { resolve } from 'node:path';
import { z } from 'zod';
import { requiresDeleteConfirmation, assertDeletionApproved } from '../../features/guard-rails/deletion.ts';
import { captureProcess } from '../shared/process.ts';
import { defineTool } from '../command.ts';

/** Catch the incident's common malformed heredoc without claiming to parse arbitrary shell. */
function checkHeredoc(command: string): void {
  const lines = command.split('\n');
  for (const [index, line] of lines.entries()) {
    for (const match of line.matchAll(/<<(-?)[ \t]*(['"]?)([A-Za-z_][A-Za-z_0-9]*)\2/g)) {
      const delimiter = match[3];
      const remaining = lines.slice(index + 1).map(value => match[1] ? value.replace(/^\t+/, '') : value);
      if (remaining.includes(delimiter)) continue;
      if (remaining.some(value => value.startsWith(delimiter) && /^[ \t]*(?:&&|\|\||;)/.test(value.slice(delimiter.length)))) {
        throw new Error(`Malformed heredoc: closing delimiter ${delimiter} must be alone on its line. Put subsequent commands on the next line. No command was executed.`);
      }
    }
  }
}

export default defineTool({
  name: 'bash',
  description: 'Run a Bash script with pipefail. Syntax is checked before execution. Prefer run_check for verification with literal executable/args and structured outcomes. Heredoc closing delimiters must be alone on their lines. Optional cwd resolves from the agent working directory. Output is limited to 1 MiB per stream.',
  schema: z.object({
    command: z.string().min(1),
    cwd: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(1).max(120000).optional(),
  }).strict(),
  run: async ({ command, cwd, timeoutMs }) => {
    if (requiresDeleteConfirmation({ name: 'bash', id: '', input: { command } })) assertDeletionApproved();
    checkHeredoc(command);
    const options = { cwd: resolve(cwd ?? '.'), timeoutMs: timeoutMs ?? 30000, input: command };
    const syntax = await captureProcess('/bin/bash', ['--noprofile', '--norc', '-n'], options);
    if (syntax.status !== 'passed') throw new Error(JSON.stringify({ ...syntax, stage: 'syntax' }));
    const result = await captureProcess('/bin/bash', ['--noprofile', '--norc', '-o', 'pipefail'], options);
    if (result.status !== 'passed') throw new Error(JSON.stringify(result));
    return result;
  },
});
