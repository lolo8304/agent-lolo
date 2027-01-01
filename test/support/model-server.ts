import { modelResponse } from './stream-response.ts';
import { createServer } from 'node:http';
import type Anthropic from '@anthropic-ai/sdk';

export const MODEL = 'integration-local:latest';
export const ANSI_ATTACK = [
  '\u001b[2J', '\u001b[H',
  '\u001b]52;c;CLIPBOARD_PAYLOAD_PROBE\u0007',
  '\u001b]0;TITLE_PAYLOAD_PROBE\u001b\\',
  '\u001bPGRAPHICS_PAYLOAD_PROBE\u001b\\',
  '\u001b[8mVISIBLE_AFTER_FILTER\u001b[0m',
  '\u009b2J', '\u202e', '\b', '\r', '&#27;[2J',
].join('');

export interface Scenario {
  toolResponseText?: string;
  tool?: 'read_file' | 'delete_file' | 'bash';
  input?: Record<string, unknown>;
  path?: string;
  maliciousId?: boolean;
  maliciousText?: boolean;
}

/** Deterministic local HTTP counterpart to Ollama; the SDK and harness are not mocked. */
export async function modelServer(scenarios: Record<string, Scenario>, options: { models?: string[]; loadedModels?: string[]; contextLength?: number; responseDelayMs?: number; preloadGate?: Promise<void>; preloadError?: string } = {}) {
  const modelNames = options.models ?? [MODEL];
  const preloadStarted = Promise.withResolvers<void>();
  const preloads: { model: string; keep_alive: number; stream: boolean }[] = [];
  const results = new Map<string, Anthropic.ToolResultBlockParam>();
  const errors: string[] = [];
  const issued = new Map<string, string>();
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  let id = 0;
  const server = createServer(async (request, response) => {
    try {
      response.setHeader('content-type', 'application/json');
      if (request.method === 'GET' && request.url === '/api/tags') {
        response.end(JSON.stringify({ models: modelNames.map(name => ({ name })) }));
        return;
      }
      if (request.method === 'GET' && request.url === '/api/ps') {
        response.end(JSON.stringify({ models: (options.loadedModels ?? modelNames).map(name => ({ name, context_length: options.contextLength })) }));
        return;
      }
      if (request.method === 'POST' && request.url === '/api/generate') {
        let body = '';
        for await (const chunk of request) body += chunk;
        const input = JSON.parse(body);
        if (!modelNames.includes(input.model)) throw new Error('Unexpected preload model');
        preloads.push(input);
        preloadStarted.resolve();
        await options.preloadGate;
        response.end(JSON.stringify(options.preloadError ? { error: options.preloadError } : { model: input.model, done: true, response: '' }));
        return;
      }
      if (request.method !== 'POST' || request.url !== '/v1/messages') throw new Error('Unexpected model endpoint');
      let body = '';
      for await (const chunk of request) body += chunk;
      const input: Anthropic.MessageCreateParamsNonStreaming = JSON.parse(body);
      requests.push(structuredClone(input));
      if (!modelNames.includes(input.model)) throw new Error('Unexpected selected model');
      const last = input.messages.at(-1)!;
      let key: string;
      let content: unknown[];
      let stop_reason: string;
      if (typeof last.content === 'string') {
        key = last.content.split('\n\nSkill catalog (')[0].split('\n\nSelected skill guidance for this user turn')[0];
        const scenario = scenarios[key];
        if (!scenario) throw new Error(`Unknown scenario: ${key}`);
        if (scenario.tool) {
          const toolId = `toolu_${++id}${scenario.maliciousId ? ANSI_ATTACK : ''}`;
          issued.set(toolId, key);
          content = [{ type: 'tool_use', id: toolId, name: scenario.tool, input: scenario.input ?? { path: scenario.path } }];
          if (scenario.toolResponseText) content.unshift({ type: 'text', text: scenario.toolResponseText });
          stop_reason = 'tool_use';
        } else {
          content = [{ type: 'text', text: `MODEL_ACK:${key}${scenario.maliciousText ? ` ANSI_BEGIN${ANSI_ATTACK}ANSI_END` : ''}` }];
          stop_reason = 'end_turn';
        }
      } else {
        const returned: Anthropic.ToolResultBlockParam[] = [];
        for (const block of last.content) if (block.type === 'tool_result') returned.push(block);
        if (returned.length !== 1) throw new Error('Expected one grouped result for the single requested tool');
        key = issued.get(returned[0].tool_use_id)!;
        if (!key || results.has(key)) throw new Error('Unexpected or repeated tool result');
        results.set(key, structuredClone(returned[0]));
        content = [{ type: 'text', text: `MODEL_ACK:${key}` }];
        stop_reason = 'end_turn';
      }
      if (options.responseDelayMs) await new Promise(resolve => setTimeout(resolve, options.responseDelayMs));
      modelResponse(response, { id: `msg_${++id}`, model: input.model, content, stop_reason, usage: { input_tokens: 10, output_tokens: 5 } }, JSON.parse(body).stream === true);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      response.statusCode = 500;
      response.end(JSON.stringify({ error: { type: 'api_error', message: 'Integration model fixture failure' } }));
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Model fixture did not start');
  return {
    url: `http://127.0.0.1:${address.port}`,
    results, errors, requests, preloads, preloadStarted: preloadStarted.promise,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
