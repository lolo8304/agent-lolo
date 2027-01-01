import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, symlink, link, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TelemetryStore } from '../../../src/features/telemetry/store.ts';
import { parseTelemetry, readTelemetry, summarizeTelemetry } from '../../../src/features/telemetry/report.ts';
import type { TelemetryEvent } from '../../../src/features/telemetry/schema.ts';

const event: TelemetryEvent = { version: 1, type: 'span.start', name: 'model', runId: '99560fbe-74c4-4f48-a8f6-c3df9f20b5da',
  scopeId: 'eeac4c99-e320-4558-9cd1-47a58e6be8ec', spanId: 'd2bd7dce-3363-4afd-98b0-925e09daa6da', role: 'lead', parentSpanId: null,
  at: '2027-01-01T00:00:00.000Z', offsetMs: 0, data: { model: 'test', usage: null, firstTokenMs: null } };

test('bounded retention marks truncation and does not grow again after reopening', async () => {
  const home = await mkdtemp(join(tmpdir(), 'telemetry-cap-')); const path = join(home, 'telemetry.jsonl');
  try {
    const store = new TelemetryStore(path, 1024);
    for (let index = 0; index < 1000; index++) store.record(event);
    await assert.rejects(readFile(path), /ENOENT/);
    store.enable(); assert.equal(await store.flush(), true);
    const size = (await stat(path)).size; assert.ok(size <= 1024);
    const parsed = parseTelemetry(await readFile(path, 'utf8'));
    assert.equal(parsed.invalidRecords, 0); assert.equal(summarizeTelemetry(parsed.events).truncated, true);
    const reopened = new TelemetryStore(path, 1024); reopened.enable(); reopened.record(event); await reopened.flush();
    assert.equal((await stat(path)).size, size);
    assert.throws(() => new TelemetryStore(path, 0), /allowance/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('unknown payload fields are never persisted and links/hard links are never appended', async () => {
  const home = await mkdtemp(join(tmpdir(), 'telemetry-private-'));
  try {
    const invalid = new TelemetryStore(join(home, 'invalid'));
    invalid.record({ ...event, data: { ...event.data, prompt: 'SECRET_PAYLOAD' } } as TelemetryEvent);
    invalid.enable(); await invalid.flush();
    await assert.rejects(readFile(join(home, 'invalid')), /ENOENT/);
    const target = join(home, 'untouched'); await writeFile(target, 'unchanged');
    for (const [name, create] of [['symlink', symlink], ['hardlink', link]] as const) {
      const path = join(home, name); await create(target, path);
      const store = new TelemetryStore(path); store.record(event); store.enable();
      assert.equal(await store.flush(), false); assert.equal(await readFile(target, 'utf8'), 'unchanged');
    }
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('partial trailing records do not swallow the next appended run and old sessions remain unavailable', async () => {
  const home = await mkdtemp(join(tmpdir(), 'telemetry-partial-')); const path = join(home, 'telemetry.jsonl');
  try {
    await writeFile(path, '{"version":1');
    const store = new TelemetryStore(path); store.enable(); store.record(event); await store.flush();
    const parsed = parseTelemetry(await readFile(path, 'utf8'));
    assert.equal(parsed.invalidRecords, 1); assert.equal(parsed.events.length, 1);
    const report = summarizeTelemetry(parsed.events, parsed.invalidRecords);
    assert.equal(report.unfinished, 1); assert.equal(report.missingUsage, 1);
    assert.equal(report.requests[0].durationMs, null);
    assert.deepEqual(await readTelemetry(event.runId, home), { events: [], invalidRecords: 0 });
  } finally { await rm(home, { recursive: true, force: true }); }
});
