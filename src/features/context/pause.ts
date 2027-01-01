/** Keep the transcript when the local model fills its configured context window. */
export class ContextPausedError extends Error {
  constructor(reason = 'Ollama model context window exceeded. Use own context with a lower COMPACT_AT, or increase the model context window before continuing.') {
    super(`Agent paused: ${reason} History retained.`);
    this.name = 'ContextPausedError';
  }
}
