import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLISession } from './support/cli-session.ts';
import { modelResponse } from './support/stream-response.ts';
import { Session } from '../src/features/sessions/index.ts';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
for (const enabled of ['1', '0']) {
  test(`CLI telemetry=${enabled} persists only metadata and reporting needs no Ollama connection`, { timeout: 15000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'telemetry-cli-')); const home = join(root, 'state');
    await mkdir(join(root, 'skills'));
    await writeFile(join(root, 'skills/skill-probe.md'), '---\ndescription: Fixture workflow\n---\nSECRET_BODY');
    let requests = 0;
    const server = createServer(async (request, response) => {
      request.resume(); response.setHeader('content-type', 'application/json');
      if (request.url === '/api/tags') { response.end(JSON.stringify({ models: [{ name: 'telemetry-test' }] })); return; }
      if (request.url === '/api/generate') { response.end('{"done":true}'); return; }
      if (request.url === '/api/ps') { response.end('{"models":[]}'); return; }
      requests++;
      modelResponse(response, { id: 'msg_test', model: 'telemetry-test', content: [{ type: 'text', text: 'SECRET_ANSWER' }], stop_reason: 'end_turn', usage: { input_tokens: 11, output_tokens: 3 } }, false);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    const env = { ...process.env, HARNESS_HOME: home, EXECUTION_PROFILE: 'standard', CONTEXT_WINDOW: '', MODEL: 'telemetry-test', VERBOSE: '0', SKILLS: '1', TELEMETRY: enabled, OLLAMA_BASE_URL: `http://127.0.0.1:${address.port}` };
    const cli = new CLISession(root, env);
    try {
      await cli.nextPrompt(0); const from = cli.text.length;
      cli.send('Use $probe SECRET_PROMPT'); await cli.nextPrompt(from);
      assert.equal(await cli.exit(), 0, cli.errors);
      const [id] = await readdir(join(home, 'sessions')); assert.ok(id);
      const path = join(home, 'sessions', id, 'telemetry.jsonl');
      if (enabled === '1') {
        const text = await readFile(path, 'utf8'); assert.doesNotMatch(text, /SECRET_/);
        const events = text.trim().split('\n').map(line => JSON.parse(line));
        assert.ok(events.some(event => event.type === 'skill' && event.data.skill === 'probe' && event.data.selection === 'explicit'));
        assert.ok(events.some(event => event.name === 'model' && event.type === 'span.end' && event.data.usage.input === 11));
        assert.ok(events.some(event => event.type === 'configuration' && event.data.configuration.settings.model === 'telemetry-test'));
      } else await assert.rejects(readFile(path), /ENOENT/);
      const reported = spawnSync(process.execPath, [entry, '--telemetry', id], { cwd: root, env: { ...env, OLLAMA_BASE_URL: 'http://127.0.0.1:1' }, encoding: 'utf8', timeout: 5000 });
      assert.equal(reported.status, 0, reported.stderr);
      assert.match(reported.stdout, enabled === '1' ? /Reported tokens: input 11, output 3/ : /Telemetry unavailable/);
      assert.doesNotMatch(reported.stdout, /SECRET_/); assert.equal(requests, 1);
    } finally { await cli.dispose(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
  });
}

test('reporting an older session does not create historical metrics or require a model', async () => {
  const home = await mkdtemp(join(tmpdir(), 'telemetry-legacy-'));
  try {
    const session = await Session.open({ home, model: 'old' });
    await session.save([{ role: 'user', content: 'task' }, { role: 'assistant', content: 'answer' }]);
    const report = spawnSync(process.execPath, [entry, '--telemetry', session.data.id], { cwd: home, env: { ...process.env, HARNESS_HOME: home, OLLAMA_BASE_URL: 'http://127.0.0.1:1' }, encoding: 'utf8', timeout: 5000 });
    assert.equal(report.status, 0, report.stderr); assert.match(report.stdout, /Telemetry unavailable/);
    assert.deepEqual(await readdir(join(home, 'sessions', session.data.id)), ['context.json']);
  } finally { await rm(home, { recursive: true, force: true }); }
});
