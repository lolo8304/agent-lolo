import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import editFile from '../../../src/tools/filesystem/edit-file.command.ts';

test('edits exact text and rejects missing or ambiguous matches without changing the file', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-edit-')));
  const path = join(directory, 'file.txt');
  try {
    await writeFile(path, 'hello world');
    assert.deepEqual(await editFile.run({ path, oldText: 'world', newText: '$& 🌍' }), { path, replacements: 1 });
    assert.equal(await readFile(path, 'utf8'), 'hello $& 🌍');
    await assert.rejects(editFile.run({ path, oldText: 'absent', newText: 'x' }), /No matching/);
    await writeFile(path, 'a a');
    await assert.rejects(editFile.run({ path, oldText: 'a', newText: 'b' }), /Multiple matches/);
    assert.equal(await readFile(path, 'utf8'), 'a a');
    await editFile.run({ path, oldText: 'a', newText: '', replaceAll: true });
    assert.equal(await readFile(path, 'utf8'), ' ');
    await assert.rejects(editFile.run({ path, oldText: '', newText: 'bad' }));
    await assert.rejects(editFile.run({ path: join(directory, 'missing'), oldText: 'x', newText: 'y' }), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
