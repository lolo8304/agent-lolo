import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../../../src/agent.ts';
import { summarizeTelemetry, formatTelemetryReport, parseTelemetry } from '../../../src/features/telemetry/report.ts';
import type { TelemetryEvent } from '../../../src/features/telemetry/schema.ts';
import type Anthropic from '@anthropic-ai/sdk';

const response = (content: unknown[], input: number, output: number) => ({ content, usage: { input_tokens: input, output_tokens: output }, stop_reason: 'end_turn' } as Anthropic.Message);

test('reports do not count phase model time or token usage twice inside delegation', async () => {
  const events: TelemetryEvent[] = []; let time = 0, calls = 0;
  const agent = new Agent({ model: 'test', tools: [], phases: true, skills: false, contextStrategy: 'none', telemetryClock: () => time,
    features: [{ name: 'guidance:agent.md', authorizeTool: async () => true }, { name: 'trace', onTelemetry(event) { events.push(event); } }],
    createMessage: async request => {
      if (String(request.system).includes('You are doing one phase')) { time += 30; return response([{ type: 'text', text: 'worker' }], 4, 1); }
      time += 10;
      return ++calls === 1 ? response([{ type: 'tool_use', id: 'phase', name: 'run_phase', input: { name: 'phase', brief: 'work' } }], 2, 1) : response([{ type: 'text', text: 'done' }], 2, 1);
    },
  });
  await agent.runAgent('delegate');
  const report = summarizeTelemetry(events);
  assert.equal(report.wallMs, 50);
  assert.equal(report.time.model, 50);
  assert.equal(report.time.tool, 0);
  assert.equal(report.inputTokens, 8);
  assert.equal(report.outputTokens, 3);
  assert.equal(report.requests.length, 3);
  assert.equal(report.missingUsage, 0);
  assert.equal(report.configuration?.settings?.phases, true);
});

test('missing metrics, old sessions and interrupted records are explicit instead of fabricated zeros', () => {
  const old = summarizeTelemetry([]);
  assert.match(formatTelemetryReport(old), /unavailable/i);
  const parsed = parseTelemetry('{"version":999}\n{"version":1');
  assert.equal(parsed.invalidRecords, 2);
  assert.deepEqual(parsed.events, []);
});

test('confirmed prompt waits are separated from active task time without duplicating approval spans', async () => {
  const { AgentHarness } = await import('../../../src/harness.ts');
  const { createGuardRailsFeature } = await import('../../../src/features/guard-rails/index.ts');
  const { defineTool } = await import('../../../src/tools.ts'); const { z } = await import('zod');
  let time = 0, calls = 0; const events: TelemetryEvent[] = [];
  const tool = defineTool({ name: 'fixture', schema: z.object({}), description: 'fixture', run() { time += 5; return 'done'; } });
  const harness = new AgentHarness({ model: 'test', tools: [tool], telemetryClock: () => time,
    features: [createGuardRailsFeature({ mode: 'strict', confirm: async () => { time += 7; return 'once'; } }), { name: 'trace', onTelemetry(event) { events.push(event); } }],
    createMessage: async () => { time += 10; return ++calls === 1 ? response([{ type: 'tool_use', id: 'one', name: 'fixture', input: {} }], 1, 1) : response([{ type: 'text', text: 'done' }], 1, 1); },
  });
  await harness.run('task'); const report = summarizeTelemetry(events);
  assert.equal(report.wallMs, 32); assert.equal(report.time.approval, 7);
  assert.equal(report.promptWaitMs, 7); assert.equal(report.activeMs, 25);
});
