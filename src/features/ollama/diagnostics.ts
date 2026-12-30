import type { HarnessFeature } from '../feature.ts';
import { estimateTokens } from '../context/index.ts';
import { localOllamaURL, normalizeModelName } from './index.ts';

/** Optional observation only: failures never block or fail an actual model request. */
export async function modelIsLoaded(baseURL: string, model: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<boolean | undefined> {
  try {
    const response = await fetcher(new URL('/api/ps', localOllamaURL(baseURL)), {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(750)]) : AbortSignal.timeout(750), redirect: 'error',
    });
    if (!response.ok) return undefined;
    const data = await response.json() as { models?: { name?: unknown; model?: unknown }[] };
    if (!Array.isArray(data.models)) return undefined;
    const names = data.models.map(entry => entry?.name ?? entry?.model);
    if (!names.every(name => typeof name === 'string')) return undefined;
    return names.some(name => normalizeModelName(name as string) === normalizeModelName(model));
  } catch { return undefined; }
}

export function createOllamaDiagnostics(options: {
  baseURL: string;
  verbosity: () => number;
  streaming: boolean;
  preloadPending?: (model: string) => boolean;
  write: (message: string) => void;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  now?: () => number;
}, seen = new Set<string>()): HarnessFeature {
  const now = options.now ?? (() => performance.now());
  let active: { model: string; started: number; controller: AbortController } | undefined;
  return {
    name: 'ollama-diagnostics',
    fork: () => createOllamaDiagnostics(options, seen),
    onModelStart(request) {
      if (!request) return;
      const first = !seen.has(request.model);
      seen.add(request.model);
      if (!first || options.verbosity() < 1) return;
      const current = active = { model: request.model, started: now(), controller: new AbortController() };
      options.write(`request> First request for ${request.model}; approximately ${estimateTokens(request)} prompt tokens (system, tools and history).`);
      if (options.preloadPending?.(request.model)) options.write('request> Waiting for the background model preload before sending this question.');
      if (!options.streaming) options.write('request> Regular mode waits for the entire answer. Use --streaming for earlier first-token feedback.');
      const signal = options.signal ? AbortSignal.any([options.signal, current.controller.signal]) : current.controller.signal;
      // Probe concurrently: do not add an extra round trip to model latency.
      void modelIsLoaded(options.baseURL, request.model, options.fetcher, signal).then(loaded => {
        if (active !== current || signal.aborted || options.verbosity() < 1) return;
        options.write(loaded === false
          ? `request> Ollama reports ${request.model} is not loaded. The first request may need to load model weights and initialize compute.`
          : loaded === true
            ? 'request> Ollama reports the model is already loaded. Prompt processing and generation can still take time; exact server timing is unavailable here.'
            : 'request> Ollama load status is unavailable; the cause of any delay cannot be confirmed.');
      });
    },
    onModelFirstToken() {
      if (active && options.verbosity() >= 1 && !options.signal?.aborted) options.write(`request> First generated token after ${((now() - active.started) / 1000).toFixed(2)}s.`);
    },
    onModelEnd() {
      if (!active) return;
      const elapsed = (now() - active.started) / 1000;
      active.controller.abort();
      active = undefined;
      if (options.verbosity() >= 1 && !options.signal?.aborted) options.write(`request> First request ended after ${elapsed.toFixed(2)}s.`);
    },
  };
}
