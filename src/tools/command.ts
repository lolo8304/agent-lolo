import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { TaskBudget } from '../features/guard-rails/budget.ts';

export interface ToolExecutionContext {
  budget: TaskBudget;
}

export interface ToolCommand {
  readonly permission?: 'read' | 'write' | 'delete' | 'execute';
  readonly definition: Anthropic.Tool;
  run(input: unknown, context?: ToolExecutionContext): Promise<unknown>;
}

export interface ToolConfig<S extends z.ZodObject> {
  name: string;
  description: string;
  schema: S;
  permission?: NonNullable<ToolCommand['permission']>;
  run(input: z.output<S>, context?: ToolExecutionContext): unknown | Promise<unknown>;
}

// One source of truth for model metadata, runtime validation, and execution.
export function defineTool<S extends z.ZodObject>(config: ToolConfig<S>): ToolCommand {
  return {
    permission: config.permission ?? 'execute',
    definition: {
      name: config.name,
      description: config.description,
      input_schema: z.toJSONSchema(config.schema) as Anthropic.Tool.InputSchema,
    },
    async run(input, context) {
      return config.run(config.schema.parse(input), context);
    },
  };
}

export type AgentTool = ToolCommand;
