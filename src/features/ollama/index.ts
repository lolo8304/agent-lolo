export async function verifyOllama(baseURL: string, model: string, fetcher: typeof fetch = fetch): Promise<void> {
  const base = new URL(baseURL);
  if (!['http:', 'https:'].includes(base.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
    || base.username || base.password) throw new Error('Ollama must use a local loopback HTTP(S) endpoint');
  let response: Response;
  try { response = await fetcher(new URL('/api/tags', base), { signal: AbortSignal.timeout(5000), redirect: 'error' }); }
  catch { throw new Error(`Ollama is unavailable at ${base.origin}. Start Ollama before running the agent.`); }
  if (!response.ok) throw new Error(`Ollama model check failed with HTTP ${response.status} at ${base.origin}`);
  let data: { models?: { name?: string; model?: string }[] };
  try { data = await response.json(); }
  catch { throw new Error('Ollama returned an invalid model list'); }
  if (!Array.isArray(data.models)) throw new Error('Ollama returned an invalid model list');
  const normalize = (name: string) => name.split('/').at(-1)!.includes(':') ? name : `${name}:latest`;
  if (!data.models.some(item => normalize(item.name ?? item.model ?? '') === normalize(model))) {
    throw new Error(`Local Ollama model "${model}" is not installed. Install it with ollama pull before starting the agent.`);
  }
}
