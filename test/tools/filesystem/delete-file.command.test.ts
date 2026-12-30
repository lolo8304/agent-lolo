import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, symlink, access, readFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import remove from '../../../src/tools/filesystem/delete-file.command.ts';
import { runTools } from '../../../src/run-tools.ts';
import { createGuardRailsFeature } from '../../../src/features/guard-rails/index.ts';

const call = (path: string, recursive = false) => ({ type: 'tool_use', id: 'delete', name: 'delete_file', input: { path, recursive } } as Anthropic.ToolUseBlock);

test('deletion always asks in all modes and ignores always-allow choices', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'delete-gate-')));
  try {
    const path = join(directory, 'file.txt');
    await assert.rejects(remove.run({ path }), /explicit one-time confirmation/);
    for (const mode of ['off', 'simple', 'strict'] as const) {
      for (const answer of ['deny', 'always', 'once'] as const) {
        await writeFile(path, 'fixture');
        let prompts = 0;
        const guard = createGuardRailsFeature({ mode, confirm: async request => { prompts++; assert.equal(request.alwaysConfirm, true); return answer; } });
        const [result] = await runTools([call(path)], { tools: [remove], features: [guard] });
        assert.equal(prompts, 1);
        assert.equal(Boolean(result.is_error), answer !== 'once');
        if (answer === 'once') await assert.rejects(access(path)); else assert.equal(await readFile(path, 'utf8'), 'fixture');
      }
    }
    await writeFile(path, 'fixture');
    const [denied] = await runTools([call(path)], { tools: [remove] });
    assert.equal(denied.is_error, true); await access(path);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('delete_file removes a symlink only and requires explicit recursive directory deletion', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'delete-link-')));
  try {
    const target = join(directory, 'target.txt'); await writeFile(target, 'keep');
    const link = join(directory, 'link'); await symlink(target, link);
    const guard = createGuardRailsFeature({ mode: 'off', confirm: async () => 'once' });
    await runTools([call(link)], { tools: [remove], features: [guard] });
    assert.equal(await readFile(target, 'utf8'), 'keep');
    const folder = join(directory, 'folder'); await mkdir(folder); await writeFile(join(folder, 'child'), 'remove');
    const [denied] = await runTools([call(folder)], { tools: [remove], features: [guard] });
    assert.equal(denied.is_error, true);
    const [deleted] = await runTools([call(folder, true)], { tools: [remove], features: [guard] });
    assert.equal(deleted.is_error, undefined); await assert.rejects(access(folder));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
