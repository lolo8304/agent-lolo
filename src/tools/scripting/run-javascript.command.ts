import { z } from 'zod';
import { defineTool } from '../command.ts';
import { scriptFields, runValidatedScript } from '../shared/validated-script.ts';

export default defineTool({
  name: 'run_javascript',
  description: 'Validate and execute JavaScript source with the current Node executable, without Bash quoting or temporary scripts. Supply code, literal script args, optional cwd and moduleMode (module by default, or commonjs for require). Runs node --check before executing the same stdin source and module mode. Both stages share at most 20 seconds and 1 MiB per output stream. Returns stage, syntaxValidated, status, duration, stdout/stderr and actual exit code. Syntax validation does not resolve imports, type-check TypeScript or prove runtime correctness. stdin contains the program; pass data through args or files. Runs with host permissions and may change files; ordinary approvals and fresh deletion confirmation apply.',
  permission: 'execute',
  schema: z.object({ ...scriptFields, moduleMode: z.enum(['module', 'commonjs']).default('module') }).strict(),
  run: async ({ moduleMode, ...input }) => runValidatedScript({ ...input, name: 'run_javascript', language: 'javascript', executable: process.execPath,
    syntaxArgs: ['--check', `--input-type=${moduleMode}`], executionArgs: [`--input-type=${moduleMode}`, '-'],
  }),
});
