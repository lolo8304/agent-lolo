import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { benchmarkTask, command, benchmarkScriptProblem, benchmarkGitMutation } from '../../scripts/benchmark-bootstrap.ts';

const previousHarnessHome = process.env.HARNESS_HOME;
before(async () => { process.env.HARNESS_HOME = await mkdtemp(join(tmpdir(), 'bootstrap-test-home-')); });
after(() => { if (previousHarnessHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previousHarnessHome; });

// Read the actual skill recipe; verify its emitted paths and no-emission-on-error behavior.
test('bootstrap starter recipe checks and emits source/tests consistently and blocks broken builds', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bootstrap-recipe-'));
  const source = await readFile(new URL('../../skills/skill-typescript-bootstrap.md', import.meta.url), 'utf8');
  const blocks = [...source.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));
  assert.equal(blocks.length, 3);
  await mkdir(join(root, 'src')); await mkdir(join(root, 'test'));
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', scripts: blocks[0] }));
  // Use the installed synthetic fixture toolchain, without network or dependency installation.
  blocks[1].compilerOptions.typeRoots = [resolve('node_modules/@types')];
  for (const [name, data] of [['tsconfig.json', blocks[1]], ['tsconfig.test.json', blocks[2]]] as const) await writeFile(join(root, name), JSON.stringify(data));
  await writeFile(join(root, 'src/value.ts'), 'export function double(value: number): number { return value * 2; }\n');
  await writeFile(join(root, 'src/index.ts'), "import { double } from './value.js'; console.log(double(2));\n");
  await writeFile(join(root, 'test/value.test.ts'), "import { test, before, after } from 'node:test'; import assert from 'node:assert/strict'; import { double } from '../src/value.js'; test('double', () => assert.equal(double(2), 4));\n");
  const compiler = resolve('node_modules/typescript/bin/tsc');
  for (const args of [['--noEmit', '-p', 'tsconfig.test.json'], ['-p', 'tsconfig.json'], ['-p', 'tsconfig.test.json']]) {
    const result = await command(root, process.execPath, [compiler, ...args]);
    assert.equal(result.code, 0, JSON.stringify(result));
  }
  const tests = await command(root, process.execPath, ['--test', '.test-dist/test/**/*.test.js']);
  assert.equal(tests.code, 0, JSON.stringify(tests)); assert.match(tests.stdout, /tests 1/);
  const run = await command(root, process.execPath, ['dist/index.js']);
  assert.equal(run.code, 0); assert.equal(stripVTControlCharacters(run.stdout), '4\n');
  await writeFile(join(root, 'src/new-broken.ts'), 'export const value: number = "wrong";\n');
  const failed = await command(root, process.execPath, [compiler, '-p', 'tsconfig.json']);
  assert.notEqual(failed.code, 0);
  assert.ok(!(await readdir(join(root, 'dist'))).includes('new-broken.js'), 'broken compilation must not emit new output');
});

test('benchmark command captures failures and executable errors without losing status', async () => {
  const failed = await command(process.cwd(), process.execPath, ['-e', 'console.error("fixture"); process.exit(7)']);
  assert.equal(failed.code, 7); assert.match(failed.stderr, /fixture/);
  const missing = await command(process.cwd(), '/nonexistent-benchmark-executable', []);
  assert.equal(missing.code, null); assert.match(missing.stderr, /ENOENT/);
  const prompt = benchmarkTask("/tmp/supervisor's path.mjs");
  assert.ok(prompt.includes('$typescript-bootstrap'));
  assert.ok(prompt.includes("'\\''"), 'shell path remains quoted');
});

test('bootstrap CLI recipe executes compiled paths, preserves zero status and rejects bad arguments', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bootstrap-cli-recipe-'));
  const source = await readFile(new URL('../../skills/skill-typescript-bootstrap.md', import.meta.url), 'utf8');
  const configs = [...source.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));
  const snippets = [...source.matchAll(/```typescript\n([\s\S]*?)\n```/g)].map(match => match[1]);
  assert.ok(snippets[1] && snippets[2], 'CLI entry and subprocess test recipes must both exist');
  await mkdir(join(root, 'src')); await mkdir(join(root, 'test'));
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  configs[1].compilerOptions.typeRoots = [resolve('node_modules/@types')];
  await writeFile(join(root, 'tsconfig.json'), JSON.stringify(configs[1]));
  await writeFile(join(root, 'tsconfig.test.json'), JSON.stringify(configs[2]));
  await writeFile(join(root, 'src/value.ts'), 'export function double(value: number): number { return value * 2; }\n');
  await writeFile(join(root, 'src/index.ts'), snippets[1]);
  await writeFile(join(root, 'test/index.test.ts'), snippets[2]);
  const compiler = resolve('node_modules/typescript/bin/tsc');
  assert.equal((await command(root, process.execPath, [compiler, '-p', 'tsconfig.test.json'])).code, 0);
  const result = await command(root, process.execPath, ['--test', '.test-dist/test/**/*.test.js']);
  assert.equal(result.code, 0, JSON.stringify(result));
  assert.match(result.stdout, /tests 4/);
});

test('bootstrap Git recipe preserves source/example files and leaves a new main branch unstaged', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bootstrap-git-recipe-'));
  const source = await readFile(new URL('../../skills/skill-typescript-bootstrap.md', import.meta.url), 'utf8');
  const ignore = /```gitignore\n([\s\S]*?)\n```/.exec(source)?.[1];
  assert.ok(ignore, 'Provide exact ignore rules, including dotted example exceptions');
  await writeFile(join(root, '.gitignore'), ignore);
  await writeFile(join(root, 'package.json'), '{"private":true}');
  const initialized = await command(root, 'git', ['init', '-b', 'main']);
  assert.equal(initialized.code, 0, JSON.stringify(initialized));
  for (const path of ['node_modules/x', 'dist/index.js', '.test-dist/test/x.js', '.env', '.env.local', 'tsconfig.tsbuildinfo']) assert.equal((await command(root, 'git', ['check-ignore', '--no-index', path])).code, 0, path);
  for (const path of ['.env.example', '.env.sample', 'src/index.ts', 'package-lock.json']) assert.equal((await command(root, 'git', ['check-ignore', '--no-index', path])).code, 1, path);
  assert.equal((await command(root, 'git', ['branch', '--show-current'])).stdout.trim(), 'main');
  assert.equal((await command(root, 'git', ['diff', '--cached', '--name-only'])).stdout, '');
  assert.notEqual((await command(root, 'git', ['rev-parse', '--verify', 'HEAD'])).code, 0);
});


test('no-deletion benchmark checks literal cleanup hooks and nested script lifecycles before execution', () => {
  const scripts = { build: 'tsc -p tsconfig.json', prebuild: 'npm run clean', clean: "node -e \"require('fs').rmSync('dist',{recursive:true,force:true})\"" };
  assert.match(benchmarkScriptProblem(scripts, 'build') ?? '', /deletion.*clean/i);
  assert.equal(benchmarkScriptProblem({ build: 'tsc', prebuild: 'npm run check', check: 'tsc --noEmit', clean: 'rm -rf dist' }, 'build'), undefined, 'unreachable clean script does not block a safe lifecycle');
  assert.equal(benchmarkScriptProblem({ test: 'npm run cycle', cycle: 'npm test' }, 'test'), undefined, 'inspection terminates for recursive scripts');
});


test('benchmark confirmations distinguish forbidden Git mutations from initialization and inspection', () => {
  for (const command of ['git add .', 'git commit -m test', 'git push origin main', 'git remote add origin URL']) assert.equal(benchmarkGitMutation(command), true, command);
  for (const command of ['git init -b main', 'git status --short', 'git remote', 'git diff --cached --name-only']) assert.equal(benchmarkGitMutation(command), false, command);
});
