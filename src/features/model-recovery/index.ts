import type { ModelCall, ModelRequest } from '../feature.ts';

const MAX_RETRIES = 2;
const CORRECTION = 'Generate a valid tool call using the native tool-call format with balanced function and parameter tags and all required named arguments. Your previous response could not be parsed by the server. Do not rerun completed tools; use their existing results in the conversation.';

export function isToolXMLParseError(error: unknown): boolean {
  if (!(error instanceof Error) || !('status' in error) || error.status !== 500) return false;
  const message = 'apiMessage' in error && typeof error.apiMessage === 'string' ? error.apiMessage : error.message;
  // Ollama currently supplies no stable machine-readable code for this parser failure.
  return /XML syntax error/i.test(message) && /function|parameter|tool/i.test(message);
}

export class ModelToolCallError extends Error {
  constructor(cause: Error) {
    super(`Agent paused: Ollama generated malformed tool-call XML after ${MAX_RETRIES + 1} attempts. History and completed tool results are retained. No tools from the failed response were executed. Try again or use another installed tool-capable model. Original error: ${cause.message}`, { cause });
    this.name = 'ModelToolCallError';
  }
}

/** Regenerate only a failed response. Never retry an executed tool or generic API error. */
export async function recoverToolCall(
  request: ModelRequest,
  send: ModelCall,
  onRetry: (attempt: number, maxRetries: number) => Promise<void> = async () => {},
) {
  let current = request;
  for (let attempt = 0; ; attempt++) {
    try {
      return await send(current);
    } catch (error) {
      if (!request.tools?.length || !isToolXMLParseError(error)) throw error;
      if (attempt === MAX_RETRIES) throw new ModelToolCallError(error as Error);
      await onRetry(attempt + 1, MAX_RETRIES);
      const system = typeof request.system === 'string'
        ? `${request.system}\n${CORRECTION}`
        : [...(request.system ?? []), { type: 'text' as const, text: CORRECTION }];
      current = { ...request, system, temperature: 0 };
    }
  }
}
