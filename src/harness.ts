import { TaskProgress, formatTaskReport, type TaskDefinition, type TaskSnapshot } from './features/task/index.ts';
import { withTelemetry, traceSpan, telemetry, requestKind, telemetryUsage, telemetryStop } from './features/telemetry/index.ts';
import type { TraceSpanControl } from './features/telemetry/index.ts';
import type { TelemetryMetadata } from './features/telemetry/schema.ts';
import { cancellationSignal, withCancellation, abortable } from './features/cancellation/index.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { recoverToolCall, ModelToolCallError } from './features/model-recovery/index.ts';
import { validateXMLRequest } from './features/xml-validation/index.ts';
import type { HarnessFeature, ModelRequest } from './features/feature.ts';
import { ToolFactory, type AgentTool } from './tools.ts';

import { runTools } from './run-tools.ts';
import { estimateTokens, CONTEXT } from './features/context/index.ts';
import { ContextPausedError } from './features/context/pause.ts';
import { deduplicateFileReads } from './features/context/read-reuse.ts';
import { literalFileReads } from './features/context/file-result.ts';
import { budget, BudgetPausedError, type TaskBudget } from './features/guard-rails/budget.ts';
import { verifyWorkflow, withoutWorkflowTools, WorkflowCompletionError, WORKFLOW_FINAL_GUIDANCE, WORKFLOW_TOOLS_BLOCKED, type WorkflowCompletionContract } from './features/workflow/index.ts';

type Request = ModelRequest;
export type CreateMessage = (request: Request, onFirstToken?: () => void) => Promise<Anthropic.Message>;

export class AgentHarness {
  readonly messages: Anthropic.MessageParam[] = [];
  private running = false;
  private readonly taskProgress?: TaskProgress;
  get task(): TaskSnapshot | null { return this.taskProgress?.snapshot ?? null; }
  private readonly toolFactory: ToolFactory;

  private readonly options: {
    model: string;
    telemetryClock?: () => number;
    telemetryMetadata?: TelemetryMetadata;
    signal?: AbortSignal;
    initialMessages?: readonly Anthropic.MessageParam[];
    onHistoryChange?: (messages: readonly Anthropic.MessageParam[]) => Promise<void>;
    system?: string;
    validateXML?: boolean;
    createMessage: CreateMessage;
    tools: readonly AgentTool[];
    maxTaskMs?: number;
    maxTokens?: number;
    maxToolRounds?: number;
    maxSteps?: number;
    maxTaskTokens?: number;
    maxInputTokens?: number;
    maxToolCallsPerResponse?: number;
    task?: TaskDefinition | false;
    onTaskStateChange?: (task: TaskSnapshot) => void;
    workflow?: WorkflowCompletionContract;
    onText?: (text: string) => void;
    features?: readonly HarnessFeature[];
  };

  constructor(options: AgentHarness['options']) {
    this.options = options;
    if (options.workflow !== undefined && (!options.workflow || typeof options.workflow.verify !== 'function')) throw new Error('workflow.verify must be a function');
    this.messages.push(...structuredClone(options.initialMessages ?? []));
    this.toolFactory = new ToolFactory([...options.tools, ...(options.features ?? []).flatMap(feature => feature.tools ?? [])]);
    if (options.task !== undefined && options.task !== false) {
      this.taskProgress = new TaskProgress(options.task, snapshot => {
        try { options.onTaskStateChange?.(snapshot); } catch { /* Observers cannot change execution policy. */ }
      });
      this.taskProgress.registerTools(this.toolFactory.commands);
    }
    budget(options); // Validate task limits before accepting a prompt.
    if (options.maxTaskMs !== undefined && (!Number.isSafeInteger(options.maxTaskMs) || options.maxTaskMs < 1 || options.maxTaskMs > 2147483647)) throw new Error('maxTaskMs must be an integer between 1 and 2147483647');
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
    const controller = new AbortController();
    const inherited = [this.options.signal, cancellationSignal()].filter((value): value is AbortSignal => value !== undefined);
    const signal = AbortSignal.any([...inherited, controller.signal]);
    const timer = this.options.maxTaskMs === undefined ? undefined : setTimeout(() => {
      controller.abort(taskBudget.pause(`task deadline reached (${this.options.maxTaskMs}ms); inspect retained results before continuing`));
    }, this.options.maxTaskMs);
    try {
      return await withCancellation(signal, () => withTelemetry(this.options.features ?? [], this.options.telemetryClock, () => this.runTurn(prompt, taskBudget, signal, parentBudget)));
    } finally {
      clearTimeout(timer);
    }
  }

  private async runTurn(prompt: string, taskBudget: TaskBudget, signal: AbortSignal, parentBudget?: TaskBudget): Promise<Anthropic.Message> {
    this.running = true;
    const start = this.messages.length;
    let hasCompletedStep = false;
    let toolRounds = 0;
    let finalAnswerOnly = false;
    if (this.options.telemetryMetadata) telemetry('configuration', { configuration: this.options.telemetryMetadata });
    const checkpoint = () => traceSpan('checkpoint', {}, async () => { await this.options.onHistoryChange?.(this.messages); });
    let attempt = 0;
    const maxRounds = this.options.maxToolRounds ?? 10;
    const reuseReads = (messages: Anthropic.MessageParam[]) => {
      const isReadOnly = (name: string) => this.toolFactory.find(name)?.permission === 'read';
      return literalFileReads(deduplicateFileReads(messages, isReadOnly), isReadOnly);
    };
    const sendModel: CreateMessage = async request => {
      request = this.taskProgress?.filterTools(request) ?? request;
      if (finalAnswerOnly) request = withoutWorkflowTools(request);
      const batchLimit = this.options.maxToolCallsPerResponse;
      const guidance = batchLimit === undefined
        ? 'Tool calls per response: no batch cap. Batch already-known independent operations; execution remains sequential.'
        : `Tool calls per response: at most ${batchLimit}. Request no more than ${batchLimit} tool calls in one response. Wait for those results before requesting remaining operations; excess calls will not execute.`;
      request = { ...request, messages: reuseReads(request.messages), system: Array.isArray(request.system)
        ? [...request.system, { type: 'text', text: guidance }]
        : [request.system, guidance].filter(Boolean).join('\n\n') };
      signal.throwIfAborted();
      if (estimateTokens(request) > (this.options.maxInputTokens ?? Infinity)) throw new ContextPausedError('The final request exceeds the configured input allowance. Narrow the task/tool groups or increase CONTEXT_WINDOW.');
      if (this.options.validateXML) await validateXMLRequest(request);
      const parentReason = parentBudget?.pauseReason();
      if (parentReason) throw parentBudget!.pause(parentReason);
      taskBudget.beforeModelCall();
      parentBudget?.beforeModelCall();
      let first = true;
      let currentSpan: TraceSpanControl | undefined;
      const onFirstToken = () => {
        if (!first || signal.aborted) return;
        first = false;
        if (currentSpan) {
          const firstTokenMs = currentSpan.elapsed();
          currentSpan.set({ firstTokenMs }); currentSpan.emit('first_token', { firstTokenMs });
        }
        for (const feature of this.options.features ?? []) feature.onModelFirstToken?.();
      };
      let response: Anthropic.Message;
      try {
        for (const feature of this.options.features ?? []) await feature.onModelStart?.(request);
        signal.throwIfAborted();
        request = this.taskProgress?.filterTools(request) ?? request;
        if (finalAnswerOnly) request = withoutWorkflowTools(request);
        const outputLimit = this.options.maxInputTokens === undefined ? request.max_tokens : Math.min(request.max_tokens, this.options.maxTokens ?? 16000);
        const actual = { ...request, max_tokens: Math.min(outputLimit, taskBudget.remainingTokens, parentBudget?.remainingTokens ?? Infinity) };
        response = await traceSpan('model', () => ({ model: actual.model, requestKind: requestKind(finalAnswerOnly), attempt,
          estimatedInputTokens: estimateTokens(actual), maxOutputTokens: actual.max_tokens, messages: actual.messages.length,
          tools: actual.tools?.length ?? 0, usage: null, firstTokenMs: null, stopReason: null }), async span => {
          currentSpan = span;
          const value = await abortable(this.options.createMessage(actual, onFirstToken), signal);
          span.set({ usage: telemetryUsage(value.usage), stopReason: telemetryStop(value.stop_reason) });
          return value;
        });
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
    const callModel: CreateMessage = request => {
      attempt = 0;
      return recoverToolCall(finalAnswerOnly ? withoutWorkflowTools(request) : request, sendModel, async (attempt, maxRetries) => {
      attemptCounter(attempt);
      for (const feature of this.options.features ?? []) await feature.onModelRetry?.(attempt, maxRetries);
    });
    };
    const attemptCounter = (value: number) => { attempt = value; telemetry('retry', { attempt: value }); };
    this.messages.push({ role: 'user', content: prompt });
    this.taskProgress?.start(prompt);
    try {
      for (const feature of this.options.features ?? []) await feature.onTurnStart?.(prompt, this.messages);
      await checkpoint();
      const checkCompletion = async () => {
        const ready = this.options.workflow ? await verifyWorkflow(this.options.workflow, { prompt, messages: this.messages, turnStart: start, signal }) : false;
        if (ready) this.taskProgress?.trustedReady();
        return ready;
      };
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
        request = this.taskProgress?.project(request) ?? request;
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
        if (newlyCompacted && projectedTokens < originalContextTokens) {
          for (const feature of this.options.features ?? []) {
            await feature.onContextCompacted?.({ tokens: projectedTokens, steps: taskBudget.steps, toolRounds });
          }
          request = { ...request, max_tokens: Math.min(this.options.maxTokens ?? 16000, taskBudget.remainingTokens) };
        }
        if (finalAnswerOnly) request = withoutWorkflowTools(request);
        const response = await callModel(request);
        this.messages.push({ role: 'assistant', content: response.content });
        if (response.content.length > 0) hasCompletedStep = true;
        await checkpoint();
        const calls = response.content.filter(block => block.type === 'tool_use');
        const emit = async (content: Anthropic.Message['content']) => {
          for (const block of content) if (block.type === 'text') {
            this.options.onText?.(block.text);
            for (const feature of this.options.features ?? []) await feature.onText?.(block.text);
          }
        };
        if (calls.length || !this.taskProgress) await emit(response.content);
        if (calls.length > 0) toolRounds++;
        const contextFull = String(response.stop_reason) === 'model_context_window_exceeded';
        const pauseReason = parentBudget?.pauseReason() ?? taskBudget.pauseReason() ?? (contextFull ? 'Model context window exceeded' : undefined);
        if (calls.length === 0) {
          signal.throwIfAborted();
          if (contextFull) throw new ContextPausedError();
          if (parentBudget?.remainingTokens === 0) throw parentBudget.pause(pauseReason!);
          if (taskBudget.remainingTokens === 0) throw taskBudget.pause(pauseReason!);
          if (response.stop_reason === 'tool_use') throw new Error('Model requested tools without tool calls');
          if (response.stop_reason === 'max_tokens') throw new Error('Model response exceeded max_tokens');
          if (this.options.workflow && (!finalAnswerOnly || response.stop_reason !== 'end_turn'
            || !response.content.some(block => block.type === 'text' && block.text.trim()))) throw new WorkflowCompletionError('incomplete');
          const task = this.taskProgress?.finish();
          const final = task?.state === 'blocked' ? { ...response, content: [{ type: 'text' as const, text: formatTaskReport(task), citations: null }] } : response;
          if (this.taskProgress) await emit(final.content);
          return final;
        }
        let resultMessage: Anthropic.MessageParam | undefined;
        let successfulBatch = true;
        let observed = 0;
        await runTools(response.content, {
          tools: this.toolFactory,
          signal,
          features: [...(this.options.features ?? []), { name: 'task-state', onToolStart: call => { this.taskProgress?.begin(call, this.toolFactory.find(call.name)); } }],
          scopeReason: call => this.taskProgress?.scopeReason(call, this.toolFactory.find(call.name)),
          executionAllowed: !pauseReason && !finalAnswerOnly,
          blockedReason: finalAnswerOnly ? WORKFLOW_TOOLS_BLOCKED : pauseReason,
          context: { budget: parentBudget ?? taskBudget },
          maxToolCalls: this.options.maxToolCallsPerResponse,
          onResults: async results => {
            for (; observed < results.length; observed++) {
              const call = calls[observed];
              this.taskProgress?.observe(call, results[observed], this.toolFactory.find(call.name));
            }
            successfulBatch = results.every(result => !result.is_error);
            if (!resultMessage) {
              resultMessage = { role: 'user', content: [...results] };
              this.messages.push(resultMessage);
            } else resultMessage.content = [...results];
            await checkpoint();
          },
        });
        // One grouped user message is checkpointed after every result and completed before inference.
        signal.throwIfAborted();
        if (finalAnswerOnly) throw new WorkflowCompletionError('unexpected-tools');
        if (contextFull) throw new ContextPausedError();
        const featurePause = (this.options.features ?? []).map(feature => feature.pauseReason?.()).find(Boolean);
        if (featurePause) throw taskBudget.pause(featurePause);
        const afterToolsReason = parentBudget?.pauseReason() ?? taskBudget.pauseReason() ?? pauseReason;
        if (afterToolsReason) throw (parentBudget ?? taskBudget).pause(afterToolsReason);
        if (toolRounds >= maxRounds) throw taskBudget.pause(`tool round limit reached (${maxRounds})`);
        if (successfulBatch) finalAnswerOnly = await checkCompletion();
      }
    } catch (error) {
      this.taskProgress?.fail(error, signal);
      // Completed steps are checkpoints, including when a later request fails.
      // Before any complete response, ordinary failures can still discard the prompt.
      if (!hasCompletedStep && !signal.aborted && !(error instanceof BudgetPausedError) && !(error instanceof ContextPausedError) && !(error instanceof ModelToolCallError) && !(error instanceof WorkflowCompletionError)) this.messages.splice(start);
      throw error;
    } finally {
      this.running = false;
      await checkpoint();
    }
  }
}
