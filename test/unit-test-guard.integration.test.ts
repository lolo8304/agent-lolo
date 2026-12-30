import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(new URL('./support/unit-test-guard.ts', import.meta.url));

async function fixture(source: string, body = 'try { await run(); } catch {}', integration = false) {
  const root = await mkdtemp(join(tmpdir(), 'harness-unit-guard-'));
  try {
    await mkdir(join(root, 'state'));
    await writeFile(join(root, 'package.json'), '{"type":"module"}');
    await writeFile(join(root, 'subject.ts'), source);
    const file = join(root, integration ? 'fixture.integration.test.ts' : 'fixture.test.ts');
    await writeFile(file, `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { run } from './subject.ts';\ntest('calls the subject', async t => { ${body} });\n`);
    const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: join(root, 'state') };
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, ['--import', guard, '--test', file], {
      cwd: root, env, encoding: 'utf8', timeout: 5000,
    });
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('unit guard catches forbidden operations through nested methods even when their errors are swallowed', async () => {
  for (const [source, label] of [
    ['export function run() { return new Service().execute(); } class Service { execute() { return nested(); } } function nested() { setInterval(() => {}, 1000); }', 'setInterval'],
    ['import { setTimeout as delay } from "node:timers/promises"; export async function run() { await delay(1); }', 'timers/promises.setTimeout'],
    ['import { setInterval as every } from "node:timers"; export function run() { every(() => {}, 1000); }', 'timers.setInterval'],
    ['import { scheduler } from "node:timers/promises"; export async function run() { await scheduler.wait(1); }', 'scheduler.wait'],
    ['export function run() { setTimeout(() => {}, 1); }', 'setTimeout'],
    ['export async function run() { await fetch("http://127.0.0.1:0"); }', 'fetch'],
    ['import { request } from "node:http"; export function run() { request("http://127.0.0.1:0"); }', 'http.request'],
    ['import { get } from "node:https"; export function run() { get("https://127.0.0.1:0"); }', 'https.get'],
    ['import { connect } from "node:net"; export function run() { connect(0, "127.0.0.1"); }', 'Socket.connect'],
    ['import { createServer } from "node:net"; export function run() { createServer().listen(0, "127.0.0.1"); }', 'Server.listen'],
    ['import { lookup } from "node:dns/promises"; export async function run() { await lookup("localhost"); }', 'dns/promises.lookup'],
    ['import { Resolver } from "node:dns"; export function run() { new Resolver().resolve("localhost", () => {}); }', 'dns.Resolver.resolve'],
    ['import { createInterface } from "node:readline/promises"; export async function run() { await createInterface({ input: process.stdin }).question("Input?"); }', 'readline/promises.createInterface'],
    ['export function run() { process.stdin.once("data", () => {}); }', 'stdin.once'],
    ['import { spawn } from "node:child_process"; export function run() { spawn(process.execPath, ["-e", ""]); }', 'child_process.spawn'],
    ['export function run() { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1); }', 'Atomics.wait'],
    ['import { Worker } from "node:worker_threads"; export function run() { new Worker("", { eval: true }); }', 'Worker'],
  ]) {
    const result = await fixture(source);
    const output = result.stdout + result.stderr;
    assert.equal(result.error, undefined, output);
    assert.notEqual(result.status, 0, label);
    assert.ok(output.includes(`Unit test guard: ${label}`), output);
  }
});

test('unit guard allows injected fixed results, controlled promises, fake input and mocked timers', async () => {
  const result = await fixture('export async function run(port) { return port.load(); }', `
    const gate = Promise.withResolvers();
    const pending = run({ load: () => gate.promise });
    gate.resolve('fixed result');
    assert.equal(await pending, 'fixed result');
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    let calls = 0;
    const timer = setInterval(() => calls++, 10);
    t.mock.timers.tick(10);
    clearInterval(timer);
    assert.equal(calls, 1);
    const { PassThrough } = await import('node:stream');
    const { createInterface } = await import('node:readline/promises');
    const input = new PassThrough();
    const reader = createInterface({ input });
    try {
      const answer = reader.question('Fixture?');
      input.end('controlled input\\n');
      assert.equal(await answer, 'controlled input');
    } finally { reader.close(); input.destroy(); }
  `);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('controlled integration fixtures are outside the unit guard', async () => {
  const result = await fixture('export async function run() { return "fixture"; }', `assert.equal(await run(), 'fixture');`, true);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
