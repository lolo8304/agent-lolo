import type Anthropic from '@anthropic-ai/sdk';
import { readdir } from 'node:fs/promises';
import type { ToolCommand } from './command.ts';

export class ToolFactory {
  private readonly registry = new Map<string, ToolCommand>();

  constructor(commands: readonly ToolCommand[]) {
    for (const command of commands) {
      const name = command.definition.name;
      if (this.registry.has(name)) throw new Error(`Duplicate tool name: ${name}`);
      this.registry.set(name, command);
    }
  }

  // Discover command modules, sorted for stable model tool definitions.
  static async discover(directory = new URL('./', import.meta.url)): Promise<ToolFactory> {
    const commands: ToolCommand[] = [];
    async function scan(folder: URL): Promise<void> {
      const entries = await readdir(folder, { withFileTypes: true });
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isDirectory()) {
          await scan(new URL(`${entry.name}/`, folder));
          continue;
        }
        if (!entry.isFile() || !entry.name.endsWith('.command.ts')) continue;
        const { default: command } = await import(new URL(entry.name, folder).href);
        if (!command || typeof command.definition?.name !== 'string' || typeof command.run !== 'function') {
          throw new Error(`Invalid tool command: ${entry.name}`);
        }
        commands.push(command);
      }
    }
    await scan(directory);
    return new ToolFactory(commands);
  }

  get commands(): readonly ToolCommand[] {
    return [...this.registry.values()];
  }

  get definitions(): Anthropic.Tool[] {
    return this.commands.map(command => ({
      ...command.definition,
      input_schema: {
        ...command.definition.input_schema,
        properties: {
          ...(command.definition.input_schema.properties as Record<string, unknown> | undefined),
          task_description: {
            type: 'string',
            minLength: 1,
            maxLength: 120,
            description: 'Write a short, plain-language description of this specific task for the console while it executes, such as "Checking TypeScript types". Use a few words, one line, and no Markdown.',
          },
        },
        required: [...new Set([...(command.definition.input_schema.required ?? []), 'task_description'])],
      },
    }));
  }

  find(name: string): ToolCommand | undefined {
    return this.registry.get(name);
  }
}
