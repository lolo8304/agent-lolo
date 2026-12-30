import type Anthropic from '@anthropic-ai/sdk';
import { recoverToolCall, ModelToolCallError } from './features/model-recovery/index.ts';
import { validateXMLRequest } from './features/xml-validation/index.ts';
import type { HarnessFeature, ModelRequest } from './features/feature.ts';
import { ToolFactory, type AgentTool } from './tools.ts';

import { runTools } from './run-tools.ts';
import { CONTEXT } from './features/context/index.ts';
import { ContextPausedError } from './features/context/pause.ts';
import { budget, BudgetPausedError, type TaskBudget } from './features/guard-rails/budget.ts';

type Request = ModelRequest;
export type CreateMessage = (request: Request, onFirstToken?: () => void) => Promise<Anthropic.Message>;

export class AgentHarness {
  readonly messages: Anthropic.MessageParam[] = [];
  private running = false;
  private readonly toolFactory: ToolFactory;

  private readonly options: {
    model: string;
    signal?: AbortSignal;
    initialMessages?: readonly Anthropic.MessageParam[];
    onHistoryChange?: (messages: readonly Anthropic.MessageParam[]) => Promise<void>;
    system?: string;
    validateXML?: boolean;
    createMessage: CreateMessage;
    tools: readonly AgentTool[];
    maxTokens?: number;
    maxToolRounds?: number;
    maxSteps?: number;
    maxTaskTokens?: number;
    onText?: (text: string) => void;
    features?: readonly HarnessFeature[];
  };

  constructor(options: AgentHarness['options']) {
    this.options = options;
    this.messages.push(...structuredClone(options.initialMessages ?? []));
    this.toolFactory = new ToolFactory(options.tools);
    budget(options); // Validate task limits before accepting a prompt.
    const rounds = options.maxToolRounds ?? 10;
    if (!Number.isInteger(rounds) || rounds < 1) {
      throw new Error('maxToolRounds must be a positive integer');
    }
    const names = options.tools.map(tool => tool.definition.name);
    if (new Set(names).size !== names.length) throw new Error('Duplicate tool names');
  }

  async run(prompt: string, parentBudget?: TaskBudget): Promise<Anthropic.Message> {
    if (this.running) throw new Error('A turn is already running');
    const taskBudget = budget(this.options);
    this.running = true;
    const start = this.messages.length;
    const sendModel: CreateMessage = async request => {
      this.options.signal?.throwIfAborted();
      if (this.options.validateXML) await validateXMLRequest(request);
      const parentReason = parentBudget?.pauseReason();
      if (parentReason) throw parentBudget!.pause(parentReason);
      taskBudget.beforeModelCall();
      parentBudget?.beforeModelCall();
      let first = true;
      const onFirstToken = () => {
        if (!first) return;
        first = false;
        for (const feature of this.options.features ?? []) feature.onModelFirstToken?.();
      };
      let response: Anthropic.Message;
      try {
        for (const feature of this.options.features ?? []) await feature.onModelStart?.(request);
        response = await this.options.createMessage({ ...request, max_tokens: Math.min(request.max_tokens, taskBudget.remainingTokens, parentBudget?.remainingTokens ?? Infinity) }, onFirstToken);
      } finally {
        for (const feature of this.options.features ?? []) await feature.onModelEnd?.();
      }
      taskBudget.recordUsage(response.usage);
      parentBudget?.recordUsage(response.usage);
      if (response.usage) {
        for (const feature of this.options.features ?? []) await feature.onUsage?.(response.usage);
      }
      return response;
    };
    const callModel: CreateMessage = request => recoverToolCall(request, sendModel, async (attempt, maxRetries) => {
      for (const feature of this.options.features ?? []) await feature.onModelRetry?.(attempt, maxRetries);
    });
    this.messages.push({ role: 'user', content: prompt });
    try {
      await this.options.onHistoryChange?.(this.messages);
      const maxRounds = this.options.maxToolRounds ?? 10;
      for (let round = 0; ; round++) {
        let request: Request = {
          model: this.options.model,
          max_tokens: Math.min(this.options.maxTokens ?? 16000, taskBudget.remainingTokens),
          tools: this.toolFactory.definitions,
          ...CONTEXT,
          system: this.options.system ?? CONTEXT.system,
          messages: this.messages,
          // After the budget, allow a final answer using results already obtained.
          ...(round >= maxRounds ? { tool_choice: { type: 'none' as const } } : {}),
        };
        for (const feature of this.options.features ?? []) {
          request = await feature.beforeModelRequest?.(request, callModel) ?? request;
        }
        const response = await callModel(request);
        this.messages.push({ role: 'assistant', content: response.content });
        await this.options.onHistoryChange?.(this.messages);
        for (const block of response.content) {
          if (block.type === 'text') {
            this.options.onText?.(block.text);
            for (const feature of this.options.features ?? []) {
              await feature.onText?.(block.text);
            }
          }
        }
        const calls = response.content.filter(block => block.type === 'tool_use');
        const contextFull = String(response.stop_reason) === 'model_context_window_exceeded';
        const pauseReason = parentBudget?.pauseReason() ?? taskBudget.pauseReason() ?? (contextFull ? 'Model context window exceeded' : undefined);
        if (calls.length === 0) {
          if (contextFull) throw new ContextPausedError();
          if (parentBudget?.remainingTokens === 0) throw parentBudget.pause(pauseReason!);
          if (taskBudget.remainingTokens === 0) throw taskBudget.pause(pauseReason!);
          if (response.stop_reason === 'tool_use') throw new Error('Model requested tools without tool calls');
          if (response.stop_reason === 'max_tokens') throw new Error('Model response exceeded max_tokens');
          return response;
        }
        this.options.signal?.throwIfAborted();
        const results = await runTools(response.content, {
          tools: this.toolFactory,
          signal: this.options.signal,
          features: this.options.features,
          executionAllowed: !pauseReason && round < maxRounds,
          blockedReason: pauseReason,
          context: { budget: parentBudget ?? taskBudget },
        });
        // Every tool_use receives a result in ONE user message, including failures.
        this.messages.push({ role: 'user', content: results });
        await this.options.onHistoryChange?.(this.messages);
        if (contextFull) throw new ContextPausedError();
        const afterToolsReason = parentBudget?.pauseReason() ?? taskBudget.pauseReason() ?? pauseReason;
        if (afterToolsReason) throw (parentBudget ?? taskBudget).pause(afterToolsReason);
        if (round >= maxRounds) throw new Error('Model continued tool use after the tool round limit');
      }
    } catch (error) {
      // Ordinary failed turns roll back; cancellation preserves checkpoints for recovery.
      // Tool side effects cannot be rolled back by this history rollback.
      if (!this.options.signal?.aborted && !(error instanceof BudgetPausedError) && !(error instanceof ContextPausedError) && !(error instanceof ModelToolCallError)) this.messages.splice(start);
      throw error;
    } finally {
      this.running = false;
      await this.options.onHistoryChange?.(this.messages);
    }
  }
}
