import { toolOutcome } from './features/progress/evidence.ts';
import { traceSpan } from './features/telemetry/index.ts';
import { abortable } from './features/cancellation/index.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { requiresDeleteConfirmation, withDeletionApproval } from './features/guard-rails/deletion.ts';
import { inspectFileAccess, withFileAccess } from './features/file-access/index.ts';
import type { ToolCall } from './features/feature.ts';
import type { HarnessFeature } from './features/feature.ts';
import type { ToolExecutionContext } from './tools/command.ts';
import { runTool, ToolFactory, type AgentTool } from './tools.ts';

export interface RunToolsOptions {
  tools: readonly AgentTool[] | ToolFactory;
  signal?: AbortSignal;
  features?: readonly HarnessFeature[];
  executionAllowed?: boolean;
  blockedReason?: string;
  scopeReason?(call: ToolCall): string | undefined;
  context?: ToolExecutionContext;
  maxToolCalls?: number;
  /** Persist the completed prefix before starting the next sequential tool. */
  onResults?(results: readonly Anthropic.ToolResultBlockParam[]): Promise<void>;
}

/** Every tool_use gets one result, in order; other content is ignored. */
export async function runTools(
  content: readonly Anthropic.ContentBlock[],
  options: RunToolsOptions,
): Promise<Anthropic.ToolResultBlockParam[]> {
  const factory = options.tools instanceof ToolFactory ? options.tools : new ToolFactory(options.tools);
  const features = options.features ?? [];
  const results: Anthropic.ToolResultBlockParam[] = [];
  if (options.maxToolCalls !== undefined && (!Number.isSafeInteger(options.maxToolCalls) || options.maxToolCalls < 1)) throw new Error('maxToolCalls must be a positive safe integer');
  // Sequential execution preserves file and shell side-effect ordering.
  for (const call of content) {
    if (call.type !== 'tool_use') continue;
    const failure = (message: string): Anthropic.ToolResultBlockParam => ({
      type: 'tool_result', tool_use_id: call.id, content: message, is_error: true,
    });
    const exhausted = options.context?.budget.pauseReason();
    const stopped = features.map(feature => feature.pauseReason?.()).find(Boolean);
    if (options.signal?.aborted) {
      results.push(failure('Agent interrupted before tool execution.'));
      await options.onResults?.(results);
      continue;
    }
    if (options.executionAllowed === false || exhausted || stopped || results.length >= (options.maxToolCalls ?? Infinity)) {
      results.push(failure(exhausted ?? stopped ?? options.blockedReason ?? (options.executionAllowed === false ? 'Tool round limit reached' : 'Tool batch limit reached before tool execution. Inspect previous results and request the next operation separately.')));
      await options.onResults?.(results);
      continue;
    }
    const scopeReason = options.scopeReason?.(call);
    if (scopeReason) {
      results.push(failure(scopeReason));
      await options.onResults?.(results);
      continue;
    }
    let result: Anthropic.ToolResultBlockParam;
    try {
      const inspected: ToolCall = { ...call, fileAccess: await inspectFileAccess(call.input, call.name) };
      const fileGuards = features.filter(feature => feature.authorizeFile);
      const approvedFiles = new Set<string>();
      let allowed = !requiresDeleteConfirmation(inspected, factory.find(call.name)) || features.some(feature => feature.name === 'guard-rails');
      for (const feature of features) {
        if (feature.authorizeTool && !await traceSpan('approval', { tool: call.name, approvalKind: 'policy' }, () => abortable(Promise.resolve(feature.authorizeTool!(inspected, factory.find(call.name))), options.signal))) {
          allowed = false;
          break;
        }
      }
      if (allowed) {
        options.signal?.throwIfAborted();
        for (const feature of features) await feature.onToolStart?.(call);
        if (fileGuards.length && fileGuards.every(feature => feature.authorizeTool)) {
          for (const access of inspected.fileAccess ?? []) approvedFiles.add(`${access.path}:${access.reason}`);
        }
        result = await withFileAccess(async access => {
          options.signal?.throwIfAborted();
          const key = `${access.path}:${access.reason}`;
          if (approvedFiles.has(key)) return true;
          if (!fileGuards.length) return process.env.GUARD_RAILS === 'off';
          for (const feature of fileGuards) if (!await traceSpan('approval', { tool: call.name, approvalKind: 'policy' }, () => abortable(Promise.resolve(feature.authorizeFile!(access, inspected)), options.signal))) return false;
          approvedFiles.add(key);
          return true;
        }, () => withDeletionApproval(requiresDeleteConfirmation(inspected, factory.find(call.name)), () => { options.signal?.throwIfAborted(); return traceSpan('tool', { tool: call.name }, async span => { const result = await runTool(call, factory, options.context); span.set({ result: toolOutcome(result) }); return result; }); }));
      } else {
        result = failure('Tool execution denied by guard rails. Do not retry without user permission.');
      }
    } catch (error) {
      // A failed authorization/start hook must not execute the tool or stop the batch.
      result = failure(error instanceof Error ? error.message : String(error));
    }
    try {
      // Fit before storage/logging: large results never enter conversation context.
      for (const feature of features) result = await feature.transformToolResult?.(result) ?? result;
      for (const feature of features) await feature.onToolEnd?.(call, result);
    } catch (error) {
      // The tool may already have run. Report the hook failure without retrying it.
      result = failure(`Tool completion hook failed (tool may already have executed): ${error instanceof Error ? error.message : String(error)}`);
    }
    results.push(result);
    await options.onResults?.(results);
  }
  return results;
}
