/** Keep the transcript when the local model fills its configured context window. */
export class ContextPausedError extends Error {
  constructor() {
    super('Agent paused: Ollama model context window exceeded. History retained. Use own context with a lower COMPACT_AT, or increase the model context window before continuing.');
    this.name = 'ContextPausedError';
  }
}
