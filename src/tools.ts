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
  try {
    const factory = tools instanceof ToolFactory ? tools : new ToolFactory(tools);
    const tool = factory.find(call.name);
    if (!tool) throw new Error(`Unknown tool: ${call.name}`);
    // Console metadata belongs to the call, not the executable tool arguments.
    let input = call.input;
    if (input && typeof input === 'object' && !Array.isArray(input)) {
      const { task_description: _description, ...argumentsOnly } = input as Record<string, unknown>;
      input = argumentsOnly;
    }
    const output = await tool.run(input, context);
    return {
      type: 'tool_result',
      tool_use_id: call.id,
      content: typeof output === 'string' ? output : JSON.stringify(output) ?? 'null',
    };
  } catch (error) {
    return {
      type: 'tool_result',
      tool_use_id: call.id,
      content: error instanceof Error ? error.message : String(error),
      is_error: true,
    };
  }
}

export const toolFactory = await ToolFactory.discover();
export const tools = toolFactory.commands;

// Only these serializable definitions are sent to the Anthropic-compatible API.
export const toolDefinitions: Anthropic.Tool[] = toolFactory.definitions;
