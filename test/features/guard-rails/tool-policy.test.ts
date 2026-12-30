import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolPolicy, DEFAULT_SIMPLE_TOOLS } from '../../../src/features/guard-rails/tool-policy.ts';
import { createGuardRailsFeature, gate, parseGateDecision, permissionHash } from '../../../src/features/guard-rails/index.ts';

const call = { id: 'x', name: 'write_file', input: {} };

test('parses once, always, and deny choices; invalid input denies', () => {
  for (const answer of ['1', 'o', 'once', 'y', 'YES']) assert.equal(parseGateDecision(answer), 'once');
  for (const answer of ['2', 'a', ' Always ']) assert.equal(parseGateDecision(answer), 'always');
  for (const answer of ['3', 'deny', 'n', '', 'invalid']) assert.equal(parseGateDecision(answer), 'deny');
});

test('initializes configuration, records session approvals once, and resets them next session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-policy-'));
  try {
    const policy = await ToolPolicy.open(directory);
    assert.deepEqual([...policy.simpleAllowed], DEFAULT_SIMPLE_TOOLS);
    assert.equal(await readFile(join(directory, 'manual-tools.txt'), 'utf8'), '');
    let prompts = 0;
    const feature = createGuardRailsFeature({ mode: 'strict', policy, confirm: async () => { prompts++; return 'always'; } });
    assert.equal(await feature.authorizeTool?.(call, undefined), true);
    assert.equal(await feature.authorizeTool?.({ ...call, id: 'another' }, undefined), true);
    await policy.remember(permissionHash(call), 'always');
    assert.equal(prompts, 1);
    assert.equal(await readFile(join(directory, 'manual-tools.txt'), 'utf8'), `${permissionHash(call)} always\n`);
    const next = await ToolPolicy.open(directory);
    assert.equal(next.decisions.size, 0);
    assert.equal(await readFile(join(directory, 'manual-tools.txt'), 'utf8'), '');
    const nextFeature = createGuardRailsFeature({ mode: 'strict', policy: next, confirm: async () => 'deny' });
    assert.equal(await nextFeature.authorizeTool?.(call, undefined), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('allow once prompts again and deny is remembered by hash', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-once-'));
  try {
    const policy = await ToolPolicy.open(directory);
    let prompts = 0;
    const feature = createGuardRailsFeature({ mode: 'strict', policy, confirm: async () => ++prompts === 1 ? 'once' : 'deny' });
    assert.equal(await feature.authorizeTool?.(call, undefined), true);
    assert.equal(await feature.authorizeTool?.(call, undefined), false);
    assert.equal(await feature.authorizeTool?.(call, undefined), false);
    assert.equal(prompts, 2);
    assert.equal(policy.decisions.size, 1);
    assert.equal(await readFile(join(directory, 'manual-tools.txt'), 'utf8'), `${permissionHash(call)} deny\n`);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('loads simple-mode configuration verbatim; strict ignores it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-simple-'));
  try {
    const path = join(directory, 'allow-simple-tools.txt');
    await writeFile(path, '# Custom project policy\r\nbash\r\n\r\n');
    const policy = await ToolPolicy.open(directory);
    assert.deepEqual([...policy.simpleAllowed], ['bash']);
    assert.match(await readFile(path, 'utf8'), /Custom project policy/);
    const simple = createGuardRailsFeature({ mode: 'simple', policy, confirm: async () => 'deny' });
    assert.equal(await simple.authorizeTool?.({ ...call, name: 'bash' }, undefined), true);
    assert.equal(await simple.authorizeTool?.({ ...call, name: 'read_file' }, undefined), false);
    const strict = createGuardRailsFeature({ mode: 'strict', policy, confirm: async () => 'deny' });
    assert.equal(await strict.authorizeTool?.({ ...call, name: 'bash' }, undefined), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('failed persistence denies always approval and does not grant it in memory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-policy-error-'));
  try {
    const policy = await ToolPolicy.open(directory);
    await rm(join(directory, 'manual-tools.txt'));
    await mkdir(join(directory, 'manual-tools.txt'));
    const feature = createGuardRailsFeature({ mode: 'strict', policy, confirm: async () => 'always' });
    assert.equal(await feature.authorizeTool?.(call, undefined), false);
    assert.equal(policy.decisions.size, 0);
    await assert.rejects(policy.remember('bad\nname', 'always'), /Invalid permission decision/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('invalid config and filesystem failures fail startup', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-invalid-policy-'));
  try {
    await writeFile(join(directory, 'allow-simple-tools.txt'), 'invalid tool name\n');
    await assert.rejects(ToolPolicy.open(directory), /Invalid tool name/);
    await rm(join(directory, 'allow-simple-tools.txt'));
    await mkdir(join(directory, 'allow-simple-tools.txt'));
    await assert.rejects(ToolPolicy.open(directory));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('always approval is remembered in programmatic features without a filesystem policy', async () => {
  let prompts = 0;
  const feature = createGuardRailsFeature({ mode: 'strict', confirm: async () => { prompts++; return 'always'; } });
  assert.equal(await feature.authorizeTool?.(call, undefined), true);
  assert.equal(await feature.authorizeTool?.(call, undefined), true);
  assert.equal(prompts, 1);
  assert.equal(await gate(call, undefined, { mode: 'strict', confirm: async () => 'always' }), true);
});

test('startup never truncates a manual-approval symlink target', async () => {
  const { mkdtemp, writeFile, readFile, symlink, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'policy-symlink-'));
  try {
    const target = join(directory, 'keep.txt'); await writeFile(target, 'preserve');
    await symlink(target, join(directory, 'manual-tools.txt'));
    await assert.rejects(ToolPolicy.open(directory), /symbolic links/);
    assert.equal(await readFile(target, 'utf8'), 'preserve');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
