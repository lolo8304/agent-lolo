import { modelResponse } from './support/stream-response.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

for (const flag of [undefined, '--command', '-c']) {
test(`CLI sends ${flag ?? 'interactive'} prompt to the configured endpoint and exits`, { timeout: 10000 }, async () => {
  const prompts: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.url === '/api/tags') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ models: [{ name: 'cli-test' }] }));
      return;
    }
    if (request.url === '/api/generate') { request.resume(); response.end(JSON.stringify({ done: true })); return; }
    let body = '';
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    prompts.push(payload.messages.at(-1).content);
    response.setHeader('content-type', 'application/json');
    modelResponse(response, { id: 'msg_test', model: 'test', content: [{ type: 'text', text: 'CLI works' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }, JSON.parse(body).stream === true);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const directory = await mkdtemp(join(tmpdir(), 'agent-cli-'));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/index.ts', import.meta.url)), ...(flag ? [flag, 'hello'] : [])], {
    cwd: directory,
    env: { ...process.env, HARNESS_HOME: join(directory, '.harness'), MODEL: 'cli-test', VERBOSE: '0', SKILLS: '0', OLLAMA_BASE_URL: `http://127.0.0.1:${address.port}` },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '';
  let errors = '';
  let asked = false;
  let exiting = false;
  child.stdout.on('data', chunk => {
    output += chunk;
    if (!flag && !asked && output.includes('you> ')) {
      asked = true;
      child.stdin.write('hello\n');
    }
    if (!exiting && output.includes('agent> CLI works') && output.endsWith('you> ')) {
      exiting = true;
      child.stdin.end('/exit\n');
    }
  });
  child.stderr.on('data', chunk => { errors += chunk; });
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', resolve);
    });
    assert.equal(code, 0, errors);
    assert.match(output, /Local agent: cli-test/);
    assert.match(output, /agent> CLI works/);
    assert.deepEqual(prompts, ['hello']);
    if (flag) assert.match(output, /input> hello/);
  } finally {
    child.kill();
    await rm(directory, { recursive: true, force: true });
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

}

test('CLI warns when approvals are off and fails before prompting if Ollama is unavailable', async () => {
  const { spawnSync } = await import('node:child_process');
  const state = await mkdtemp(join(tmpdir(), 'harness-start-fail-'));
  const child = spawnSync(process.execPath, [fileURLToPath(new URL('../src/index.ts', import.meta.url))], {
    env: { ...process.env, HARNESS_HOME: state, GUARD_RAILS: 'off', OLLAMA_BASE_URL: 'http://127.0.0.1:1' }, encoding: 'utf8', timeout: 10000,
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /DANGER: GUARD_RAILS=off/);
  assert.match(child.stderr, /BE AWARE OF WHAT YOU ARE DOING/);
  assert.match(child.stderr, /Actions may be irreversible/);
  assert.match(child.stderr, /Ollama is unavailable/);
  assert.doesNotMatch(child.stdout, /you>/);
  await rm(state, { recursive: true, force: true });
});

test('CLI fails before prompting if the configured model is not installed', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ models: [] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const state = await mkdtemp(join(tmpdir(), 'harness-model-fail-'));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/index.ts', import.meta.url))], {
    env: { ...process.env, HARNESS_HOME: state, GUARD_RAILS: 'simple', MODEL: 'missing-model-fixture', OLLAMA_BASE_URL: `http://127.0.0.1:${address.port}` },
  });
  let errors = ''; let output = '';
  child.stderr.on('data', chunk => { errors += chunk; }); child.stdout.on('data', chunk => { output += chunk; });
  try {
    assert.equal(await new Promise(resolve => child.on('exit', resolve)), 1);
    assert.match(errors, /not installed/);
    assert.doesNotMatch(output, /you>/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await rm(state, { recursive: true, force: true }); }
});
