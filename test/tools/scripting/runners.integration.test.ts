import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { runTool, tools } from '../../../src/tools.ts';
import { withCancellation } from '../../../src/features/cancellation/index.ts';

const invoke = async (name: string, input: Record<string, unknown>) => {
  assert.ok(tools.some(tool => tool.definition.name === name), `${name} must be a discoverable tool`);
  return runTool({ id: 'script', name, input }, tools);
};

for (const name of ['run_python', 'run_javascript']) {
  const python = name === 'run_python';
  test(`${name}: syntax failures block execution and do not write files`, async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'harness-script-syntax-'));
    try {
      const code = python ? 'open("must-not-exist", "w").write("bad")\nif True print("invalid")' : 'import fs from "node:fs"; fs.writeFileSync("must-not-exist", "bad");\nconst = ;';
      const result = await invoke(name, { code, cwd });
      assert.equal(result.is_error, true);
      const value = JSON.parse(result.content as string);
      assert.equal(value.stage, 'syntax');
      assert.equal(value.syntaxValidated, false);
      assert.equal(value.status, 'failed');
      assert.match(value.stderr, /SyntaxError/);
      assert.equal(value.stdout, '');
      assert.deepEqual(await readdir(cwd), []);
    } finally { await rm(cwd, { recursive: true, force: true }); }
  });

  test(`${name}: source and arguments stay literal through stdin and cwd is honored`, async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'harness-script-args-'));
    const args = ['$(touch must-not-exist)', '--require', 'quotes\'"\\\n🌍'];
    try {
      await writeFile(join(cwd, 'input.txt'), 'local fixture');
      const code = python
        ? 'import json, sys\nprint(json.dumps({"args": sys.argv[1:], "file": open("input.txt").read(), "literal": "`$()"}))'
        : 'import fs from "node:fs"; console.log(JSON.stringify({args: process.argv.slice(2), file: fs.readFileSync("input.txt", "utf8"), literal: "`$()"}));';
      const result = await invoke(name, { code, args, cwd });
      assert.equal(result.is_error, undefined, result.content as string);
      const value = JSON.parse(result.content as string);
      assert.equal(value.stage, 'execution');
      assert.equal(value.syntaxValidated, true);
      assert.equal(value.status, 'passed');
      assert.equal(value.exitCode, 0);
      assert.ok(value.durationMs >= value.validationDurationMs);
      assert.deepEqual(JSON.parse(value.stdout), { args, file: 'local fixture', literal: '`$()' });
      assert.deepEqual(await readdir(cwd), ['input.txt']);
    } finally { await rm(cwd, { recursive: true, force: true }); }
  });

  test(`${name}: syntax checking does not resolve imports or hide runtime errors`, async () => {
    const code = python ? 'import harness_missing_module_98241' : 'import "./harness_missing_module_98241.mjs";';
    const result = await invoke(name, { code });
    assert.equal(result.is_error, true);
    const value = JSON.parse(result.content as string);
    assert.equal(value.stage, 'execution');
    assert.equal(value.syntaxValidated, true);
    assert.equal(value.status, 'failed');
    assert.match(value.stderr, python ? /ModuleNotFoundError/ : /ERR_MODULE_NOT_FOUND/);
  });

  test(`${name}: large source avoids executable argument limits`, async () => {
    const code = (python ? '#' : '//') + 'x'.repeat(180000) + (python ? '\nprint("complete")' : '\nconsole.log("complete");');
    const result = await invoke(name, { code });
    assert.equal(result.is_error, undefined, result.content as string);
    assert.equal(JSON.parse(result.content as string).stdout.trim(), 'complete');
  });

  test(`${name}: nonzero exits keep output and timeout/cancellation stay errors`, async () => {
    const failed = await invoke(name, { code: python ? 'import sys\nprint("diagnostic", file=sys.stderr)\nsys.exit(7)' : 'console.error("diagnostic"); process.exit(7);' });
    assert.equal(failed.is_error, true);
    const value = JSON.parse(failed.content as string);
    assert.equal(value.exitCode, 7);
    assert.equal(value.stage, 'execution');
    assert.match(value.stderr, /diagnostic/);
    const code = python ? 'while True: pass' : 'setInterval(() => {}, 100);';
    const timeout = await invoke(name, { code, timeoutMs: 250 });
    assert.equal(timeout.is_error, true);
    assert.equal(JSON.parse(timeout.content as string).status, 'timed_out');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 250);
    try {
      const cancelled = await withCancellation(controller.signal, () => invoke(name, { code }));
      assert.equal(cancelled.is_error, true);
      assert.equal(JSON.parse(cancelled.content as string).status, 'cancelled');
    } finally { clearTimeout(timer); }
  });
}

test('JavaScript runs CommonJS only when that module mode is selected', async () => {
  const code = 'const os = require("node:os"); console.log(typeof os.platform);';
  const result = await invoke('run_javascript', { code, moduleMode: 'commonjs' });
  assert.equal(result.is_error, undefined);
  assert.equal(JSON.parse(result.content as string).stdout.trim(), 'function');
  const esm = await invoke('run_javascript', { code });
  assert.equal(esm.is_error, true);
  assert.equal(JSON.parse(esm.content as string).stage, 'execution');
  assert.match(JSON.parse(esm.content as string).stderr, /require is not defined/);
});

test('JavaScript supports ESM imports relative to the requested working directory', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'harness-script-import-'));
  try {
    await writeFile(join(cwd, 'fixture.mjs'), 'export const value = 42;');
    const result = await invoke('run_javascript', { code: 'import { value } from "./fixture.mjs"; console.log(value);', cwd });
    assert.equal(result.is_error, undefined, result.content as string);
    assert.equal(stripVTControlCharacters(JSON.parse(result.content as string).stdout).trim(), '42');
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('Python validates the same byte source as execution, including a UTF-8 BOM', async () => {
  const result = await invoke('run_python', { code: '\uFEFFprint("BOM accepted")' });
  assert.equal(result.is_error, undefined, result.content as string);
  const value = JSON.parse(result.content as string);
  assert.equal(value.stdout.trim(), 'BOM accepted');
  assert.equal(value.syntaxValidated, true);
});

test('CommonJS syntax validation rejects ESM imports before earlier statements execute', async () => {
  const result = await invoke('run_javascript', { moduleMode: 'commonjs', code: 'console.log("must-not-run"); import fs from "node:fs";' });
  assert.equal(result.is_error, true);
  const value = JSON.parse(result.content as string);
  assert.equal(value.stage, 'syntax');
  assert.equal(value.stdout, '');
});
