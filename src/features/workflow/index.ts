import type Anthropic from '@anthropic-ai/sdk';
import type { ModelRequest } from '../feature.ts';

export interface WorkflowCompletionContext {
  readonly prompt: string;
  /** An independent snapshot of the retained transcript, never a compacted projection. */
  readonly messages: readonly Anthropic.MessageParam[];
  /** Index of this manual turn's user message in messages. */
  readonly turnStart: number;
  readonly signal?: AbortSignal;
}

/** Trusted application code only; repository/model text cannot configure this contract. */
export interface WorkflowCompletionContract {
  verify(context: WorkflowCompletionContext): boolean | Promise<boolean>;
}

export const WORKFLOW_FINAL_GUIDANCE = 'The configured workflow completion checks have verified the required work from actual results. Give the requested final answer directly using those results. No further tools are available for this turn.';
export const WORKFLOW_TOOLS_BLOCKED = 'Workflow is complete; further tool execution is blocked during the final answer.';

export class WorkflowCompletionError extends Error {
  constructor(reason: 'check-failed' | 'unexpected-tools' | 'incomplete') {
    const messages = {
      'check-failed': 'workflow completion check failed; history retained and no completion was accepted.',
      'unexpected-tools': 'workflow final answer requested additional tools; all calls were blocked and recorded.',
      incomplete: 'workflow is incomplete or its final response did not finish; history retained.',
    };
    super(`Agent paused: ${messages[reason]}`);
    this.name = 'WorkflowCompletionError';
  }
}

/** Remove model-facing tool controls; execution enforcement remains in the harness. */
export function withoutWorkflowTools(request: ModelRequest): ModelRequest {
  const { tools: _tools, tool_choice: _choice, ...rest } = request;
  return rest;
}

export async function verifyWorkflow(contract: WorkflowCompletionContract, context: WorkflowCompletionContext): Promise<boolean> {
  context.signal?.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const cancelled = context.signal ? new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(context.signal!.reason);
    context.signal!.addEventListener('abort', onAbort, { once: true });
  }) : undefined;
  try {
    const pending = new Set<string>();
    for (const message of context.messages) {
      if (!Array.isArray(message.content)) continue;
      for (const block of message.content) {
        if (message.role === 'assistant' && block.type === 'tool_use') pending.add(block.id);
        if (message.role === 'user' && block.type === 'tool_result') pending.delete(block.tool_use_id);
      }
    }
    if (pending.size) return false;
    const verification = Promise.resolve().then(() => {
      context.signal?.throwIfAborted();
      return contract.verify({ ...context, messages: structuredClone(context.messages) });
    });
    const result = await (cancelled ? Promise.race([verification, cancelled]) : verification);
    context.signal?.throwIfAborted();
    if (typeof result !== 'boolean') throw new WorkflowCompletionError('check-failed');
    return result;
  } catch {
    context.signal?.throwIfAborted();
    throw new WorkflowCompletionError('check-failed');
  } finally {
    if (onAbort) context.signal!.removeEventListener('abort', onAbort);
  }
}
