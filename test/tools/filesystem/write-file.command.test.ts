import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import writeFile from '../../../src/tools/filesystem/write-file.command.ts';

test('creates parent directories and replaces existing UTF-8 content', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-write-')));
  try {
    const path = join(directory, 'nested', 'text.txt');
    assert.deepEqual(await writeFile.run({ path, content: '🌍' }), { path, bytesWritten: 4 });
    assert.equal(await readFile(path, 'utf8'), '🌍');
    await writeFile.run({ path, content: 'replacement' });
    assert.equal(await readFile(path, 'utf8'), 'replacement');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
