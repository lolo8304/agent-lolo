import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThinkingFeature } from '../../../src/features/thinking/index.ts';

test('thinking dots rotate until first token, then clear without leaving timers', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const output: string[] = [];
  const feature = createThinkingFeature({ enabled: true, write: text => output.push(text) });
  await feature.onModelStart?.();
  assert.ok(output.at(-1)!.endsWith('thinking.'));
  t.mock.timers.tick(250);
  assert.ok(output.at(-1)!.endsWith('thinking..'));
  t.mock.timers.tick(250);
  assert.ok(output.at(-1)!.endsWith('thinking...'));
  t.mock.timers.tick(250);
  assert.ok(output.at(-1)!.endsWith('thinking.'));
  feature.onModelFirstToken?.();
  assert.doesNotMatch(output.at(-1)!, /thinking/);
  const count = output.length;
  t.mock.timers.tick(2000);
  await feature.onModelEnd?.();
  assert.equal(output.length, count);
  const fork = feature.fork!('phase');
  await fork.onModelStart?.();
  await fork.onModelEnd?.();
  assert.ok(output.length > count);
});

test('thinking stays silent outside terminals and cleans up failed or restarted requests', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const output: string[] = [];
  const disabled = createThinkingFeature({ enabled: false, write: text => output.push(text) });
  await disabled.onModelStart?.();
  await disabled.onModelEnd?.();
  assert.equal(output.length, 0);
  const feature = createThinkingFeature({ enabled: true, write: text => output.push(text) });
  await feature.onModelStart?.();
  await feature.onModelStart?.();
  await feature.onModelEnd?.();
  const count = output.length;
  t.mock.timers.tick(1000);
  assert.equal(output.length, count);
});
