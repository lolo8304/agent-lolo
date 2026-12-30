import { z } from 'zod';
import { defineTool, type ToolExecutionContext } from '../command.ts';
import type { TaskBudget } from '../../features/guard-rails/budget.ts';
import { phaseNote } from '../../features/phases/index.ts';

/** Runtime-bound command: the owning Agent supplies its transport and feature policy. */
export function createRunPhaseTool(options: {
  maxPhases?: number;
  runPhase: (name: string, brief: string, context: ToolExecutionContext) => Promise<string>;
}) {
  const maxPhases = options.maxPhases ?? 10;
  if (!Number.isSafeInteger(maxPhases) || maxPhases < 1) throw new Error('maxPhases must be a positive safe integer');
  const counts = new WeakMap<TaskBudget, number>();
  return defineTool({
    name: 'run_phase',
    description: [
      'Run one bounded phase of a larger job in a fresh agent with no lead or sibling conversation history.',
      'Use this for separable work such as inspecting one file, implementing one change, or verifying a prior result; use ordinary tools directly for trivial tasks.',
      'Supply a self-contained brief with the objective, necessary facts and paths, constraints, dependencies, and acceptance checks.',
      'The phase uses the same model and base tools, inherits guard rails and the shared task budget, and cannot run nested phases.',
      'Returns a completion note of at most five lines: what was done, what was found, and what remains. Read the note before delegating dependent work.',
      'An error or pause is not a completion note and must not be reported as success.',
    ].join(' '),
    schema: z.object({
      name: z.string().min(1).max(120).describe('Short descriptive title, for example Inspect package.json'),
      brief: z.string().min(1).max(24000).describe('Everything this fresh agent needs: objective, exact paths, relevant prior findings, constraints, and how to verify completion; it cannot see earlier conversation'),
    }).strict(),
    permission: 'execute',
    async run({ name, brief }, context) {
      if (!context) throw new Error('run_phase requires an active harness task');
      const count = counts.get(context.budget) ?? 0;
      if (count >= maxPhases) throw new Error(`Phase limit reached (${maxPhases})`);
      counts.set(context.budget, count + 1);
      const note = await options.runPhase(name, brief, context);
      return phaseNote(note);
    },
  });
}
