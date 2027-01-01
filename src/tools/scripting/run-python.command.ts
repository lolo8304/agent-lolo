import { z } from 'zod';
import { defineTool } from '../command.ts';
import { scriptFields, runValidatedScript } from '../shared/validated-script.ts';

export default defineTool({
  name: 'run_python',
  description: 'Validate and execute Python 3 source directly, without Bash quoting or temporary scripts. Supply code, literal script args and optional cwd. Uses python3 from PATH; never installs an interpreter or packages. Compiles syntax without executing imports or statements, then runs the same source through stdin. Both stages share at most 20 seconds and 1 MiB per output stream. Returns stage, syntaxValidated, status, duration, stdout/stderr and actual exit code. Imports and runtime behavior are checked only during execution. stdin contains the program; pass data through args or files. Runs with host permissions and may change files; ordinary approvals and fresh deletion confirmation apply.',
  permission: 'execute',
  schema: z.object(scriptFields).strict(),
  run: async input => runValidatedScript({ ...input, name: 'run_python', language: 'python', executable: 'python3',
    syntaxArgs: ['-X', 'utf8', '-c', 'import sys; compile(sys.stdin.buffer.read(), "<agent-python>", "exec")'],
    executionArgs: ['-X', 'utf8', '-'],
  }),
});
