import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, unlink, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { runTools } from '../../../src/run-tools.ts';
import { createGuardRailsFeature } from '../../../src/features/guard-rails/index.ts';
import { ToolPolicy } from '../../../src/features/guard-rails/tool-policy.ts';
import read from '../../../src/tools/filesystem/read-file.command.ts';
import write from '../../../src/tools/filesystem/write-file.command.ts';
import edit from '../../../src/tools/filesystem/edit-file.command.ts';

const call = (path: string, name = 'read_file', extra = {}) => ({ type: 'tool_use', id: 'file', name, input: { path, ...extra } } as Anthropic.ToolUseBlock);
async function fixture() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'file-gate-')));
  await mkdir(join(directory, '.ssh'));
  const path = join(directory, '.ssh', 'id_ed25519');
  await writeFile(path, 'synthetic-fixture-only');
  await symlink(path, join(directory, 'alias.txt'));
  return { directory, path, alias: join(directory, 'alias.txt') };
}

test('off reads protected files and symlink targets without prompting and permits protected writes/edits', async () => {
  const { directory, path, alias } = await fixture();
  try {
    const guard = createGuardRailsFeature({ mode: 'off', confirm: async () => assert.fail('off must not ask') });
    for (const target of [path, alias]) {
      const [result] = await runTools([call(target)], { tools: [read], features: [guard] });
      assert.equal(result.is_error, undefined);
      assert.match(result.content as string, /synthetic-fixture-only/);
    }
    const envPath = join(directory, '.env');
    const [written] = await runTools([call(envPath, 'write_file', { content: 'value=old' })], { tools: [write], features: [guard] });
    assert.equal(written.is_error, undefined);
    const [edited] = await runTools([call(envPath, 'edit_file', { oldText: 'old', newText: 'new' })], { tools: [edit], features: [guard] });
    assert.equal(edited.is_error, undefined);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('simple and strict prompt once before protected reads, showing the resolved link target', async () => {
  const { directory, path, alias } = await fixture();
  try {
    for (const mode of ['simple', 'strict'] as const) {
      for (const approve of [false, true]) {
        let prompts = 0;
        const policy = await ToolPolicy.open(join(directory, 'policy'));
        const guard = createGuardRailsFeature({ mode, policy, confirm: async request => {
          prompts++;
          assert.ok(request.fileAccess?.some(access => access.path === path));
          assert.match(request.fileAccess![0].reason, /credential/);
          return approve;
        } });
        const [result] = await runTools([call(alias)], { tools: [read], features: [guard] });
        assert.equal(prompts, 1);
        assert.equal(Boolean(result.is_error), !approve);
        if (!approve) assert.doesNotMatch(result.content as string, /synthetic-fixture-only/);
      }
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a normal always-allow approval does not silently authorize protected reads', async () => {
  const { directory, path } = await fixture();
  try {
    const normal = join(directory, 'normal.txt'); await writeFile(normal, 'normal');
    let prompts = 0;
    const guard = createGuardRailsFeature({ mode: 'strict', confirm: async () => ++prompts === 1 ? 'always' : 'deny' });
    await runTools([call(normal)], { tools: [read], features: [guard] });
    const [result] = await runTools([call(path)], { tools: [read], features: [guard] });
    assert.equal(prompts, 2); assert.equal(result.is_error, true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('changing a symlink target after initial authorization still requires protected-file approval', async () => {
  const { directory, path } = await fixture();
  try {
    const normal = join(directory, 'normal.txt'); await writeFile(normal, 'normal');
    const alias = join(directory, 'changing-link'); await symlink(normal, alias);
    let prompts = 0;
    const guard = createGuardRailsFeature({ mode: 'simple', confirm: async request => {
      prompts++; assert.ok(request.fileAccess?.some(access => access.path === path)); return false;
    } });
    const [result] = await runTools([call(alias)], { tools: [read], features: [guard, { name: 'swap', async onToolStart() {
      await unlink(alias); await symlink(path, alias);
    } }] });
    assert.equal(result.is_error, true); assert.equal(prompts, 1);
    assert.doesNotMatch(result.content as string, /synthetic-fixture-only/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
