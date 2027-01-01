import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { AgentHarness } from '../../../src/harness.ts';
import { defineTool } from '../../../src/tools.ts';
import type { HarnessFeature } from '../../../src/features/feature.ts';

// Event contract assertions intentionally inspect metadata, never conversation payloads.
type Event = { type: string; name?: string; spanId?: string; parentSpanId?: string | null; runId: string; scopeId: string; role: string; durationMs?: number; outcome?: string; data: Record<string, any> };
const response = (content: unknown[], usage?: unknown) => ({ content, stop_reason: 'end_turn', usage } as Anthropic.Message);

test('timing spans separate model, approval, tool and checkpoints while preserving real usage and history', async () => {
  let time = 0, requests = 0;
  const events: Event[] = [];
  const tool = defineTool({ name: 'fixture', description: 'fixture', schema: z.object({}), run() { time += 5; return 'SECRET_RESULT'; } });
  const feature = { name: 'telemetry-fixture', onTelemetry(event: Event) { events.push(event); }, authorizeTool: async () => { time += 7; return true; } } as HarnessFeature;
  const agent = new AgentHarness({ model: 'test', tools: [tool], features: [feature], telemetryClock: () => time,
    onHistoryChange: async () => { time += 2; },
    createMessage: async (_request, firstToken) => {
      time += 4; firstToken?.(); time += 6;
      return ++requests === 1
        ? response([{ type: 'tool_use', id: 'SECRET_CALL_ID', name: 'fixture', input: { secret: 'SECRET_ARGUMENT' } }], { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 1 })
        : response([{ type: 'text', text: 'SECRET_RESPONSE' }], { input_tokens: 4, output_tokens: 1 });
    },
  });
  await agent.run('SECRET_PROMPT');
  const ends = events.filter(event => event.type === 'span.end');
  assert.equal(ends.filter(event => event.name === 'model').length, 2);
  assert.deepEqual(ends.filter(event => event.name === 'model').map(event => event.durationMs), [10, 10]);
  assert.equal(ends.find(event => event.name === 'approval')?.durationMs, 7);
  assert.equal(ends.find(event => event.name === 'tool')?.durationMs, 5);
  assert.equal(ends.filter(event => event.name === 'checkpoint').reduce((sum, event) => sum + event.durationMs!, 0), 10);
  const model = ends.find(event => event.name === 'model')!;
  assert.equal(model.data.firstTokenMs, 4);
  assert.equal(events.filter(event => event.type === 'first_token').length, 2);
  assert.deepEqual(model.data.usage, { input: 10, output: 2, cacheRead: 3, cacheWrite: 1 });
  assert.equal(model.data.requestKind, 'ordinary');
  assert.ok(model.data.estimatedInputTokens > 0);
  assert.doesNotMatch(JSON.stringify(events), /SECRET_/);
  assert.match(JSON.stringify(agent.messages), /SECRET_PROMPT|SECRET_RESPONSE/);
});

test('failed XML attempts, retries and missing usage remain visible without raw error text', async () => {
  const events: Event[] = [];
  let requests = 0;
  const harness = new AgentHarness({ model: 'test', tools: [defineTool({ name: 'fixture', schema: z.object({}), description: 'fixture', run() {} })],
    features: [{ name: 'trace', onTelemetry(event: Event) { events.push(event); } } as HarnessFeature],
    createMessage: async () => {
      if (++requests === 1) throw Object.assign(new Error('SECRET_ERROR XML syntax error function parameter'), { status: 500 });
      return response([{ type: 'text', text: 'done' }]);
    },
  });
  await harness.run('task');
  const models = events.filter(event => event.name === 'model' && event.type === 'span.end');
  assert.equal(models.length, 2);
  assert.deepEqual(models.map(event => event.outcome), ['failed', 'succeeded']);
  assert.ok(models.every(event => event.data.usage === null));
  assert.ok(models.every(event => event.data.firstTokenMs === null));
  assert.equal(events.filter(event => event.type === 'retry').length, 1);
  assert.equal(models[1].data.attempt, 1);
  assert.doesNotMatch(JSON.stringify(events), /SECRET_ERROR/);
});

test('summary requests and actual compaction sizes are recorded independently', async () => {
  const { createContextFeature } = await import('../../../src/features/context/index.ts');
  const events: Event[] = [];
  const harness = new AgentHarness({ model: 'test', tools: [], features: [createContextFeature({ compactAt: 1 }),
    { name: 'trace', onTelemetry(event: Event) { events.push(event); } } as HarnessFeature],
    createMessage: async request => response([{ type: 'text', text: String(request.system).startsWith('Summarize') ? 'Remember ORCHID.' : 'done' }], { input_tokens: 10, output_tokens: 2 }),
  });
  await harness.run('ORCHID ' + 'x'.repeat(6000));
  await harness.run('second');
  await harness.run('third');
  const models = events.filter(event => event.name === 'model' && event.type === 'span.end');
  assert.equal(models.filter(event => event.data.requestKind === 'summary').length, 1);
  const compactions = events.filter(event => event.type === 'compaction');
  assert.equal(compactions.length, 1);
  assert.ok(compactions[0].data.beforeTokens > compactions[0].data.afterTokens);
});

test('telemetry observer failures never fail execution or replay a side effect', async () => {
  let calls = 0;
  const harness = new AgentHarness({ model: 'test', tools: [], features: [{ name: 'broken-observer', onTelemetry() { throw new Error('unavailable'); } } as HarnessFeature],
    createMessage: async () => { calls++; return response([{ type: 'text', text: 'done' }]); },
  });
  await harness.run('task');
  assert.equal(calls, 1);
});

test('explicit and model-selected skills record names, hashes and reasons without bodies or paths', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { join } = await import('node:path'); const { tmpdir } = await import('node:os');
  const { createSkillsFeature } = await import('../../../src/features/skills/index.ts');
  const root = await mkdtemp(join(tmpdir(), 'telemetry-skills-'));
  try {
    await mkdir(join(root, 'skills'));
    await writeFile(join(root, 'skills/skill-probe.md'), '---\ndescription: Fixture workflow\n---\nSECRET_SKILL_BODY');
    const events: Event[] = []; let requests = 0;
    const harness = new AgentHarness({ model: 'test', tools: [], features: [createSkillsFeature({ directory: root, authorize: async () => true }),
      { name: 'trace', onTelemetry(event: Event) { events.push(event); } } as HarnessFeature],
      createMessage: async () => ++requests === 2 ? response([{ type: 'tool_use', id: 'load', name: 'read_skill', input: { name: 'probe' } }]) : response([{ type: 'text', text: 'done' }]),
    });
    await harness.run('Use $probe'); await harness.run('choose the fixture workflow');
    assert.ok(events.some(event => event.type === 'span.end' && event.name === 'skills' && event.durationMs! >= 0));
    const skills = events.filter(event => event.type === 'skill');
    assert.deepEqual(skills.map(event => [event.data.skill, event.data.selection]), [['probe', 'explicit'], ['probe', 'model_selected']]);
    assert.match(skills[0].data.hash, /^[a-f0-9]{64}$/);
    assert.equal(skills[0].data.hash, skills[1].data.hash);
    assert.doesNotMatch(JSON.stringify(events), /SECRET_SKILL_BODY/);
    assert.ok(!JSON.stringify(events).includes(root));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('worker requests share the root run ID and correlate beneath delegation without reusing scope IDs', async () => {
  const { Agent } = await import('../../../src/agent.ts');
  const events: Event[] = []; let calls = 0, time = 0;
  const agent = new Agent({ model: 'test', tools: [], phases: true, skills: false, contextStrategy: 'none', telemetryClock: () => time,
    telemetryMetadata: { provenance: { maxSteps: 'environment', toolGroups: 'environment', phases: 'environment' } },
    features: [{ name: 'guidance:agent.md', authorizeTool: async () => true }, { name: 'trace', onTelemetry(event: Event) { events.push(event); } } as HarnessFeature],
    createMessage: async request => {
      if (String(request.system).includes('You are doing one phase')) { time += 30; return response([{ type: 'text', text: 'worker' }], { input_tokens: 4, output_tokens: 1 }); }
      time += 10;
      return ++calls === 1 ? response([{ type: 'tool_use', id: 'phase', name: 'run_phase', input: { name: 'SECRET_PHASE', brief: 'SECRET_BRIEF' } }], { input_tokens: 2, output_tokens: 1 }) : response([{ type: 'text', text: 'done' }], { input_tokens: 2, output_tokens: 1 });
    },
  });
  await agent.runAgent('delegate');
  const models = events.filter(event => event.type === 'span.end' && event.name === 'model');
  assert.equal(models.length, 3);
  assert.equal(new Set(events.map(event => event.runId)).size, 1);
  assert.equal(new Set(models.map(event => event.scopeId)).size, 2);
  const worker = events.find(event => event.type === 'span.start' && event.name === 'turn' && event.role === 'phase')!;
  const delegation = events.find(event => event.type === 'span.start' && event.name === 'tool' && event.data.tool === 'run_phase')!;
  assert.equal(worker.parentSpanId, delegation.spanId);
  const workerConfig = events.find(event => event.type === 'configuration' && event.role === 'phase')!;
  assert.equal(workerConfig.data.configuration.provenance.maxSteps, 'programmatic');
  assert.doesNotMatch(JSON.stringify(events), /SECRET_PHASE|SECRET_BRIEF/);
});

test('cancellation and budget stops retain safe reason codes and unavailable usage', async () => {
  const controller = new AbortController(); const events: Event[] = [];
  const harness = new AgentHarness({ model: 'test', tools: [], signal: controller.signal,
    features: [{ name: 'trace', onTelemetry(event: Event) { events.push(event); } } as HarnessFeature],
    createMessage: async () => { controller.abort(new Error('SECRET_ABORT')); throw controller.signal.reason; },
  });
  await assert.rejects(harness.run('task'), /SECRET_ABORT/);
  const failed = events.find(event => event.type === 'span.end' && event.name === 'model')!;
  assert.equal(failed.outcome, 'cancelled'); assert.equal(failed.data.usage, null);
  assert.doesNotMatch(JSON.stringify(events), /SECRET_ABORT/);
});


test('inactive telemetry does not construct expensive metadata and active traces evaluate it once', async () => {
  const { withTelemetry, traceSpan } = await import('../../../src/features/telemetry/index.ts');
  let computed = 0; const events: Event[] = [];
  const metadata = () => { computed++; return { estimatedInputTokens: 42 }; };
  assert.equal(await traceSpan('model', metadata, async () => 'done'), 'done');
  assert.equal(computed, 0);
  await withTelemetry([{ name: 'trace', onTelemetry(event: Event) { events.push(event); } } as HarnessFeature], () => 0,
    () => traceSpan('model', metadata, async () => 'done'));
  assert.equal(computed, 1);
  assert.equal(events.find(event => event.name === 'model')?.data.estimatedInputTokens, 42);
});
