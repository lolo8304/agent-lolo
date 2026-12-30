import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLineRange } from '../../../src/tools/filesystem/read-lines.ts';

function reader(text: string, chunkSize = 1) {
  const bytes = Buffer.from(text);
  let position = 0;
  return async (buffer: Buffer) => {
    const length = Math.min(chunkSize, buffer.length, bytes.length - position);
    bytes.copy(buffer, 0, position, position + length);
    position += length;
    return length;
  };
}

test('line reader handles UTF-8/BOM and CRLF split across any chunk boundary', async () => {
  for (const chunkSize of [1, 2, 3, 5, 64]) {
    const result = await readLineRange(reader('\uFEFFone\r\n  🦊\r\n\nlast', chunkSize), 2, 3);
    assert.deepEqual(result, { startLine: 2, endLine: 3, nextLine: 4, lines: [{ line: 2, text: '  🦊' }, { line: 3, text: '' }] });
    const final = await readLineRange(reader('a\r\n', chunkSize), 1, 1);
    assert.deepEqual(final.lines, [{ line: 1, text: 'a' }]);
    assert.equal(final.nextLine, null);
  }
  const blank = await readLineRange(reader('a\n\n'), 1, 1);
  assert.equal(blank.nextLine, 2);
  const ending = await readLineRange(reader('a\rb\r'), 2, 2);
  assert.deepEqual(ending.lines, [{ line: 2, text: 'b' }]);
  assert.equal(ending.nextLine, null);
});

test('line reader bounds scanning/output and honors cancellation without sleeps or external input', async () => {
  await assert.rejects(readLineRange(reader('long prefix\nlast'), 2, 2, { maxScanBytes: 5 }), /scan exceeds/);
  await assert.rejects(readLineRange(reader('🦊'), 1, 1, { maxOutputBytes: 3 }), /output limit/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(readLineRange(async () => assert.fail('Must not read after cancellation'), 1, 1, { signal: controller.signal }), { name: 'AbortError' });
});
