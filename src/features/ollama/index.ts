import { z } from 'zod';

export const modelNameSchema = z.string().min(1).regex(/^[^\s\p{Cc}\p{Cf}]+$/u, 'Model must be a nonempty name without whitespace or control characters');
export interface LocalModel { name: string; size?: number }

export function localOllamaURL(baseURL: string): URL {
  const base = new URL(baseURL);
  if (!['http:', 'https:'].includes(base.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
    || base.username || base.password) throw new Error('Ollama must use a local loopback HTTP(S) endpoint');
  return base;
}

export async function listOllamaModels(baseURL: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<LocalModel[]> {
  const base = localOllamaURL(baseURL);
  let response: Response;
  try { response = await fetcher(new URL('/api/tags', base), { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000), redirect: 'error' }); }
  catch {
    signal?.throwIfAborted();
    throw new Error(`Ollama is unavailable at ${base.origin}. Start Ollama before running the agent.`);
  }
  if (!response.ok) throw new Error(`Ollama model check failed with HTTP ${response.status} at ${base.origin}`);
  let data: { models?: { name?: unknown; model?: unknown; size?: unknown }[] };
  try { data = await response.json(); }
  catch { throw new Error('Ollama returned an invalid model list'); }
  if (!Array.isArray(data.models)) throw new Error('Ollama returned an invalid model list');
  const models = new Map<string, LocalModel>();
  for (const entry of data.models) {
    const name = modelNameSchema.safeParse(entry?.name ?? entry?.model);
    if (!name.success) throw new Error('Ollama returned an invalid model list');
    models.set(name.data, { name: name.data, ...(typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size >= 0 ? { size: entry.size } : {}) });
  }
  return [...models.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const normalizeModelName = (name: string): string => name.split('/').at(-1)!.includes(':') ? name : `${name}:latest`;

export async function verifyOllama(baseURL: string, model: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<void> {
  const models = await listOllamaModels(baseURL, fetcher, signal);
  if (!models.some(item => normalizeModelName(item.name) === normalizeModelName(model))) {
    throw new Error(`Local Ollama model "${model}" is not installed. Install it with ollama pull before starting the agent.`);
  }
}
