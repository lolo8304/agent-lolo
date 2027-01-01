import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../../../src/agent.ts';
import type Anthropic from '@anthropic-ai/sdk';
import type { TelemetryEvent } from '../../../src/features/telemetry/schema.ts';
import { readSourceRevision } from '../../../src/features/telemetry/metadata.ts';

test('effective nonsecret settings and caller provenance are recorded without dumping environment variables', async () => {
  const events: TelemetryEvent[] = []; const previous = process.env.SYNTHETIC_TELEMETRY_SECRET;
  process.env.SYNTHETIC_TELEMETRY_SECRET = 'SECRET_VALUE';
  try {
    const agent = new Agent({ model: 'test', profile: 'standard', skills: false, phases: false, tools: [], maxSteps: 7, maxToolRounds: 3, maxTokens: 64,
      telemetryMetadata: { provenance: { model: 'cli' }, source: { revision: 'a'.repeat(40), dirty: true }, fixtureRevision: null },
      features: [{ name: 'guidance:agent.md' }, { name: 'trace', onTelemetry(event) { events.push(event); } }],
      createMessage: async () => ({ content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' } as Anthropic.Message),
    });
    await agent.runAgent('task');
    const config = events.find(event => event.type === 'configuration')!.data.configuration!;
    assert.equal(config.settings?.model, 'test'); assert.equal(config.settings?.maxSteps, 7);
    assert.equal(config.settings?.maxTokens, 64); assert.equal(config.provenance?.model, 'cli');
    assert.equal(config.source?.dirty, true);
    assert.doesNotMatch(JSON.stringify(events), /SECRET_VALUE|SYNTHETIC_TELEMETRY_SECRET/);
  } finally { if (previous === undefined) delete process.env.SYNTHETIC_TELEMETRY_SECRET; else process.env.SYNTHETIC_TELEMETRY_SECRET = previous; }
});

test('source revision reports only a validated hash/dirty flag and unavailable values on failure', async () => {
  const good = await readSourceRevision(async (_binary, args) => ({ stdout: args.includes('--show-toplevel') ? '/fixture\n' : args.includes('HEAD') ? 'b'.repeat(40) + '\n' : ' M SECRET_FILENAME\n', stderr: '', exitCode: 0 }), '/fixture');
  assert.deepEqual(good, { revision: 'b'.repeat(40), dirty: true });
  const missing = await readSourceRevision(async () => { throw new Error('SECRET_GIT_ERROR'); }, '/fixture');
  assert.deepEqual(missing, { revision: null, dirty: null });
  const outside = await readSourceRevision(async () => ({ stdout: '/ancestor', stderr: '', exitCode: 0 }), '/fixture');
  assert.deepEqual(outside, { revision: null, dirty: null });
});
