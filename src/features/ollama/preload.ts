import { localOllamaURL, modelNameSchema } from './index.ts';

/** Empty generation warms the selected local model without creating conversation tokens. */
export async function preloadOllama(baseURL: string, model: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<void> {
  const base = localOllamaURL(baseURL);
  modelNameSchema.parse(model);
  let response: Response;
  try {
    response = await fetcher(new URL('/api/generate', base), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, keep_alive: -1, stream: false }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000),
      redirect: 'error',
    });
  } catch {
    signal?.throwIfAborted();
    throw new Error(`Ollama preload failed for ${model} at ${base.origin}`);
  }
  if (!response.ok) throw new Error(`Ollama preload failed for ${model}: HTTP ${response.status}`);
  let result: { done?: unknown; error?: unknown };
  try { result = await response.json(); }
  catch { throw new Error(`Ollama preload returned invalid JSON for ${model}`); }
  if (!result || result.done !== true || result.error) throw new Error(`Ollama could not preload ${model}${typeof result?.error === 'string' ? `: ${result.error}` : ''}`);
}
