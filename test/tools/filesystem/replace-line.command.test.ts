import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, readFile, mkdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import replaceLine from '../../../src/tools/filesystem/replace-line.command.ts';
import { withFileAccess } from '../../../src/features/file-access/index.ts';
import { runTools } from '../../../src/run-tools.ts';
import { createGuardRailsFeature } from '../../../src/features/guard-rails/index.ts';
import { tools, runTool } from '../../../src/tools.ts';

test('replaces one guarded line literally while preserving BOM, Unicode and existing line endings', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'harness-replace-line-')));
  const path = join(directory, 'sample.ts');
  try {
    for (const content of ['one\ntwo\nthree\n', 'one\r\ntwo\r\nthree', '\uFEFFone\rtwo\nthree\r\n']) {
      await writeFile(path, content);
      assert.deepEqual(await replaceLine.run({ path, line: 2, expectedText: 'two', newText: '$& 🦊' }), { path, line: 2, changed: true });
      assert.equal(await readFile(path, 'utf8'), content.replace('two', '$$& 🦊'));
    }
    await writeFile(path, 'one\ntwo\n');
    assert.deepEqual(await replaceLine.run({ path, line: 1, expectedText: 'one', newText: 'one' }), { path, line: 1, changed: false });
    await replaceLine.run({ path, line: 2, expectedText: 'two', newText: '' });
    assert.equal(await readFile(path, 'utf8'), 'one\n\n');
    await replaceLine.run({ path, line: 2, expectedText: '', newText: 'restored' });
    assert.equal(await readFile(path, 'utf8'), 'one\nrestored\n');
    await writeFile(path, 'same\nsame');
    await replaceLine.run({ path, line: 2, expectedText: 'same', newText: 'different' });
    assert.equal(await readFile(path, 'utf8'), 'same\ndifferent');
    await replaceLine.run({ path, line: 2, expectedText: 'different', newText: '' });
    assert.equal(await readFile(path, 'utf8'), 'same\n');
    await writeFile(path, 'only');
    await replaceLine.run({ path, line: 1, expectedText: 'only', newText: '' });
    assert.equal(await readFile(path, 'utf8'), '');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('rejects stale lines, invalid arguments, nonexistent lines and unsafe input without modifying bytes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'harness-replace-line-invalid-'));
  const path = join(directory, 'sample.ts');
  try {
    await writeFile(path, 'one\ntwo\n');
    const original = await readFile(path);
    for (const input of [
      { path, line: 2, expectedText: 'stale', newText: 'bad' },
      { path, line: 3, expectedText: '', newText: 'bad' },
      ...[0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1].map(line => ({ path, line, expectedText: 'one', newText: 'bad' })),
      { path, line: 1, expectedText: 'one', newText: 'a\nb' },
      { path, line: 1, expectedText: 'one', newText: 'a\rb' },
      { path, line: 1, expectedText: 'one\ntwo', newText: 'bad' },
      { path, line: 1, expectedText: 'one', newText: 'x'.repeat(1024 * 1024) },
      { path, line: 1, newText: 'bad' },
    ]) {
      await assert.rejects(replaceLine.run(input));
      assert.deepEqual(await readFile(path), original);
    }
    for (const content of [Buffer.alloc(0), Buffer.from([0xff]), Buffer.alloc(1024 * 1024 + 1, 97)]) {
      await writeFile(path, content);
      await assert.rejects(replaceLine.run({ path, line: 1, expectedText: '', newText: 'bad' }));
      assert.deepEqual(await readFile(path), content);
    }
    await assert.rejects(replaceLine.run({ path: join(directory, 'missing'), line: 1, expectedText: '', newText: 'bad' }), /ENOENT/);
    await assert.rejects(replaceLine.run({ path: directory, line: 1, expectedText: '', newText: 'bad' }), /regular file/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('discovery, write approval and protected symlink checks apply to replace_line', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'harness-replace-line-policy-'));
  const path = join(directory, 'sample.ts');
  const protectedDirectory = join(directory, '.ssh');
  const alias = join(directory, 'alias.ts');
  try {
    assert.ok(tools.some(tool => tool.definition.name === 'replace_line'));
    assert.equal(replaceLine.permission, 'write');
    await writeFile(path, 'original');
    const call = { type: 'tool_use' as const, caller: { type: 'direct' as const }, id: 'replace', name: 'replace_line', input: { path, line: 1, expectedText: 'original', newText: 'changed' } };
    const denied = await runTools([call], { tools: [replaceLine], features: [createGuardRailsFeature({ mode: 'simple', confirm: async () => false })] });
    assert.equal(denied[0].is_error, true);
    assert.equal(await readFile(path, 'utf8'), 'original');
    const allowed = await runTools([call], { tools: [replaceLine], features: [createGuardRailsFeature({ mode: 'simple', confirm: async () => true })] });
    assert.equal(allowed[0].is_error, undefined);
    assert.equal(await readFile(path, 'utf8'), 'changed');
    await mkdir(protectedDirectory);
    const target = join(protectedDirectory, 'synthetic');
    await writeFile(target, 'fixture');
    await symlink(target, alias);
    const input = { path: alias, line: 1, expectedText: 'fixture', newText: 'edited' };
    await assert.rejects(withFileAccess(async () => false, () => replaceLine.run(input)), /Protected file access denied/);
    assert.equal(await readFile(target, 'utf8'), 'fixture');
    await withFileAccess(async () => true, () => replaceLine.run(input));
    assert.equal(await readFile(target, 'utf8'), 'edited');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('multiline expectedText gives actionable guidance and a corrected single-line call succeeds', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'harness-replace-line-recovery-'));
  const path = join(directory, 'pong.ts');
  try {
    const original = ' \nthis.updateLoopId = null;\n';
    await writeFile(path, original);
    const invalid = { path, line: 2, expectedText: ' \nthis.updateLoopId = null;', newText: 'this.updateLoopId = undefined;' };
    const error = await runTool({ id: 'invalid-line', name: 'replace_line', input: invalid }, [replaceLine]);
    assert.equal(error.is_error, true);
    assert.match(error.content as string, /expectedText/);
    assert.match(error.content as string, /edit_file/);
    assert.match(error.content as string, /indentation/);
    assert.equal(await readFile(path, 'utf8'), original);
    await replaceLine.run({ ...invalid, expectedText: 'this.updateLoopId = null;' });
    assert.equal(await readFile(path, 'utf8'), ' \nthis.updateLoopId = undefined;\n');
    const properties = replaceLine.definition.input_schema.properties as Record<string, { pattern?: string }>;
    for (const field of ['expectedText', 'newText']) {
      const pattern = new RegExp(properties[field].pattern!);
      assert.ok(pattern.test('  one line'));
      for (const text of ['one\ntwo', 'one\n', 'one\r', 'one\r\n']) assert.equal(pattern.test(text), false);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
