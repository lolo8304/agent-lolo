import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGuidanceFeature, type GuidanceSnapshot } from '../../../src/features/guidance/index.ts';
import type { ModelRequest } from '../../../src/features/feature.ts';

const request = (): ModelRequest => ({ model: 'test', max_tokens: 100, system: 'Base task instructions.', messages: [{ role: 'user', content: 'Task' }] });
const noModel = async (): Promise<never> => { throw new Error('Guidance loading must not call the model'); };

test('guidance is added once per session and updated only when content changes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'harness-guidance-'));
  try {
    await writeFile(join(directory, 'agent.md'), 'Use TypeScript and verify changes with npm run check.');
    let updates = 0;
    const feature = createGuidanceFeature({ directory, onChange: () => { updates++; } });
    const original = request();
    const result = await feature.beforeModelRequest!(original, noModel);
    assert.match(result.system as string, /Base task instructions/);
    assert.match(result.system as string, /Use TypeScript and verify changes/);
    assert.equal(result.messages, original.messages);
    assert.equal(original.system, 'Base task instructions.');
    await writeFile(join(directory, 'agent.md'), 'Changed after startup');
    const sameTurn = await feature.beforeModelRequest!({ ...request(), messages: original.messages }, noModel);
    assert.equal(sameTurn.system, result.system, 'tool rounds reuse the session context');
    assert.equal(updates, 1);
    const next = await feature.beforeModelRequest!(request(), noModel);
    assert.match(next.system as string, /Changed after startup/);
    assert.doesNotMatch(next.system as string, /Use TypeScript/);
    assert.equal(updates, 2);
    await feature.beforeModelRequest!(request(), noModel);
    assert.equal(updates, 2, 'unchanged content is not added again');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('missing and empty guidance leave requests unchanged; system block arrays are preserved', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'harness-guidance-empty-'));
  try {
    const missing = createGuidanceFeature({ directory });
    const original = request();
    assert.equal(await missing.beforeModelRequest!(original, noModel), original);
    await writeFile(join(directory, 'agent.md'), '  \n ');
    assert.equal(await createGuidanceFeature({ directory }).beforeModelRequest!(original, noModel), original);
    await writeFile(join(directory, 'agent.md'), 'Project rules');
    const blocks: ModelRequest = { ...request(), system: [{ type: 'text', text: 'Keep this cached block', cache_control: { type: 'ephemeral' } }] };
    const result = await createGuidanceFeature({ directory }).beforeModelRequest!(blocks, noModel);
    assert.deepEqual((result.system as unknown[])[0], (blocks.system as unknown[])[0]);
    assert.match(JSON.stringify(result.system), /Project rules/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('guidance follows protected-file authorization for links and rejects oversized/nonregular files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'harness-guidance-safe-'));
  try {
    const credentials = join(directory, '.ssh');
    await mkdir(credentials);
    await writeFile(join(credentials, 'fixture'), 'Synthetic sensitive text');
    await symlink(join(credentials, 'fixture'), join(directory, 'agent.md'));
    let prompts = 0;
    const denied = createGuidanceFeature({ directory, authorize: async () => { prompts++; return false; } });
    await assert.rejects(async () => denied.beforeModelRequest!(request(), noModel), /Protected file access denied/);
    assert.ok(prompts > 0);
    const allowed = createGuidanceFeature({ directory, authorize: async () => true });
    assert.match((await allowed.beforeModelRequest!(request(), noModel)).system as string, /Synthetic sensitive text/);
    await rm(join(directory, 'agent.md'));
    await writeFile(join(directory, 'agent.md'), 'x'.repeat(65 * 1024));
    await assert.rejects(async () => createGuidanceFeature({ directory }).beforeModelRequest!(request(), noModel), /64 KiB/);
    await rm(join(directory, 'agent.md'));
    await mkdir(join(directory, 'agent.md'));
    await assert.rejects(async () => createGuidanceFeature({ directory }).beforeModelRequest!(request(), noModel), /regular file/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('resumed and forked guidance announces first context inclusion without rewriting unchanged snapshots', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'harness-guidance-resume-'));
  try {
    await writeFile(join(directory, 'agent.md'), 'Restored project rules');
    let snapshot: GuidanceSnapshot | undefined;
    await createGuidanceFeature({ directory, onChange: value => { snapshot = value; } }).beforeModelRequest!(request(), noModel);
    const resumed = createGuidanceFeature({ directory, snapshot, onChange: () => assert.fail('Unchanged snapshot') });
    const notices: string[] = [];
    const notify = async (value: { change: string }) => { notices.push(value.change); };
    const original = request();
    await resumed.beforeModelRequest!(original, noModel, notify);
    await resumed.beforeModelRequest!(original, noModel, notify);
    await resumed.fork!('phase').beforeModelRequest!(request(), noModel, notify);
    assert.deepEqual(notices, ['added', 'added']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
