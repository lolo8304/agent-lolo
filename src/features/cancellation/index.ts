import { AsyncLocalStorage } from 'node:async_hooks';

const execution = new AsyncLocalStorage<AbortSignal>();

/** Carry one agent's cancellation into nested phases and subprocess helpers. */
export function withCancellation<T>(signal: AbortSignal | undefined, operation: () => T): T {
  const inherited = execution.getStore();
  const combined = signal && inherited && signal !== inherited ? AbortSignal.any([signal, inherited]) : signal ?? inherited;
  return combined ? execution.run(combined, operation) : operation();
}

export function cancellationSignal(): AbortSignal | undefined {
  return execution.getStore();
}

/** Stop waiting for an uncooperative transport; late results never enter history. */
export async function abortable<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try { return await Promise.race([pending, cancelled]); }
  finally { signal.removeEventListener('abort', onAbort); }
}
