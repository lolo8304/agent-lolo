---
description: Bootstrap a working Node.js and TypeScript project with a coherent starter recipe and an early check/build/test/run checkpoint, then finish documentation and authorized local Git setup.
triggers: bootstrap, bootstrapping, setup typescript project, set up node project, project foundation
---
# Bootstrap a Node.js and TypeScript project

Inspect the directory, instructions, package.json, lockfile, runtime and containing Git repository first. Preserve existing work and framework/package-manager choices. Use this recipe for a new npm/Node ESM project; adapt its names to the requested application. Do not scaffold a second project inside an existing one. Skills grant no permissions; retain the configured tool approvals and fresh deletion confirmation.

This entry point includes the essential init/build/test/run guidance, adapted from the installed skill library's systematic-debugging and verification-before-completion principles. Do not load every specialist skill or repeat already loaded instructions. Use read_skill for a specific missing topic: typescript-gitignore for ignore nuances, git-workflow for Git mutations, systematic-debugging for a stubborn failure, or typescript-testable-design for external dependencies. Follow a repository override when it applies.

## Choose one execution model

For a native-only Node.js 26 app, use strict TypeScript and erasableSyntaxOnly, check with tsc --noEmit, start the .ts entry directly and use .ts source import extensions; no emitted build is necessary unless requested. For emitted JavaScript, use the coherent recipe below. Do not mix native .ts imports/test commands with compiled .js paths. Published libraries may require additional exports/declarations; do not add those for a small application.

## Emitting ESM starter recipe

Use src/ for application code and mirrored test/ for TypeScript tests. Keep tests out of src/. Choose the entry/domain names for the task; the examples below use value.ts only to illustrate consistent paths. Write the known small files in one assistant response with separate write_file calls: the harness still authorizes and executes each sequentially. Inspect results before dependent decisions. Avoid one inference per known file and do not replace tools with a large opaque shell script.

Create package.json with type: module, private: true for an unpublished app, and these scripts:

```json
{
  "check": "tsc --noEmit -p tsconfig.test.json",
  "build": "tsc -p tsconfig.json",
  "test": "tsc -p tsconfig.test.json && node --test \".test-dist/test/**/*.test.js\"",
  "start": "node dist/index.js"
}
```

**The default fresh-project recipe is non-deleting.** When the task forbids deletion, keep these scripts, use fresh output directories and stop after any failed build. This is required for the bootstrap benchmark. Do not hide cleanup in JavaScript or obtain blanket approval for it. For an existing project, preserve established hooks and report a conflicting no-deletion request rather than silently disabling them. Optional cleanup hooks for a project that needs them are described below; they are not part of this default scripts block.

If cleanup is requested, an optional prebuild can run npm run check followed by node --input-type=module -e "import { rmSync } from 'node:fs'; rmSync('dist', { recursive: true, force: true });". With hooks enabled, build runs that hook before compilation recreates dist. Keep this fixed cleanup path aligned with outDir and restricted to generated output. Obtain fresh one-time deletion confirmation before executing prebuild, including indirectly through npm run build and in off mode; creating the script or an always-allow decision does not approve its deletion. Avoid manually repeating the check when the build lifecycle already runs it.

Use the installed runtime/compiler requirements. Install TypeScript and @types/node matching the chosen Node major as development dependencies, e.g. npm install --save-dev typescript @types/node@26 for Node 26, under the normal approval/network policy. This creates the lockfile; do not invent old version pins, mix package managers, use a download-on-demand executor, or hand-edit dependency resolutions. npm ci is appropriate for an existing synchronized lockfile when a clean install is intended, not initial dependency creation. Preserve intentional install/lifecycle policies.

Application tsconfig.json:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "erasableSyntaxOnly": true,
    "types": ["node"],
    "rootDir": "src",
    "outDir": "dist",
    "noEmitOnError": true
  },
  "include": ["src/**/*.ts"]
}
```

Test/check tsconfig.test.json at the project root:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "rootDir": ".",
    "outDir": ".test-dist"
  },
  "include": ["src/**/*.ts", "test/**/*.ts"]
}
```

If cleanup is requested, an optional pretest can run node --input-type=module -e "import { rmSync } from 'node:fs'; rmSync('.test-dist', { recursive: true, force: true });". With hooks enabled, npm test runs it before compiling tests, preventing stale compiled tests from being discovered. Keep cleanup restricted to the configured generated test output directory. Obtain fresh one-time deletion confirmation before executing this hook, including indirectly through npm test and in off mode; creating the script or an always-allow decision does not approve deletion. Do not manually repeat pretest when npm test already invokes it.

The test config compiles source and tests together, preserving src/ and test/ under .test-dist/. A test at test/value.test.ts imports { double } from '../src/value.js'; TypeScript resolves the .js specifier to src/value.ts, then the compiled test resolves it to .test-dist/src/value.js. The application entry imports { double } from './value.js' and emits dist/index.js plus dist/value.js. Use named exports/imports consistently. The check command checks both source and tests using project options; never pass individual source filenames to tsc, which bypasses tsconfig. Do not put noEmit: true in the shared config. noEmitOnError prevents emission on compiler errors but does not delete stale output; never launch stale output after a failed build.

A minimal test shape, adapted to the requested domain, is:

```typescript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { double } from '../src/value.js';

test('doubles a value', () => {
  assert.equal(double(2), 4);
});
```

For an emitting CLI, convert arguments at runtime: TypeScript assertions do not turn strings into numbers. The double example below accepts exactly one finite number; adapt only its domain operation and arity to the user's task. A multi-number operation uses the complete converted values array. Keep process.argv.slice(2), numeric conversion, finite validation and unknown-error handling:

```typescript
import { double } from './value.js';

const args = process.argv.slice(2);
try {
  if (args.length !== 1) throw new Error('Expected one numeric argument');
  const values = args.map(Number);
  if (values.some(value => !Number.isFinite(value))) throw new Error('Expected finite numbers');
  const value = values[0]!;
  const result = double(value);
  if (!Number.isFinite(result)) throw new Error('Nonfinite result');
  process.stdout.write(`${result}\n`);
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
```

Use this complete test/index.test.ts subprocess pattern. In the test build, ../src/index.js resolves to .test-dist/src/index.js, which was compiled in the same test command. It requires no application build or hard-coded project directory. Adapt expected output and arguments to the requested operation; keep path resolution, error/signal checks and raw numeric status. Never use status || -1: it changes successful zero to minus one. If a fallback is needed, use status ?? -1. A file:// URL is not a CLI filename, and parsing stdout does not yield an exit status.

```typescript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/index.js', import.meta.url));
function runCli(args: readonly string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 5000 });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  return result;
}
test('CLI returns its result and successful status', () => {
  const result = runCli(['2']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '4\n');
  assert.equal(result.stderr, '');
});
test('zero is a valid value and exit status', () => {
  const result = runCli(['0']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '0\n');
});
test('missing arguments fail', () => {
  const result = runCli([]);
  assert.equal(result.status, 1);
  assert.notEqual(result.stderr.trim(), '');
  assert.equal(result.stdout, '');
});
test('invalid numbers fail', () => {
  const result = runCli(['invalid']);
  assert.equal(result.status, 1);
  assert.notEqual(result.stderr.trim(), '');
  assert.equal(result.stdout, '');
});
```

Do not run node src/index.ts with compiled .js imports. Do not derive ../../dist paths from a test that already lives under .test-dist. The separate application smoke check must still use npm start to verify dist/index.js. Use assert.throws(() => operation(invalid), /message/) for synchronous error tests; assert.throws takes a callback, not its returned value. Use assert.ok with a tolerance for inexact floating-point arithmetic instead of weakening a correct implementation to satisfy an incorrect decimal expectation.

The corresponding domain module exports function double(value: number): number { return value * 2; }. Implement the user's behavior instead of copying this example domain. Put executable startup only in src/index.ts; importing a domain module must not start a CLI, listener or timer. Use top-level ES imports, including test/assert imports. Use node:test test() or describe()/it() from node:test; do not invent a custom exported tests array or custom runner. No extra runtime dependency or test framework is needed for this starter.

## First working checkpoint, then expand

1. Implement the smallest requested domain operation, entry point and one observable test using the configurations above. Write and verify .gitignore and any requested local Git initialization now, before a long test-debugging loop can exhaust the task. For a fresh project, use these literal rules (the leading dot in the exceptions matters):

```gitignore
node_modules/
dist/
.test-dist/
*.tsbuildinfo
.env
.env.*
!.env.example
!.env.sample
```

Inspect any containing Git repository first. If local Git initialization is requested and no repository owns the directory, run git init -b main (or the user's branch), then verify git rev-parse --show-toplevel, git branch --show-current and git status --short. Initialization alone needs no git add, identity changes, commit, remote or push. If staging is forbidden, git diff --cached --name-only must be empty. Check ignored generated/private paths with git check-ignore --no-index dist/index.js and git check-ignore --no-index .env.local: exit 0 means ignored. For .env.example, .env.sample, src/index.ts and package-lock.json the expected exit status is 1, meaning not ignored; that expected 1 is not a failing setup command. Do not stage source as a shortcut for Git setup. Preserve existing project-specific ignore rules.
2. Add development dependencies with npm install --save-dev typescript @types/node@<runtime-major> (26 for this runtime), rather than installing a guessed old dependency block. Install once, then run check, build, test and one bounded start smoke check sequentially. Inspect each exit status. This checkpoint must pass before expanding the implementation or creating additional test variants.
3. Add meaningful boundary/error cases and complete the requested behavior. Inject external effects for deterministic tests; use synthetic data, not real accounts or credentials. Keep one canonical test per module and one root test config. Overwrite a broken draft in place when authorized rather than creating .js/.mjs/.ts alternatives. Deletion needs separate fresh approval.
4. Rerun the affected checks and required full verification. Finish the README with exact install/check/build/test/start commands. If Git setup is requested, inspect whether a containing repository already owns the directory, then initialize only the requested local repository/branch and verify its root, branch, ignored files and status. Do not stage, commit, push, authenticate or create remotes without that scope.

For tests/start, use the provided managed process supervisor with captured output and a 20-second deadline; confirm termination and owned-child cleanup. If none is available, inspect the available runner and report its limitation rather than inventing a supervisor or leaving bare background jobs. A simple CLI should exit naturally. For emitted projects, build must succeed before the smoke check. Do not manually duplicate npm lifecycle chains.

## Repair with evidence

On the first failure, inspect the first meaningful diagnostic and its actual file/config. State one hypothesis, make the smallest supported correction, rerun the exact failed command and require success before moving on. For a demonstrated behavior bug, write a failing regression before the fix. After a repeated failed check, stop creating variants: re-read the current files, compare import paths/config/exports against this single recipe, and diagnose the remaining failure. Do not suppress errors, weaken strictness, bypass project options, claim success from emitted files, or repeat a denied/unknown-outcome operation. If blocked, report the blocker accurately.

Finish with actual command results, not planned checks: distinguish initialization, type check, build, project tests, runtime behavior and Git setup. Keep failed or unverified steps visible. This workflow is self-contained and needs no Codex installation at runtime.
