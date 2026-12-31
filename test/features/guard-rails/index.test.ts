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

test('always approval matches arguments rather than every call to the tool', async () => {
  let prompts = 0;
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => ++prompts === 1 ? 'always' : 'deny' });
  const first = { id: 'first', name: 'bash', input: { command: 'echo first', cwd: '/tmp' } };
  assert.equal(await feature.authorizeTool?.(first, undefined), true);
  assert.equal(await feature.authorizeTool?.({ ...first, id: 'next', input: { cwd: '/tmp', command: 'echo first' } }, undefined), true);
  assert.equal(await feature.authorizeTool?.({ ...first, input: { command: 'echo second', cwd: '/tmp' } }, undefined), false);
  assert.equal(prompts, 2);
});

test('a reusable approval does not survive a change in tool permission', async () => {
  let prompts = 0;
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => ++prompts === 1 ? 'always' : 'deny' });
  const command = (permission: 'read' | 'write') => defineTool({ name: 'example', description: 'fixture', schema: z.object({}), permission, run: () => null });
  assert.equal(await feature.authorizeTool?.(call, command('read')), true);
  assert.equal(await feature.authorizeTool?.(call, command('read')), true);
  assert.equal(await feature.authorizeTool?.(call, command('write')), false);
  assert.equal(prompts, 2);
});

test('approval prompts receive the declared permission category', async () => {
  const seen: string[] = [];
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async request => { seen.push(request.permission ?? 'missing'); return 'once'; } });
  const command = defineTool({ name: 'example', description: 'fixture', schema: z.object({}), permission: 'write', run: () => null });
  await feature.authorizeTool?.(call, command);
  await feature.authorizeTool?.(call, undefined);
  assert.deepEqual(seen, ['write', 'unspecified']);
});

test('a shell approval does not survive a runtime or image change', async () => {
  const previousRuntime = process.env.SHELL_RUNTIME;
  const previousImage = process.env.SHELL_CONTAINER_IMAGE;
  let prompts = 0;
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => ++prompts === 1 ? 'always' : 'deny' });
  const shell = { ...call, name: 'bash', input: { command: 'true' } };
  try {
    process.env.SHELL_RUNTIME = 'docker'; process.env.SHELL_CONTAINER_IMAGE = 'fixture:v1';
    assert.equal(await feature.authorizeTool?.(shell, undefined), true);
    process.env.SHELL_CONTAINER_IMAGE = 'fixture:v2';
    assert.equal(await feature.authorizeTool?.(shell, undefined), false);
    process.env.SHELL_RUNTIME = 'podman';
    assert.equal(await feature.authorizeTool?.(shell, undefined), false);
    assert.equal(prompts, 3);
  } finally {
    if (previousRuntime === undefined) delete process.env.SHELL_RUNTIME; else process.env.SHELL_RUNTIME = previousRuntime;
    if (previousImage === undefined) delete process.env.SHELL_CONTAINER_IMAGE; else process.env.SHELL_CONTAINER_IMAGE = previousImage;
  }
});

test('protected approval is limited to the informed path and command', async () => {
  let prompts = 0;
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => ++prompts === 1 ? 'always' : 'deny' });
  const access = { path: '/synthetic/.env', reason: 'environment secrets' };
  assert.equal(await feature.authorizeFile?.(access, call), true);
  assert.equal(await feature.authorizeFile?.(access, { ...call, id: 'other' }), true);
  assert.equal(await feature.authorizeFile?.({ ...access, path: '/other/.env' }, call), false);
  assert.equal(prompts, 2);
});

test('denials are reused only for identical calls', async () => {
  let prompts = 0;
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => { prompts++; return 'deny'; } });
  assert.equal(await feature.authorizeTool?.(call, undefined), false);
  assert.equal(await feature.authorizeTool?.({ ...call, id: 'new' }, undefined), false);
  assert.equal(prompts, 1);
  assert.equal(await feature.authorizeTool?.({ ...call, input: { changed: true } }, undefined), false);
  assert.equal(prompts, 2);
});

test('ordinary grants cannot approve protected access and changed directories ask again', async () => {
  let prompts = 0;
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => ++prompts === 1 ? 'always' : 'deny' });
  const shell = { ...call, name: 'bash', input: { command: 'echo hello', cwd: '/first' } };
  assert.equal(await feature.authorizeTool?.(shell, undefined), true);
  assert.equal(await feature.authorizeTool?.({ ...shell, input: { ...shell.input, cwd: '/second' } }, undefined), false);
  assert.equal(await feature.authorizeFile?.({ path: '/synthetic/.env', reason: 'environment secrets' }, shell), false);
  assert.equal(prompts, 3);
});
