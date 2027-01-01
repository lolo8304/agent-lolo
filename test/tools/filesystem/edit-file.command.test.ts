import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import editFile from '../../../src/tools/filesystem/edit-file.command.ts';
import readFileTool from '../../../src/tools/filesystem/read-file.command.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { AgentHarness } from '../../../src/harness.ts';

test('agent read-to-edit loop copies literal source while retaining structured read history', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-edit-loop-')));
  const path = join(directory, 'jest.config.cjs');
  const source = String.raw`const pattern = '\\\\.(css|less|scss)$';` + '\n';
  const updated = source.replace('pattern', 'stylePattern');
  let requests = 0;
  const response = (content: unknown[], stop_reason = 'tool_use') => ({ content, stop_reason } as Anthropic.Message);
  const harness = new AgentHarness({ model: 'fixture', tools: [readFileTool, editFile],
    features: [{ name: 'test-authorization', authorizeTool: () => true, authorizeFile: () => true }],
    createMessage: async request => {
      requests++;
      if (requests === 1) return response([{ type: 'tool_use', id: 'read', name: 'read_file', input: { path } }]);
      if (requests === 2) {
        const results = request.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
        const displayed = results[0].content as string;
        assert.ok(displayed.includes(`\n${source}`));
        assert.equal(displayed.includes(JSON.stringify(source)), false);
        const literal = displayed.split('```\n')[1].split('```')[0];
        return response([{ type: 'tool_use', id: 'edit', name: 'edit_file',
          input: JSON.parse(JSON.stringify({ path, oldText: literal, newText: literal.replace('pattern', 'stylePattern') })) }]);
      }
      const results = request.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
      assert.equal(results[0].is_error, undefined);
      return response([{ type: 'text', text: 'done' }], 'end_turn');
    },
  });
  try {
    await writeFile(path, source);
    await harness.run('Rename the variable, preserving the regex source.');
    assert.equal(await readFile(path, 'utf8'), updated);
    const stored = harness.messages[2].content as Anthropic.ToolResultBlockParam[];
    assert.equal(JSON.parse(stored[0].content as string).content, source);
    assert.equal(requests, 3);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Jest config edit fails when oldText contains extra literal backslashes', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent-edit-jest-')));
  const path = join(directory, 'jest.config.cjs');
  const content = String.raw`const config = {
  preset: 'ts-jest/presets/js-with-babel-esm',
  transform: {
    '^.+\\.(t|j)sx?$': ['babel-jest'],
  },
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/src/setupTests.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
    '\\\\.(css|less|scss)$': 'identity-obj-proxy',
  },
  testMatch: ['**/__tests__/**/*.test.{ts,tsx}'],
};

module.exports = config;`;
  // The reported JSON has eight backslashes in the transform key and
  // sixteen in the CSS key: JSON decoding leaves four and eight respectively.
  const reportedOldText = content
    .replace('\\'.repeat(2) + '.(t|j)', '\\'.repeat(4) + '.(t|j)')
    .replace('\\'.repeat(4) + '.(css', '\\'.repeat(8) + '.(css');
  const input = JSON.parse(JSON.stringify({ path, oldText: reportedOldText, newText: 'updated' }));
  try {
    await writeFile(path, content);
    assert.notEqual(input.oldText, content);
    await assert.rejects(editFile.run(input), /No matching text found; file unchanged.*decoded read_file.*Do not double escape backslashes/);
    assert.equal(await readFile(path, 'utf8'), content);
    // Decode the serialized read result, then encode the tool arguments once.
    // Both oldText and newText must retain their literal source backslashes.
    const readResult = JSON.parse(JSON.stringify(await readFileTool.run({ path })));
    const newText = content.replace('babel-jest', 'ts-jest');
    const correctedInput = JSON.parse(JSON.stringify({ path, oldText: readResult.content, newText }));
    assert.deepEqual(await editFile.run(correctedInput), { path, replacements: 1 });
    assert.equal(await readFile(path, 'utf8'), newText);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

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
