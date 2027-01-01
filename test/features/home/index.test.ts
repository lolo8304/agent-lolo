import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, stat, symlink, link, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { harnessDirectory, initializeHome, PRIVATE_MODE } from '../../../src/features/home/index.ts';
import { protectedPathReason } from '../../../src/features/file-access/index.ts';

test('home defaults to the user home and supports an explicit isolated override', () => {
  const previous = process.env.HARNESS_HOME;
  try {
    delete process.env.HARNESS_HOME;
    assert.equal(harnessDirectory(), join(homedir(), '.harness'));
    process.env.HARNESS_HOME = './isolated-state';
    assert.equal(harnessDirectory(), resolve('isolated-state'));
    assert.equal(protectedPathReason(join(harnessDirectory(), 'tokens', 'credential')), 'harness authentication tokens');
  } finally {
    if (previous === undefined) delete process.env.HARNESS_HOME;
    else process.env.HARNESS_HOME = previous;
  }
});

test('home initialization copies defaults, preserves edits and restricts all stored state to owner rwx', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-home-'));
  const directory = join(root, 'parent', 'state');
  try {
    assert.deepEqual(await initializeHome(directory), { directory, created: true });
    assert.equal(await readFile(join(directory, '.env'), 'utf8'), await readFile(new URL('../../../defaults/config.env', import.meta.url), 'utf8'));
    for (const profile of ['standard', 'local-small']) {
      assert.equal(await readFile(join(directory, `.env.${profile}`), 'utf8'), await readFile(new URL(`../../../defaults/config.env.${profile}`, import.meta.url), 'utf8'));
    }
    await writeFile(join(directory, '.env'), 'MODEL=my-local-model\n');
    await writeFile(join(directory, '.env.local-small'), 'MAX_RESULT=7777\n');
    await mkdir(join(directory, 'tokens'), { mode: 0o755 });
    await writeFile(join(directory, 'tokens', 'synthetic'), 'fixture', { mode: 0o644 });
    assert.deepEqual(await initializeHome(directory), { directory, created: false });
    assert.equal(await readFile(join(directory, '.env'), 'utf8'), 'MODEL=my-local-model\n');
    assert.equal(await readFile(join(directory, '.env.local-small'), 'utf8'), 'MAX_RESULT=7777\n');
    if (process.platform !== 'win32') {
      for (const path of ['', '.env', '.env.standard', '.env.local-small', 'allow-simple-tools.txt', 'tokens', 'tokens/synthetic']) {
        assert.equal((await stat(join(directory, path))).mode & 0o777, PRIVATE_MODE);
      }
    }
    await rm(join(directory, 'allow-simple-tools.txt'));
    await initializeHome(directory);
    assert.match(await readFile(join(directory, 'allow-simple-tools.txt'), 'utf8'), /read_file/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('home initialization rejects file roots, symbolic links and hard-linked state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-home-links-'));
  try {
    const file = join(root, 'file');
    await writeFile(file, 'fixture');
    await assert.rejects(initializeHome(file), /directory/);
    const target = join(root, 'target');
    await mkdir(target);
    const alias = join(root, 'alias');
    await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(initializeHome(alias), /directory|links/);
    await link(file, join(target, 'linked-file'));
    await assert.rejects(initializeHome(target), /links/);
    await rm(join(target, 'linked-file'));
    await symlink(target, join(target, 'nested-link'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(initializeHome(target), /links/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
