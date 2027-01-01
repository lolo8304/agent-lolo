import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { mkdtemp, readFile, readdir, rm, stat, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../../../src/features/sessions/index.ts';
import { AgentHarness } from '../../../src/harness.ts';
import type { HarnessFeature } from '../../../src/features/feature.ts';
import type { TelemetryEvent } from '../../../src/features/telemetry/schema.ts';

const response = (text: string) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 2 } } as Anthropic.Message);

test('session telemetry is deferred, private, separate from the transcript and appended on resume', async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-telemetry-session-'));
  try {
    let session = await Session.open({ home, model: 'test' });
    const id = session.data.id;
    const make = () => new AgentHarness({ model: 'test', tools: [],
      onHistoryChange: messages => session.save(messages),
      features: [{ name: 'telemetry', onTelemetry(event: TelemetryEvent) { session.recordTelemetry(event); } } as HarnessFeature],
      createMessage: async () => {
        assert.deepEqual(await readdir(join(home, 'sessions')), []);
        return response('SECRET_ANSWER');
      },
    });
    const agent = make();
    await agent.run('SECRET_PROMPT');
    await session.flushTelemetry();
    const path = join(home, 'sessions', id, 'telemetry.jsonl');
    const events = (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.ok(events.some(event => event.type === 'span.end' && event.name === 'model'));
    assert.doesNotMatch(JSON.stringify(events), /SECRET_/);
    assert.match(await readFile(join(home, 'sessions', id, 'context.json'), 'utf8'), /SECRET_PROMPT/);
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o700);
    session = await Session.open({ home, model: 'test', id });
    const resumed = new AgentHarness({ model: 'test', tools: [], initialMessages: session.data.messages,
      onHistoryChange: messages => session.save(messages), features: [{ name: 'trace', onTelemetry(event) { session.recordTelemetry(event); } }], createMessage: async () => response('resumed'),
    });
    await resumed.run('continue'); await session.flushTelemetry();
    const appended = (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.ok(appended.length > events.length);
    assert.equal(new Set(appended.map(event => event.runId)).size, 2);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('telemetry persistence failures preserve transcript checkpoints', async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-telemetry-link-'));
  try {
    const session = await Session.open({ home, model: 'test' });
    await session.save([{ role: 'user', content: 'task' }, { role: 'assistant', content: 'answer' }]);
    const outside = join(home, 'untouched'); await writeFile(outside, 'unchanged');
    await mkdir(join(home, 'sessions', session.data.id, 'telemetry.jsonl'));
    const agent = new AgentHarness({ model: 'test', tools: [], onHistoryChange: messages => session.save(messages),
      features: [{ name: 'trace', onTelemetry(event) { session.recordTelemetry(event); } }], createMessage: async () => response('done'),
    });
    await agent.run('new task');
    assert.equal(await session.flushTelemetry(), false);
    assert.equal(await readFile(outside, 'utf8'), 'unchanged');
    assert.match(await readFile(join(home, 'sessions', session.data.id, 'context.json'), 'utf8'), /done/);
  } finally { await rm(home, { recursive: true, force: true }); }
});
