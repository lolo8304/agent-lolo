import type Anthropic from '@anthropic-ai/sdk';
import { cost } from '../context/usage.ts';

export const MAX_STEPS = 25;
export const MAX_TOKENS = 300_000;

export interface BudgetOptions {
  maxSteps?: number;
  maxTaskTokens?: number;
}

export class BudgetPausedError extends Error {
  readonly steps: number;
  readonly tokens: number;

  constructor(reason: string, steps: number, tokens: number) {
    super(`Agent paused: ${reason} (${steps} model calls, ${tokens} input/output tokens). Send a new prompt to continue with a fresh task budget.`);
    this.name = 'BudgetPausedError';
    this.steps = steps;
    this.tokens = tokens;
  }
}

/** One budget per user task; every model request and reported usage counts. */
export function budget(options: BudgetOptions = {}) {
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  const maxTaskTokens = options.maxTaskTokens ?? MAX_TOKENS;
  for (const [name, value] of Object.entries({ maxSteps, maxTaskTokens })) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive safe integer`);
  }
  let steps = 0;
  let tokens = 0;
  return {
    get steps() { return steps; },
    get tokens() { return tokens; },
    get remainingTokens() { return Math.max(0, maxTaskTokens - tokens); },
    pauseReason(): string | undefined {
      if (tokens >= maxTaskTokens) return `task token limit reached (${maxTaskTokens})`;
      if (steps >= maxSteps) return `model step limit reached (${maxSteps})`;
      return undefined;
    },
    beforeModelCall(_compacting = false) {
      const reason = this.pauseReason();
      if (reason) throw this.pause(reason);
      steps++;
    },
    resetAfterCompaction(contextTokens: number) {
      if (!Number.isSafeInteger(contextTokens) || contextTokens < 0) throw new Error('Invalid compressed context token count');
      // Compatibility hook: shrinking context never refunds cumulative task effort.
    },
    recordUsage(usage: Anthropic.Usage | undefined) {
      // SDK responses contain usage; undefined supports injected test transports.
      if (!usage) return;
      tokens += cost(usage).tokens;
    },
    pause(reason: string) { return new BudgetPausedError(reason, steps, tokens); },
  };
}

export type TaskBudget = ReturnType<typeof budget>;
