import type Anthropic from '@anthropic-ai/sdk';
import type { AgentTool, ToolExecutionContext } from './tools/command.ts';
import { ToolFactory } from './tools/factory.ts';

export { defineTool, type AgentTool } from './tools/command.ts';
export { ToolFactory } from './tools/factory.ts';

export async function runTool(
  call: Pick<Anthropic.ToolUseBlock, 'id' | 'name' | 'input'>,
  tools: readonly AgentTool[] | ToolFactory,
  context?: ToolExecutionContext,
): Promise<Anthropic.ToolResultBlockParam> {
  let mayHaveSideEffects = false;
  try {
    const factory = tools instanceof ToolFactory ? tools : new ToolFactory(tools);
    const tool = factory.find(call.name);
    if (!tool) throw new Error(`Unknown tool: ${call.name}`);
    // A tool can fail after changing state, including while serializing its result.
    // Conservatively include validation failures: execution is not distinguishable here.
    mayHaveSideEffects = tool.permission !== 'read';
    const output = await tool.run(call.input, context);
    return {
      type: 'tool_result',
      tool_use_id: call.id,
      content: typeof output === 'string' ? output : JSON.stringify(output) ?? 'null',
    };
  } catch (error) {
    let message = error instanceof Error ? error.message : String(error);
    if (mayHaveSideEffects) {
      const warning = 'This operation may already have executed or partially executed. Inspect its current state before any retry; do not assume it had no effect.';
      try {
        const parsed: unknown = JSON.parse(message);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const fields = parsed as Record<string, unknown>;
          let key = 'harnessExecutionWarning';
          for (let suffix = 2; Object.hasOwn(fields, key); suffix++) key = `harnessExecutionWarning${suffix}`;
          fields[key] = warning;
          message = JSON.stringify(fields);
        } else message += ` ${warning}`;
      } catch { message += ` ${warning}`; }
    }
    return {
      type: 'tool_result',
      tool_use_id: call.id,
      content: message,
      is_error: true,
    };
  }
}

export const toolFactory = await ToolFactory.discover();
export const tools = toolFactory.commands;

// Only these serializable definitions are sent to the Anthropic-compatible API.
export const toolDefinitions: Anthropic.Tool[] = toolFactory.definitions;
