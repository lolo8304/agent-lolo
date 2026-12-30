import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import listFiles from '../../../src/tools/filesystem/list-files.command.ts';

test('lists sorted files, directories, and symlinks, including hidden entries', async () => {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'agent-list-')));
  try {
    await mkdir(join(path, 'folder'));
    await writeFile(join(path, '.hidden'), 'text');
    await symlink(join(path, 'folder'), join(path, 'link'));
    assert.deepEqual(await listFiles.run({ path }), { path, entries: [
      { name: '.hidden', type: 'file' }, { name: 'folder', type: 'directory' }, { name: 'link', type: 'symlink' },
    ] });
    await assert.rejects(listFiles.run({ path: join(path, 'missing') }), /ENOENT/);
    const current = await listFiles.run({}) as { path: string };
    assert.equal(current.path, resolve('.'));
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});
