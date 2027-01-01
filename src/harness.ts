import type Anthropic from '@anthropic-ai/sdk';
import { recoverToolCall, ModelToolCallError } from './features/model-recovery/index.ts';
import { validateXMLRequest } from './features/xml-validation/index.ts';
import type { HarnessFeature, ModelRequest } from './features/feature.ts';
import { ToolFactory, type AgentTool } from './tools.ts';

import { runTools } from './run-tools.ts';
import { estimateTokens, CONTEXT } from './features/context/index.ts';
import { ContextPausedError } from './features/context/pause.ts';
import { budget, BudgetPausedError, MAX_TOKENS, type TaskBudget } from './features/guard-rails/budget.ts';
import { verifyWorkflow, withoutWorkflowTools, WorkflowCompletionError, WORKFLOW_FINAL_GUIDANCE, WORKFLOW_TOOLS_BLOCKED, type WorkflowCompletionContract } from './features/workflow/index.ts';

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
    maxInputTokens?: number;
    maxToolCallsPerResponse?: number;
    workflow?: WorkflowCompletionContract;
    onText?: (text: string) => void;
    features?: readonly HarnessFeature[];
  };

  constructor(options: AgentHarness['options']) {
    this.options = options;
    if (options.workflow !== undefined && (!options.workflow || typeof options.workflow.verify !== 'function')) throw new Error('workflow.verify must be a function');
    this.messages.push(...structuredClone(options.initialMessages ?? []));
    this.toolFactory = new ToolFactory([...options.tools, ...(options.features ?? []).flatMap(feature => feature.tools ?? [])]);
    budget(options); // Validate task limits before accepting a prompt.
    const rounds = options.maxToolRounds ?? 10;
    if (!Number.isSafeInteger(rounds) || rounds < 1) {
      throw new Error('maxToolRounds must be a positive safe integer');
    }
    for (const [name, value] of Object.entries({ maxInputTokens: options.maxInputTokens, maxToolCallsPerResponse: options.maxToolCallsPerResponse })) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) throw new Error(`${name} must be a positive safe integer`);
    }
    const names = options.tools.map(tool => tool.definition.name);
    if (new Set(names).size !== names.length) throw new Error('Duplicate tool names');
  }

  async run(prompt: string, parentBudget?: TaskBudget): Promise<Anthropic.Message> {
    if (this.running) throw new Error('A turn is already running');
    const taskBudget = budget(this.options);
    this.running = true;
    const start = this.messages.length;
    let hasCompletedStep = false;
    let compacting = false;
    let toolRounds = 0;
    let finalAnswerOnly = false;
    const maxRounds = this.options.maxToolRounds ?? 10;
    const sendModel: CreateMessage = async request => {
      if (finalAnswerOnly) request = withoutWorkflowTools(request);
      this.options.signal?.throwIfAborted();
      if (estimateTokens(request) > (this.options.maxInputTokens ?? Infinity)) throw new ContextPausedError('The final request exceeds the configured input allowance. Narrow the task/tool groups or increase CONTEXT_WINDOW.');
      if (this.options.validateXML) await validateXMLRequest(request);
      const parentReason = parentBudget?.pauseReason();
      if (parentReason) throw parentBudget!.pause(parentReason);
      taskBudget.beforeModelCall(compacting);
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
        if (finalAnswerOnly) request = withoutWorkflowTools(request);
        const outputLimit = this.options.maxInputTokens === undefined ? request.max_tokens : Math.min(request.max_tokens, this.options.maxTokens ?? 16000);
        response = await this.options.createMessage({ ...request, max_tokens: compacting ? outputLimit : Math.min(outputLimit, taskBudget.remainingTokens, parentBudget?.remainingTokens ?? Infinity) }, onFirstToken);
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
    const callModel: CreateMessage = request => recoverToolCall(finalAnswerOnly ? withoutWorkflowTools(request) : request, sendModel, async (attempt, maxRetries) => {
      for (const feature of this.options.features ?? []) await feature.onModelRetry?.(attempt, maxRetries);
    });
    const resetAfterCompaction = async (tokens: number) => {
      taskBudget.resetAfterCompaction(tokens);
      toolRounds = 0;
      for (const feature of this.options.features ?? []) {
        await feature.onContextCompacted?.({ tokens: taskBudget.tokens, steps: taskBudget.steps, toolRounds });
      }
    };
    // Recovery summaries report usage and may exceed exhausted limits. Only a
    // successful smaller projection renews tokens, steps and tool rounds.
    const recoverBudget = async (request: Request, includeRoundLimit = false): Promise<string | undefined> => {
      if (parentBudget || (!taskBudget.pauseReason() && !(includeRoundLimit && toolRounds >= maxRounds))) return undefined;
      if (estimateTokens({ ...request, messages: [] }) >= (this.options.maxTaskTokens ?? MAX_TOKENS)) return undefined;
      for (const feature of this.options.features ?? []) {
        if (!feature.compactContext) continue;
        try {
          compacting = true;
          const previousVersion = feature.contextCompactionVersion?.();
          const projected = await feature.compactContext(request, callModel);
          const freshCompaction = previousVersion === undefined || feature.contextCompactionVersion?.() !== previousVersion;
          const contextTokens = estimateTokens(projected);
          if (freshCompaction && contextTokens < estimateTokens(request)
            && contextTokens < (this.options.maxTaskTokens ?? MAX_TOKENS)) {
            await resetAfterCompaction(contextTokens);
            return undefined;
          }
        } catch (error) {
          return `Automatic context compaction failed: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
          compacting = false;
        }
      }
      return undefined;
    };
    this.messages.push({ role: 'user', content: prompt });
    try {
      for (const feature of this.options.features ?? []) await feature.onTurnStart?.(prompt, this.messages);
      await this.options.onHistoryChange?.(this.messages);
      const checkCompletion = () => this.options.workflow
        ? verifyWorkflow(this.options.workflow, { prompt, messages: this.messages, turnStart: start, signal: this.options.signal })
        : false;
      finalAnswerOnly = await checkCompletion();
      for (;;) {
        let request: Request = {
          model: this.options.model,
          max_tokens: Math.min(this.options.maxTokens ?? 16000, taskBudget.remainingTokens),
          tools: this.toolFactory.definitions,
          ...CONTEXT,
          system: this.options.system ?? CONTEXT.system,
          messages: this.messages,
        };
        if (finalAnswerOnly) request = {
          ...withoutWorkflowTools(request),
          system: `${request.system}\n${WORKFLOW_FINAL_GUIDANCE}`,
        };
        const originalContextTokens = estimateTokens(request);
        const contextVersions = (this.options.features ?? []).map(feature => feature.contextCompactionVersion?.());
        for (const feature of this.options.features ?? []) {
          request = await feature.beforeModelRequest?.(request, callModel, async addition => {
            for (const observer of this.options.features ?? []) await observer.onContextAdded?.(addition);
          }) ?? request;
        }
        const projectedTokens = estimateTokens(request);
        const newlyCompacted = (this.options.features ?? []).some((feature, index) =>
          feature.contextCompactionVersion?.() !== contextVersions[index]);
        if (newlyCompacted && projectedTokens < originalContextTokens
          && projectedTokens < (this.options.maxTaskTokens ?? MAX_TOKENS)) {
          await resetAfterCompaction(projectedTokens);
          request = { ...request, max_tokens: Math.min(this.options.maxTokens ?? 16000, taskBudget.remainingTokens) };
        }
        if (finalAnswerOnly) request = withoutWorkflowTools(request);
        const requestMessages = [...request.messages];
        const response = await callModel(request);
        this.messages.push({ role: 'assistant', content: response.content });
        if (response.content.length > 0) hasCompletedStep = true;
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
        if (calls.length > 0) toolRounds++;
        const recoveryFailure = !finalAnswerOnly && (calls.length > 0 || taskBudget.remainingTokens === 0)
          ? await recoverBudget({ ...request, messages: [...requestMessages, { role: 'assistant', content: response.content }] })
          : undefined;
        const contextFull = String(response.stop_reason) === 'model_context_window_exceeded';
        const pauseReason = recoveryFailure ?? parentBudget?.pauseReason() ?? taskBudget.pauseReason() ?? (contextFull ? 'Model context window exceeded' : undefined);
        if (calls.length === 0) {
          if (contextFull) throw new ContextPausedError();
          if (parentBudget?.remainingTokens === 0) throw parentBudget.pause(pauseReason!);
          if (taskBudget.remainingTokens === 0) throw taskBudget.pause(pauseReason!);
          if (response.stop_reason === 'tool_use') throw new Error('Model requested tools without tool calls');
          if (response.stop_reason === 'max_tokens') throw new Error('Model response exceeded max_tokens');
          if (this.options.workflow && (!finalAnswerOnly || response.stop_reason !== 'end_turn'
            || !response.content.some(block => block.type === 'text' && block.text.trim()))) throw new WorkflowCompletionError('incomplete');
          return response;
        }
        this.options.signal?.throwIfAborted();
        let resultMessage: Anthropic.MessageParam | undefined;
        let successfulBatch = true;
        await runTools(response.content, {
          tools: this.toolFactory,
          signal: this.options.signal,
          features: this.options.features,
          executionAllowed: !pauseReason && !finalAnswerOnly,
          blockedReason: finalAnswerOnly ? WORKFLOW_TOOLS_BLOCKED : pauseReason,
          context: { budget: parentBudget ?? taskBudget },
          maxToolCalls: this.options.maxToolCallsPerResponse,
          onResults: async results => {
            successfulBatch = results.every(result => !result.is_error);
            if (!resultMessage) {
              resultMessage = { role: 'user', content: [...results] };
              this.messages.push(resultMessage);
            } else resultMessage.content = [...results];
            await this.options.onHistoryChange?.(this.messages);
          },
        });
        // One grouped user message is checkpointed after every result and completed before inference.
        if (finalAnswerOnly) throw new WorkflowCompletionError('unexpected-tools');
        if (contextFull) throw new ContextPausedError();
        const featurePause = (this.options.features ?? []).map(feature => feature.pauseReason?.()).find(Boolean);
        if (featurePause) throw taskBudget.pause(featurePause);
        const afterToolsRecovery = pauseReason ? undefined : await recoverBudget({ ...request, messages: this.messages }, true);
        const afterToolsReason = afterToolsRecovery ?? parentBudget?.pauseReason() ?? taskBudget.pauseReason() ?? pauseReason;
        if (afterToolsReason) throw (parentBudget ?? taskBudget).pause(afterToolsReason);
        if (toolRounds >= maxRounds) throw taskBudget.pause(`tool round limit reached (${maxRounds})`);
        if (successfulBatch) finalAnswerOnly = await checkCompletion();
      }
    } catch (error) {
      // Completed steps are checkpoints, including when a later request fails.
      // Before any complete response, ordinary failures can still discard the prompt.
      if (!hasCompletedStep && !this.options.signal?.aborted && !(error instanceof BudgetPausedError) && !(error instanceof ContextPausedError) && !(error instanceof ModelToolCallError) && !(error instanceof WorkflowCompletionError)) this.messages.splice(start);
      throw error;
    } finally {
      this.running = false;
      await this.options.onHistoryChange?.(this.messages);
    }
  }
}
