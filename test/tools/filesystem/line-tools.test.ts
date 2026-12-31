import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import read from '../../../src/tools/filesystem/read-file.command.ts';
import replace from '../../../src/tools/filesystem/replace-line.command.ts';
import list from '../../../src/tools/filesystem/list-files.command.ts';
import { readLineRange } from '../../../src/tools/filesystem/read-lines.ts';

test('line-based reading and replacement preserve BOM, indentation and mixed line endings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'line-tools-'));
  const path = join(dir, 'sample.txt');
  try {
    await writeFile(path, '\ufefffirst\r\n  second\nthird\r');
    const page = await read.run({ path, startLine: 2, endLine: 2 }) as { lines: {line: number; text: string}[]; nextLine: number | null };
    assert.deepEqual(page.lines, [{ line: 2, text: '  second' }]);
    assert.equal(page.nextLine, 3);
    await assert.rejects(replace.run({ path, line: 2, expectedText: 'second', newText: 'bad' }), /does not match/);
    assert.equal(await readFile(path, 'utf8'), '\ufefffirst\r\n  second\nthird\r');
    const result = await replace.run({ path, line: 2, expectedText: '  second', newText: '\tupdated' }) as { changed: boolean };
    assert.equal(result.changed, true);
    assert.equal(await readFile(path, 'utf8'), '\ufefffirst\r\n\tupdated\nthird\r');
    await assert.rejects(replace.run({ path, line: 2, expectedText: '\tupdated', newText: 'bad\nline' }), /one line/);
    await assert.rejects(replace.run({ path, line: 4, expectedText: '', newText: 'bad' }), /outside/);
    const entries = await list.run({ path: dir }) as { entries: { name: string; type: string }[] };
    assert.deepEqual(entries.entries, [{ name: 'sample.txt', type: 'file' }]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('line scanning handles split UTF-8 and CRLF, bounds and cancellation', async () => {
  const source = Buffer.from('one\r\nö\nthree', 'utf8');
  function reader() {
    let offset = 0;
    return async (buffer: Buffer) => { if (offset >= source.length) return 0; buffer[0] = source[offset++]; return 1; };
  }
  assert.deepEqual((await readLineRange(reader(), 2, 2)).lines, [{ line: 2, text: 'ö' }]);
  await assert.rejects(readLineRange(reader(), 1, 3, { maxScanBytes: 3 }), /scan exceeds/);
  await assert.rejects(readLineRange(reader(), 1, 3, { maxOutputBytes: 1 }), /output limit/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(readLineRange(reader(), 1, 3, { signal: controller.signal }), /abort/i);
});
