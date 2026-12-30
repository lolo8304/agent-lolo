import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readFile from '../../../src/tools/filesystem/read-file.command.ts';

test('reads UTF-8 text and rejects oversized and missing files', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-read-')));
  try {
    const path = join(directory, 'text.txt');
    await writeFile(path, 'Hello 🌍');
    assert.deepEqual(await readFile.run({ path }), { path, content: 'Hello 🌍' });
    await writeFile(path, Buffer.alloc(1024 * 1024 + 1));
    await assert.rejects(readFile.run({ path }), /read limit/);
    await assert.rejects(readFile.run({ path: join(directory, 'missing') }), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('reads byte ranges and reports the next offset, including large files and end of file', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-read-range-')));
  try {
    const path = join(directory, 'text.txt');
    await writeFile(path, 'abcdefgh');
    assert.deepEqual(await readFile.run({ path, offset: 2, length: 3 }), { path, content: 'cde', offset: 2, nextOffset: 5 });
    assert.deepEqual(await readFile.run({ path, length: 3 }), { path, content: 'abc', offset: 0, nextOffset: 3 });
    assert.deepEqual(await readFile.run({ path, offset: 5 }), { path, content: 'fgh', offset: 5, nextOffset: null });
    assert.deepEqual(await readFile.run({ path, offset: 100, length: 2 }), { path, content: '', offset: 100, nextOffset: null });
    await writeFile(path, Buffer.alloc(1024 * 1024 + 20, 'x'));
    const result = await readFile.run({ path, offset: 1024 * 1024, length: 20 }) as { content: string; nextOffset: number | null };
    assert.equal(result.content, 'x'.repeat(20));
    assert.equal(result.nextOffset, null);
    await assert.rejects(readFile.run({ path: directory }), /regular file/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('blocks sensitive files and symlink aliases to them before reading', async () => {
  const { mkdir, symlink } = await import('node:fs/promises');
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-sensitive-')));
  try {
    const secrets = join(directory, '.ssh');
    await mkdir(secrets);
    await writeFile(join(secrets, 'id_ed25519'), 'fixture-not-a-real-key');
    await symlink(join(secrets, 'id_ed25519'), join(directory, 'innocent.txt'));
    await symlink(secrets, join(directory, 'ordinary-directory'));
    for (const path of [join(secrets, 'id_ed25519'), join(directory, 'innocent.txt'), join(directory, 'ordinary-directory', 'id_ed25519')]) {
      await assert.rejects(readFile.run({ path }), /Protected file/);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
