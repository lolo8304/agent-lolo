import type { ServerResponse } from 'node:http';

/** Send actual Anthropic SSE so the SDK assembles text and tool input itself. */
export function streamResponse(response: ServerResponse, message: { id: string; model: string; content: unknown[]; stop_reason: string; usage: { input_tokens: number; output_tokens: number } }) {
  response.setHeader('content-type', 'text/event-stream');
  const send = (event: Record<string, unknown>) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  send({ type: 'message_start', message: { ...message, type: 'message', role: 'assistant', content: [], stop_reason: null, stop_sequence: null, usage: { ...message.usage, output_tokens: 0 } } });
  for (const [index, value] of message.content.entries()) {
    const block = value as { type: string; text?: string; id?: string; name?: string; input?: unknown };
    const tool = block.type === 'tool_use';
    send({ type: 'content_block_start', index, content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' } });
    send({ type: 'content_block_delta', index, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } });
    send({ type: 'content_block_stop', index });
  }
  send({ type: 'message_delta', delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: message.usage.output_tokens } });
  send({ type: 'message_stop' });
  response.end();
}

export function modelResponse(response: ServerResponse, message: Parameters<typeof streamResponse>[1], streaming: boolean): void {
  if (streaming) streamResponse(response, message);
  else {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ ...message, type: 'message', role: 'assistant', stop_sequence: null }));
  }
}
