import { AsyncLocalStorage } from 'node:async_hooks';

const execution = new AsyncLocalStorage<AbortSignal>();

/** Carry one agent's cancellation into nested phases and subprocess helpers. */
export function withCancellation<T>(signal: AbortSignal | undefined, operation: () => T): T {
  return signal ? execution.run(signal, operation) : operation();
}

export function cancellationSignal(): AbortSignal | undefined {
  return execution.getStore();
}
