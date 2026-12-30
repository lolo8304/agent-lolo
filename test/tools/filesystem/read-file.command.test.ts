import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, writeFile, rm, mkdir, symlink } from 'node:fs/promises';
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
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-sensitive-')));
  try {
    const secrets = join(directory, '.ssh');
    await mkdir(secrets);
    await writeFile(join(secrets, 'id_ed25519'), 'fixture-not-a-real-key');
    await symlink(join(secrets, 'id_ed25519'), join(directory, 'innocent.txt'));
    await symlink(secrets, join(directory, 'ordinary-directory'));
    for (const path of [join(secrets, 'id_ed25519'), join(directory, 'innocent.txt'), join(directory, 'ordinary-directory', 'id_ed25519')]) {
      await assert.rejects(readFile.run({ path }), /Protected file/);
      await assert.rejects(readFile.run({ path, startLine: 1, endLine: 1 }), /Protected file/);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('reads numbered inclusive line ranges with exact indentation and mixed line endings', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-read-lines-')));
  const path = join(directory, 'text.ts');
  try {
    await writeFile(path, '\uFEFFfirst\r\n  second 🦊\n\rthird\r\n');
    assert.deepEqual(await readFile.run({ path, startLine: 2, endLine: 3 }), {
      path, startLine: 2, endLine: 3, nextLine: 4,
      lines: [{ line: 2, text: '  second 🦊' }, { line: 3, text: '' }],
    });
    assert.deepEqual(await readFile.run({ path, endLine: 1 }), {
      path, startLine: 1, endLine: 1, nextLine: 2, lines: [{ line: 1, text: 'first' }],
    });
    assert.deepEqual(await readFile.run({ path, startLine: 4 }), {
      path, startLine: 4, endLine: 4, nextLine: null, lines: [{ line: 4, text: 'third' }],
    });
    assert.deepEqual(await readFile.run({ path, startLine: 5 }), {
      path, startLine: 5, endLine: null, nextLine: null, lines: [],
    });
    await writeFile(path, '');
    assert.deepEqual(await readFile.run({ path, startLine: 1 }), { path, startLine: 1, endLine: null, nextLine: null, lines: [] });
    await writeFile(path, 'a\n'.repeat(250));
    const page = await readFile.run({ path, startLine: 1 }) as { lines: unknown[]; nextLine: number };
    assert.equal(page.lines.length, 200);
    assert.equal(page.nextLine, 201);
    await writeFile(path, 'x'.repeat(1024 * 1024) + '\ntarget\nlast');
    const large = await readFile.run({ path, startLine: 2, endLine: 2 }) as { lines: { line: number; text: string }[]; nextLine: number };
    assert.deepEqual(large.lines, [{ line: 2, text: 'target' }]);
    assert.equal(large.nextLine, 3);
    await assert.rejects(readFile.run({ path, startLine: 1, endLine: 1001 }), /1000/);
    await assert.rejects(readFile.run({ path, startLine: 3, endLine: 2 }), /endLine/);
    await assert.rejects(readFile.run({ path, startLine: 1, offset: 0 }), /byte/);
    await assert.rejects(readFile.run({ path, endLine: 1, length: 10 }), /byte/);
    await writeFile(path, Buffer.from([0xff]));
    await assert.rejects(readFile.run({ path, startLine: 1 }), /encoded data/);
    await writeFile(path, 'x'.repeat(1024 * 1024 + 1));
    await assert.rejects(readFile.run({ path, startLine: 1 }), /1 MiB/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
