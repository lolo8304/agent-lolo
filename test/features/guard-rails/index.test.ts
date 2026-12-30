import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuardRailsFeature, parseGuardRailsMode } from '../../../src/features/guard-rails/index.ts';
import { defineTool } from '../../../src/tools/command.ts';
import { z } from 'zod';

const call = { id: 'call', name: 'example', input: {} };

test('validates modes and defaults to simple', () => {
  assert.equal(parseGuardRailsMode(), 'simple');
  for (const mode of ['off', 'simple', 'strict']) assert.equal(parseGuardRailsMode(mode), mode);
  assert.throws(() => parseGuardRailsMode('invalid'), /GUARD_RAILS/);
});

test('off allows every command without asking', async () => {
  const feature = createGuardRailsFeature({ mode: 'off', confirm: async () => assert.fail('Unexpected prompt') });
  assert.equal(await feature.authorizeTool?.(call, undefined), true);
});

test('simple allows reads and asks for writes, deletes, execution, and unclassified tools', async () => {
  const asked: string[] = [];
  const feature = createGuardRailsFeature({ mode: 'simple', confirm: async call => { asked.push(call.name); return true; } });
  for (const permission of ['read', 'write', 'delete', 'execute'] as const) {
    const command = defineTool({
  name: 'example',
  description: 'test',
  schema: z.object({}),
  run: () => null,
  permission: permission,
});
    assert.equal(await feature.authorizeTool?.(call, command), true);
  }
  assert.equal(await feature.authorizeTool?.(call, undefined), true);
  assert.equal(await feature.authorizeTool?.(call, { definition: { name: 'legacy', input_schema: { type: 'object' } }, run: async () => null }), true);
  assert.equal(asked.length, 5);
});

test('strict asks for reads too; denies explicit rejection and prompt failures', async () => {
  const command = defineTool({
  name: 'example',
  description: 'test',
  schema: z.object({}),
  run: () => null,
  permission: 'read',
});
  for (const confirm of [async () => false, async () => { throw new Error('closed'); }]) {
    const feature = createGuardRailsFeature({ mode: 'strict', confirm });
    assert.equal(await feature.authorizeTool?.(call, command), false);
  }
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => true });
  assert.equal(await feature.authorizeTool?.(call, command), true);
});

test('known write, edit, and bash tools ask even if incorrectly marked read-only', async () => {
  let prompts = 0;
  const feature = createGuardRailsFeature({ mode: 'simple', confirm: async () => { prompts++; return false; } });
  for (const name of ['write_file', 'edit_file', 'replace_line', 'bash']) {
    const command = defineTool({ name, description: 'test', schema: z.object({}), permission: 'read', run: () => null });
    assert.equal(await feature.authorizeTool?.({ ...call, name }, command), false);
  }
  assert.equal(prompts, 4);
});
