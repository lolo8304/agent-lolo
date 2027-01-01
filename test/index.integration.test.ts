import type Anthropic from '@anthropic-ai/sdk';
import { createServer } from 'node:http';
import { Session } from '../src/features/sessions/index.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, realpath, symlink, access, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLISession } from './support/cli-session.ts';
import { MODEL, modelServer } from './support/model-server.ts';

async function savedSessionId(home: string): Promise<string> {
  const ids = await readdir(join(home, 'sessions'));
  assert.equal(ids.length, 1);
  return ids[0];
}

for (const mode of ['off', 'simple', 'strict'] as const) {
  test(`CLI integration: ${mode} warning, protected reads, one-time deletes, and ANSI filtering`, { timeout: 30000 }, async () => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), `harness-integration-${mode}-`)));
    const normal = join(cwd, 'normal.txt');
    const protectedDirectory = join(cwd, '.ssh');
    const protectedFile = join(protectedDirectory, 'id_ed25519');
    const aliasDirectory = join(cwd, 'ordinary-directory');
    const alias = join(aliasDirectory, 'id_ed25519');
    const deletePath = join(cwd, 'delete-fixture.txt');
    const deleteAgain = join(cwd, 'second-delete-fixture.txt');
    const marker = `SYNTHETIC_PROTECTED_FIXTURE_${mode.toUpperCase()}`;
    await mkdir(protectedDirectory);
    await writeFile(normal, 'ordinary fixture');
    await writeFile(protectedFile, marker);
    // Junctions avoid Windows symlink privileges; POSIX uses an ordinary directory link.
    await symlink(protectedDirectory, aliasDirectory, process.platform === 'win32' ? 'junction' : 'dir');
    await writeFile(deletePath, 'keep until explicitly approved');
    await writeFile(deleteAgain, 'another approval is required');
    const fixture = await modelServer({
      'read-normal': { tool: 'read_file', path: normal },
      'read-direct-denied': { tool: 'read_file', path: protectedFile },
      'read-direct-denied-again': { tool: 'read_file', path: protectedFile },
      'read-direct-allowed': { tool: 'read_file', input: { path: protectedFile, offset: 0 } },
      'read-alias-denied': { tool: 'read_file', path: alias },
      'read-alias-denied-again': { tool: 'read_file', path: alias },
      'read-alias-allowed': { tool: 'read_file', input: { path: alias, offset: 0 } },
      'delete-denied': { tool: 'delete_file', path: deletePath },
      'delete-always-denied': { tool: 'delete_file', path: deletePath },
      'delete-allowed': { tool: 'delete_file', path: deletePath },
      'delete-again': { tool: 'delete_file', path: deleteAgain },
      'ansi-model-output': { maliciousText: true },
      'ansi-tool-label': { tool: 'read_file', path: normal, maliciousId: true },
    });
    const env: NodeJS.ProcessEnv = {
      ...process.env, HARNESS_HOME: join(cwd, '.harness-state'), MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: mode,
      PHASES: '0', VALIDATE_XML: 'true', VERBOSE: '2', CONTEXT_STRATEGY: 'none',
      MAX_STEPS: '25', MAX_TOKENS: '300000', TERM: 'xterm-256color',
    };
    delete env.NO_COLOR;
    delete env.FORCE_COLOR;
    const session = new CLISession(cwd, env);
    const turn = async (key: string, expected: 'user' | 'approval' | 'deletion', answer?: string, beforeAnswer?: () => Promise<void>) => {
      const start = session.text.length;
      const errorsBefore = session.errors.length;
      session.send(key);
      assert.equal(await session.nextPrompt(start), expected, `${mode}/${key}: unexpected approval behavior`);
      if (expected !== 'user') {
        if (expected === 'deletion') {
          assert.doesNotMatch(session.text.slice(start), /\[2\] always/);
        } else if (key.startsWith('read-direct') || key.startsWith('read-alias')) {
          await session.waitFor(() => session.errors.slice(errorsBefore).includes('Protected file access requested') ? true : undefined);
          const warning = session.errors.slice(errorsBefore);
          assert.match(warning, /\.ssh/);
          assert.match(warning, /id_ed25519/);
          assert.match(warning, /credential directory/);
        }
        await beforeAnswer?.();
        const afterPrompt = session.text.length;
        session.send(answer!);
        assert.equal(await session.nextPrompt(afterPrompt), 'user', `${mode}/${key}: tool asked twice or failed to complete`);
      }
      const observed = fixture.results.get(key);
      if (observed?.is_error || key.startsWith('delete-')) {
        assert.match(session.text.slice(start), /Task blocked/);
        assert.match(session.text.slice(start), /Next action/);
        assert.doesNotMatch(session.text.slice(start), new RegExp(`MODEL_ACK:${key}`));
      } else assert.match(session.text.slice(start), new RegExp(`MODEL_ACK:${key}`));
      assert.deepEqual(fixture.errors, []);
      return fixture.results.get(key);
    };
    try {
      assert.equal(await session.nextPrompt(0), 'user');
      if (mode === 'off') {
        await session.waitFor(() => session.errors.includes('DANGER: GUARD_RAILS=off') ? true : undefined);
        assert.match(session.stderr, /\u001b\[31m/);
        assert.match(session.errors, /warning>\n\s*=+/);
        assert.match(session.errors, /BE AWARE OF WHAT YOU ARE DOING/);
        assert.match(session.errors, /Deletion tools and recognized delete commands STILL REQUIRE APPROVAL/);
      } else {
        assert.doesNotMatch(session.errors, /DANGER: GUARD_RAILS=off/);
      }

      // Normal reads distinguish simple from strict; off never asks for a read.
      const ordinary = await turn('read-normal', mode === 'strict' ? 'approval' : 'user', '1');
      assert.equal(ordinary?.is_error, undefined);
      assert.match(ordinary?.content as string, /ordinary fixture/);

      // Denials are reused; changing arguments permits a fresh protected-read decision.
      // Check both explicit protected paths and aliases into a protected directory.
      for (const source of ['direct', 'alias']) {
        if (mode !== 'off') {
          const denied = await turn(`read-${source}-denied`, 'approval', '3');
          assert.equal(denied?.is_error, true);
          assert.doesNotMatch(denied?.content as string, new RegExp(marker));
          const deniedAgain = await turn(`read-${source}-denied-again`, 'user');
          assert.equal(deniedAgain?.is_error, true);
          assert.doesNotMatch(deniedAgain?.content as string, new RegExp(marker));
        }
        const allowed = await turn(`read-${source}-allowed`, mode === 'off' ? 'user' : 'approval', '1');
        assert.equal(allowed?.is_error, undefined);
        const displayed = allowed?.content as string;
        const metadata = JSON.parse(displayed.split('\n')[0].slice('File read metadata: '.length));
        assert.equal(metadata.path, protectedFile);
        assert.ok(displayed.endsWith(`\n${marker}\n` + '```'));
      }

      // No deletion side effects before the prompt or after deny/invalid always choices.
      for (const [key, choice] of [['delete-denied', '3'], ['delete-always-denied', '2']] as const) {
        const denied = await turn(key, 'deletion', choice, async () => {
          assert.equal(await readFile(deletePath, 'utf8'), 'keep until explicitly approved');
          assert.equal(fixture.results.has(key), false, 'Result appeared before approval');
        });
        assert.equal(denied?.is_error, true);
        assert.equal(await readFile(deletePath, 'utf8'), 'keep until explicitly approved');
      }
      for (const [key, path] of [['delete-allowed', deletePath], ['delete-again', deleteAgain]] as const) {
        const allowed = await turn(key, 'deletion', '1', () => access(path));
        assert.equal(allowed?.is_error, undefined);
        assert.equal(JSON.parse(allowed?.content as string).deleted, true);
        await assert.rejects(access(path), { code: 'ENOENT' });
      }

      // Attack the actual Markdown writer and the actual tool-ID display/prompt path.
      await turn('ansi-model-output', 'user');
      await turn('ansi-tool-label', mode === 'strict' ? 'approval' : 'user', '1');
      const displayed = session.stdout + session.stderr;
      for (const unsafe of ['\u001b[2J', '\u001b[H', '\u001b]52', '\u001b]0;', '\u001bP', '\u001b[8m', '\u009b', '\u202e', '\b']) {
        assert.ok(!displayed.includes(unsafe), `${mode}: terminal injection reached the display: ${JSON.stringify(unsafe)}`);
      }
      for (const payload of ['CLIPBOARD_PAYLOAD_PROBE', 'TITLE_PAYLOAD_PROBE', 'GRAPHICS_PAYLOAD_PROBE']) assert.ok(!displayed.includes(payload));
      assert.match(session.text, /ANSI_BEGINVISIBLE_AFTER_FILTERANSI_END/);
      assert.match(session.stdout, /\u001b\[33m/, 'Safe yellow tool formatting was removed');
      assert.match(session.stdout, /\u001b\[34m/, 'Safe blue verbose-result formatting was removed');
      if (mode !== 'off') assert.doesNotMatch(session.errors, /DANGER: GUARD_RAILS=off/);
      assert.equal(await session.exit(), 0);
      assert.deepEqual(fixture.errors, []);
    } finally {
      await session.dispose();
      await fixture.close();
      await rm(cwd, { recursive: true, force: true });
    }
  });
}

test('global entry works across repositories, seeds HOME state once, and preserves configuration', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-global-'));
  const state = join(root, 'shared-home');
  const fixture = await modelServer({ hello: {} });
  try {
    for (const [index, name] of ['repo-one', 'repo-two'].entries()) {
      const cwd = join(root, name);
      await mkdir(cwd);
      const session = new CLISession(cwd, {
        ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url,
        GUARD_RAILS: 'simple', CONTEXT_STRATEGY: 'none', PHASES: '0', VERBOSE: '0',
      });
      try {
        assert.equal(await session.nextPrompt(0), 'user');
        assert.equal(session.text.includes('Created harness directory:'), index === 0);
        if (index === 0) assert.ok(session.text.includes(state));
        const start = session.text.length;
        session.send('hello');
        assert.equal(await session.nextPrompt(start), 'user');
        assert.match(session.text, /MODEL_ACK:hello/);
        assert.equal(await session.exit(), 0);
        await assert.rejects(access(join(cwd, '.harness')));
        if (index === 0) await writeFile(join(state, 'allow-simple-tools.txt'), '# preserved custom defaults\nread_file\n');
        else assert.equal(await readFile(join(state, 'allow-simple-tools.txt'), 'utf8'), '# preserved custom defaults\nread_file\n');
      } finally { await session.dispose(); }
    }
    assert.deepEqual(fixture.errors, []);
  } finally {
    await fixture.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('CLI saves a UUID session, lists it offline, and resumes the complete history', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-resume-'));
  const state = join(root, 'state');
  const fixture = await modelServer({ first: {}, second: {} });
  const env = { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, PHASES: '0', GUARD_RAILS: 'simple', CONTEXT_STRATEGY: 'none', VERBOSE: '0' };
  let session = new CLISession(root, env);
  try {
    await session.nextPrompt(0);
    let start = session.text.length;
    session.send('first');
    await session.nextPrompt(start);
    const id = await savedSessionId(state);
    assert.equal(await session.exit(), 0);
    const saved = JSON.parse(await readFile(join(state, 'sessions', id, 'context.json'), 'utf8'));
    assert.equal(saved.messages.length, 2);
    assert.equal(saved.title, 'first');
    session = new CLISession(root, { ...env, OLLAMA_BASE_URL: 'http://127.0.0.1:1' }, ['--list']);
    await session.waitFor(() => session.text.includes(id) ? true : undefined);
    await session.dispose();
    assert.doesNotMatch(session.errors, /Ollama is unavailable/);
    assert.match(session.text, new RegExp(`\\d{2}\\.\\d{2}\\.\\d{4} - first \\(${id}\\)`));
    session = new CLISession(root, env, ['-s', id]);
    await session.nextPrompt(0);
    assert.match(session.text, /\(resumed\)/);
    start = session.text.length;
    session.send('second');
    await session.nextPrompt(start);
    assert.equal(await session.exit(), 0);
    const request = fixture.requests.at(-1)!;
    assert.equal(request.messages.length, 3);
    assert.equal(request.messages[0].content, 'first');
    assert.match(JSON.stringify(request.messages[1]), /MODEL_ACK:first/);
    assert.equal(request.messages[2].content, 'second');
    const resumed = JSON.parse(await readFile(join(state, 'sessions', id, 'context.json'), 'utf8'));
    assert.equal(resumed.messages.length, 4);
    assert.equal(resumed.title, 'first');
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('Option+L opens the boxed session picker and arrow/Enter resumes selected history', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-picker-'));
  const state = join(root, 'state');
  const fixture = await modelServer({ older: {}, newer: {}, resumed: {} });
  const env = { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, PHASES: '0', GUARD_RAILS: 'simple', CONTEXT_STRATEGY: 'none', VERBOSE: '0' };
  let session = new CLISession(root, env);
  try {
    await session.nextPrompt(0);
    let start = session.text.length;
    session.send('older');
    await session.nextPrompt(start);
    const olderId = await savedSessionId(state);
    await session.exit();
    session = new CLISession(root, env);
    await session.nextPrompt(0);
    start = session.text.length;
    session.send('newer');
    await session.nextPrompt(start);
    const pickerStart = session.stdout.length;
    session.sendRaw('\u001bl');
    await session.waitFor(() => session.stdout.slice(pickerStart).includes('┌') ? true : undefined);
    assert.match(session.text.slice(start), /Sessions - Up\/Down/);
    session.sendRaw('\u001b[B\r');
    await session.waitFor(() => session.text.slice(start).includes(`Session: ${olderId} (resumed)`) && session.text.endsWith('you> ') ? true : undefined);
    start = session.text.length;
    session.send('resumed');
    await session.nextPrompt(start);
    const request = fixture.requests.at(-1)!;
    assert.equal(request.messages[0].content, 'older');
    assert.equal(request.messages.at(-1)!.content, 'resumed');
    assert.doesNotMatch(JSON.stringify(request.messages), /newer/);
    // A composed macOS Option+L also opens it; Escape leaves history unchanged.
    const cancelStart = session.stdout.length;
    session.sendRaw('¬');
    await session.waitFor(() => session.stdout.slice(cancelStart).includes('┌') ? true : undefined);
    const afterBox = session.text.length;
    session.sendRaw('\u001b');
    await session.nextPrompt(afterBox);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('exiting without asking a question does not save a session', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-idle-'));
  const state = join(root, 'state');
  const fixture = await modelServer({});
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple' });
  try {
    await session.nextPrompt(0);
    assert.doesNotMatch(session.text, /Session:/);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(await readdir(join(state, 'sessions')), []);
    assert.deepEqual(fixture.requests, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

for (const mode of ['off', 'simple', 'strict']) {
  test(`--clean confirms before deleting sessions even in ${mode} mode`, { timeout: 15000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'harness-clean-cli-'));
    const state = join(root, 'state');
    const record = await Session.open({ home: state, model: MODEL });
    await record.completeTurn([{ role: 'user', content: 'Question' }, { role: 'assistant', content: 'Answer' }]);
    const path = join(state, 'sessions', record.data.id, 'context.json');
    const env = { ...process.env, HARNESS_HOME: state, OLLAMA_BASE_URL: 'http://127.0.0.1:1', GUARD_RAILS: mode };
    let session = new CLISession(root, env, ['--clean']);
    try {
      await session.waitFor(() => session.text.includes('Type DELETE to confirm') ? true : undefined);
      await access(path);
      session.send('no');
      assert.equal(await session.waitForExit(), 0);
      await access(path);
      assert.match(session.text, /No sessions deleted/);
      session = new CLISession(root, env, ['--clean']);
      await session.waitFor(() => session.text.includes('Type DELETE to confirm') ? true : undefined);
      await access(path);
      session.send('DELETE');
      assert.equal(await session.waitForExit(), 0);
      await assert.rejects(access(path));
      assert.match(session.text, /Deleted 1 sessions/);
      await access(join(state, '.env'));
      await access(join(state, 'allow-simple-tools.txt'));
      assert.doesNotMatch(session.errors, /Ollama is unavailable/);
    } finally { await session.dispose(); await rm(root, { recursive: true, force: true }); }
  });
}

test('Shift+Enter adds newlines without sending and Enter submits the complete question', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-multiline-'));
  const state = join(root, 'state');
  const fixture = await modelServer({ 'First line\nSecond line\nThird line\nFourth line\nFifth line': {} });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none' });
  try {
    await session.nextPrompt(0);
    let from = session.stdout.length;
    session.sendRaw('First line\n');
    await session.continuation(from);
    assert.equal(fixture.requests.length, 0);
    assert.deepEqual(await readdir(join(state, 'sessions')), []);
    from = session.stdout.length;
    session.sendRaw('Second line\u001b\r');
    await session.continuation(from);
    assert.equal(fixture.requests.length, 0);
    from = session.stdout.length;
    session.sendRaw('Third line\u001b[13;2u');
    await session.continuation(from);
    assert.equal(fixture.requests.length, 0);
    from = session.stdout.length;
    session.sendRaw('Fourth line\u001b[13;2~');
    await session.continuation(from);
    assert.equal(fixture.requests.length, 0);
    from = session.stdout.length;
    const submitStart = session.text.length;
    session.send('Fifth line');
    await session.nextPrompt(submitStart);
    const id = await savedSessionId(state);
    assert.equal(fixture.requests.length, 1);
    assert.doesNotMatch(session.text, /\.\.\.>/);
    assert.equal(fixture.requests[0].messages[0].content, 'First line\nSecond line\nThird line\nFourth line\nFifth line');
    assert.equal(await session.exit(), 0);
    const saved = JSON.parse(await readFile(join(state, 'sessions', id, 'context.json'), 'utf8'));
    assert.equal(saved.title, 'First line Second line Third line Fourth line Fifth line');
    assert.equal(saved.messages[0].content, 'First line\nSecond line\nThird line\nFourth line\nFifth line');
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('thinking dots rotate while waiting and stop at the first streamed token before completion', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-thinking-'));
  const firstToken = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    if (request.url === '/api/tags') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ models: [{ name: MODEL }] }));
      return;
    }
    if (request.url === '/api/generate') { request.resume(); response.end(JSON.stringify({ done: true })); return; }
    let body = '';
    for await (const chunk of request) body += chunk;
    assert.equal(JSON.parse(body).stream, true);
    response.setHeader('content-type', 'text/event-stream');
    const send = (event: Record<string, unknown>) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    send({ type: 'message_start', message: { id: 'thinking-fixture', type: 'message', role: 'assistant', model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } });
    await firstToken.promise;
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Arrived' } });
    await finish.promise;
    send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ' and completed' } });
    send({ type: 'content_block_stop', index: 0 });
    send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } });
    send({ type: 'message_stop' });
    response.end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: join(root, 'state'), MODEL, OLLAMA_BASE_URL: `http://127.0.0.1:${address.port}`, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' }, ['--streaming']);
  try {
    await session.nextPrompt(0);
    const start = session.text.length;
    session.send('hello');
    await session.waitFor(() => session.text.slice(start).includes('thinking...') ? true : undefined);
    assert.doesNotMatch(session.text.slice(start), /agent>/);
    const tokenStart = session.stdout.length;
    firstToken.resolve();
    await session.waitFor(() => session.stdout.length > tokenStart && session.stdout.endsWith('\u001b[1G\u001b[2K') ? true : undefined);
    const stopped = session.stdout;
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(session.stdout, stopped, 'spinner must stop while the remainder of the stream is pending');
    finish.resolve();
    await session.nextPrompt(start);
    assert.match(session.text, /Arrived and completed/);
    assert.equal(await session.exit(), 0);
  } finally {
    firstToken.resolve(); finish.resolve();
    await session.dispose();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

test('iTerm2 negotiation enables modifyOtherKeys and fragmented Shift+Enter never submits', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-iterm-'));
  const state = join(root, 'state');
  const fixture = await modelServer({ 'Fix uppercase A\nSecond line': {} });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, TERM_PROGRAM: 'iTerm.app', MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' });
  try {
    await session.nextPrompt(0);
    assert.ok(session.stdout.includes('\u001b[?u'), 'app must query extended key reporting');
    const negotiationStart = session.stdout.length;
    session.sendRaw('\u001b[?62;4;6;22c');
    await session.waitFor(() => session.stdout.slice(negotiationStart).includes('\u001b[>4;2m') ? true : undefined);
    const start = session.text.length;
    session.sendRaw('Fix uppercase \u001b[27;2;65~');
    await session.waitFor(() => session.text.slice(start).includes('Fix uppercase A') ? true : undefined);
    const softStart = session.stdout.length;
    session.sendRaw('\u001b[27;2;');
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(fixture.requests.length, 0);
    session.sendRaw('13~');
    await session.continuation(softStart);
    assert.equal(fixture.requests.length, 0);
    assert.deepEqual(await readdir(join(state, 'sessions')), []);
    const continuation = session.text.length;
    session.sendRaw('Second line\r');
    await session.nextPrompt(continuation);
    assert.equal(fixture.requests.length, 1);
    const projected = fixture.requests[0].messages[0].content as string;
    assert.equal(projected, 'Fix uppercase A\nSecond line');
    const saved = await Session.open({ id: await savedSessionId(state), model: MODEL, home: state });
    assert.equal(saved.data.messages[0].content, 'Fix uppercase A\nSecond line');
    assert.ok(session.stdout.includes('\u001b[>4;0m'), 'restore extended reporting after input');
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('Ctrl+D exits cleanly from empty and multiline prompts without submitting or saving drafts', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-ctrl-d-'));
  const fixture = await modelServer({});
  try {
    for (const [index, packet] of ['\u0004', '\u001b[100;5u', '\u001b[27;5;100~'].entries()) {
      const state = join(root, `state-${index}`);
      const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0' });
      try {
        await session.nextPrompt(0);
        if (index > 0) {
          const from = session.stdout.length;
          session.sendRaw('An unsent question\u001b[27;2;13~');
          await session.continuation(from);
          session.sendRaw('An unsent continuation');
        }
        session.sendRaw(packet);
        assert.equal(await session.waitForExit(), 0);
        assert.deepEqual(await readdir(join(state, 'sessions')), []);
        assert.equal(fixture.requests.length, 0);
        assert.doesNotMatch(session.errors, /error>/);
        assert.ok(session.stdout.includes('\u001b[<u'), 'keyboard mode must be restored before exit');
      } finally { await session.dispose(); }
    }
  } finally { await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('Ctrl+D after a completed answer preserves the saved history and title', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-ctrl-d-history-'));
  const state = join(root, 'state');
  const fixture = await modelServer({ hello: {} });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none' });
  try {
    await session.nextPrompt(0);
    const start = session.text.length;
    session.send('hello');
    await session.nextPrompt(start);
    const id = await savedSessionId(state);
    const path = join(state, 'sessions', id, 'context.json');
    const saved = await readFile(path, 'utf8');
    session.sendRaw('\u0004');
    assert.equal(await session.waitForExit(), 0);
    assert.equal(await readFile(path, 'utf8'), saved);
    assert.equal(JSON.parse(saved).title, 'hello');
    assert.equal(JSON.parse(saved).messages.length, 2);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('Ctrl+C and forwarded Command+C exit once, restore keyboard state and drain late terminal replies', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-ctrl-c-'));
  const fixture = await modelServer({});
  try {
    for (const [index, packet] of ['\u0003', '\u001b[99;5u', '\u001b[27;5;99~', '\u001b[99;9u'].entries()) {
      const state = join(root, `state-${index}`);
      const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0' });
      try {
        await session.nextPrompt(0);
        const before = session.stdout.length;
        session.sendRaw(packet);
        await session.waitFor(() => session.stdout.slice(before).includes('\u001b[<u') ? true : undefined);
        session.sendRaw('\u001b[?7u\u001b]7501;?\u0007\u001b[?64;1;2;4;6;17;18;21;22;52c');
        assert.equal(await session.waitForExit(3000), 130);
        assert.equal((session.text.match(/you> /g) ?? []).length, 1);
        assert.doesNotMatch(session.errors, /error>|Aborted with Ctrl/);
        assert.doesNotMatch(session.text, /7501|64;1;2|7u7501/);
        assert.deepEqual(await readdir(join(state, 'sessions')), []);
        assert.equal(fixture.requests.length, 0);
      } finally { await session.dispose(); }
    }
  } finally { await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

for (const streaming of [false, true]) {
  test(`interrupt aborts an active ${streaming ? 'streaming' : 'regular'} request without saving an incomplete first exchange`, { timeout: 10000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'harness-interrupt-request-'));
    const state = join(root, 'state');
    const requested = Promise.withResolvers<void>();
    const disconnected = Promise.withResolvers<void>();
    let requests = 0;
    const server = createServer(async (request, response) => {
      if (request.url === '/api/tags') {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ models: [{ name: MODEL }] }));
        return;
      }
      if (request.url === '/api/generate') { request.resume(); response.end(JSON.stringify({ done: true })); return; }
      let body = '';
      for await (const chunk of request) body += chunk;
      assert.equal(Boolean(JSON.parse(body).stream), streaming);
      requests++;
      response.on('close', () => disconnected.resolve());
      response.setHeader('content-type', streaming ? 'text/event-stream' : 'application/json');
      response.write(streaming ? 'event: message_start\ndata: ' + JSON.stringify({ type: 'message_start', message: { id: 'interrupted', type: 'message', role: 'assistant', model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } }) + '\n\n' : ' ');
      requested.resolve();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: `http://127.0.0.1:${address.port}`, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none' }, streaming ? ['--streaming'] : []);
    try {
      await session.nextPrompt(0);
        session.send('A question awaiting an answer');
      await requested.promise;
      if (streaming) session.sendRaw('\u001b[99;9u');
      else session.signal('SIGINT');
      assert.equal(await session.waitForExit(3000), 130);
      await disconnected.promise;
      assert.equal(requests, 1);
      assert.doesNotMatch(session.errors, /error>|Aborted with Ctrl/);
      assert.equal((session.text.match(/you> /g) ?? []).length, 1);
      assert.equal(session.text.includes('thinking'), streaming);
      assert.deepEqual(await readdir(join(state, 'sessions')), [], 'an interrupted first answer must not create a session');
    } finally {
      await session.dispose();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('regular mode is the default and does not show thinking animation', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-regular-default-'));
  const fixture = await modelServer({ hello: {} });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: join(root, 'state'), MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none' });
  try {
    await session.nextPrompt(0);
    const from = session.text.length;
    session.send('hello');
    await session.nextPrompt(from);
    assert.equal(Boolean(fixture.requests[0].stream), false);
    assert.doesNotMatch(session.text, /thinking\./);
    assert.equal(await session.exit(), 0);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('-v and -vv override VERBOSE while preserving yellow calls and blue results only at level 2', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-verbosity-'));
  const path = join(root, 'ordinary.txt');
  await writeFile(path, 'synthetic tool output');
  try {
    for (const [index, args, verbose, results] of [
      [0, ['-v'], '2', false],
      [1, ['-vv', '--streaming'], '0', true],
      [2, [], '2', true],
    ] as const) {
      const fixture = await modelServer({ read: { tool: 'read_file', path } });
      const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: join(root, `state-${index}`), MODEL, OLLAMA_BASE_URL: fixture.url, VERBOSE: verbose, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none', TERM: 'xterm-256color' };
      delete env.NO_COLOR;
      delete env.FORCE_COLOR;
      const session = new CLISession(root, env, [...args]);
      try {
        await session.nextPrompt(0);
        assert.ok(session.text.endsWith(results ? 'you verbose2> ' : 'you verbose> '));
        const start = session.text.length;
        session.send('read');
        await session.nextPrompt(start);
        assert.match(session.stdout, /\u001b\[33mtool>/);
        assert.equal(session.stdout.includes('\u001b[34mtool>'), results);
        assert.equal(Boolean(fixture.requests[0].stream), ([...args] as string[]).includes('--streaming'));
        assert.equal(await session.exit(), 0);
      } finally { await session.dispose(); await fixture.close(); }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('startup reads project .harness/.env and identifies loaded files and project settings location', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-project-env-'));
  const state = join(root, 'home-state');
  const project = join(root, '.harness', '.env');
  const fixture = await modelServer({});
  await mkdir(join(root, '.harness'));
  await writeFile(project, `MODEL=${MODEL}\nVERBOSE=0\nPHASES=0\nCONTEXT_STRATEGY=none\n`);
  const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: state, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple' };
  delete env.MODEL;
  const session = new CLISession(root, env);
  try {
    await session.nextPrompt(0);
    const canonicalProject = await realpath(project);
    assert.ok(session.text.includes(`Loaded configuration: ${canonicalProject}`));
    assert.ok(session.text.includes(`Loaded configuration: ${join(state, '.env')}`));
    assert.ok(session.text.includes(`Shared settings: ${join(await realpath(root), '.env')}`));
    assert.ok(session.text.includes(`Project settings in ${canonicalProject}`));
    assert.ok(session.text.includes(`Local agent: ${MODEL}`));
    assert.equal(await session.exit(), 0);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('Ctrl+C cancels an active shell tool and does not start another model turn', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-interrupt-shell-'));
  const marker = join(root, 'started');
  const command = `${JSON.stringify(process.execPath)} -e 'require("node:fs").writeFileSync(${JSON.stringify(marker)},"ready"); setTimeout(() => process.exit(0), 10000)'`;
  const fixture = await modelServer({ wait: { tool: 'bash', input: { command } } });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: join(root, 'state'), MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'off', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '1' });
  try {
    await session.nextPrompt(0);
    session.send('wait');
    // Wait for actual child execution before interrupting, rather than only its call log.
    const deadline = Date.now() + 3000;
    while (true) {
      try { await access(marker); break; }
      catch { if (Date.now() > deadline) throw new Error('shell fixture did not start'); await new Promise(resolve => setTimeout(resolve, 10)); }
    }
    session.sendRaw('\u0003');
    assert.equal(await session.waitForExit(3000), 130);
    assert.equal(fixture.requests.length, 1);
    assert.doesNotMatch(session.errors, /error>|Aborted with Ctrl/);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('CLI overrides are temporary and never rewrite env files or persist verbosity/streaming settings', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-ephemeral-flags-'));
  const state = join(root, 'home');
  const project = join(root, '.harness', '.env');
  const projectContent = `MODEL=${MODEL}\nVERBOSE=2\nPHASES=0\nCONTEXT_STRATEGY=none\n`;
  const homeContent = 'VERBOSE=0\nGUARD_RAILS=simple\n# retain this comment exactly\n';
  await mkdir(state);
  await writeFile(join(state, '.env'), homeContent);
  await mkdir(join(root, '.harness'));
  await writeFile(project, projectContent);
  const fixture = await modelServer({ hello: {} });
  const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: state, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple' };
  delete env.MODEL; delete env.VERBOSE;
  let session = new CLISession(root, env, ['-v', '--streaming']);
  try {
    await session.nextPrompt(0);
    const from = session.text.length;
    session.send('hello');
    await session.nextPrompt(from);
    assert.equal(Boolean(fixture.requests[0].stream), true);
    assert.equal(await session.exit(), 0);
    assert.equal(await readFile(project, 'utf8'), projectContent);
    assert.equal(await readFile(join(state, '.env'), 'utf8'), homeContent);
    const saved = JSON.parse(await readFile(join(state, 'sessions', await savedSessionId(state), 'context.json'), 'utf8'));
    assert.equal(saved.verbose, undefined);
    assert.equal(saved.streaming, undefined);
    // The following invocation has no flags and uses the configured defaults again.
    session = new CLISession(root, env);
    await session.nextPrompt(0);
    const next = session.text.length;
    session.send('hello');
    await session.nextPrompt(next);
    assert.equal(Boolean(fixture.requests.at(-1)!.stream), false);
    assert.equal(await session.exit(), 0);
    assert.equal(await readFile(project, 'utf8'), projectContent);
    assert.equal(await readFile(join(state, '.env'), 'utf8'), homeContent);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

for (const mode of ['off', 'simple', 'strict'] as const) {
  test(`--model and --guard-rails=${mode} override environment for one run without being saved`, { timeout: 15000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), `harness-run-overrides-${mode}-`));
    const state = join(root, 'home');
    const project = join(root, '.harness', '.env');
    const normal = join(root, 'ordinary.txt');
    const sensitive = join(root, '.ssh', 'id_ed25519');
    const deleted = join(root, 'keep.txt');
    const projectContent = 'MODEL=project-default:latest\nGUARD_RAILS=simple\nVERBOSE=0\nPHASES=0\nCONTEXT_STRATEGY=none\n';
    const homeContent = 'MODEL=home-default:latest\nGUARD_RAILS=simple\n';
    await mkdir(state);
    await mkdir(join(root, '.harness'));
    await mkdir(join(root, '.ssh'));
    await writeFile(project, projectContent);
    await writeFile(join(state, '.env'), homeContent);
    await writeFile(normal, 'ordinary output');
    await writeFile(sensitive, 'synthetic protected output');
    await writeFile(deleted, 'must not delete');
    const fixture = await modelServer({
      ordinary: { tool: 'read_file', path: normal },
      sensitive: { tool: 'read_file', path: sensitive },
      delete: { tool: 'delete_file', path: deleted },
    });
    const configuredModel = 'environment-default:latest';
    const configuredGuard = mode === 'off' ? 'strict' : 'off';
    const env = { ...process.env, HARNESS_HOME: state, MODEL: configuredModel, GUARD_RAILS: configuredGuard, OLLAMA_BASE_URL: fixture.url, VERBOSE: '0', PHASES: '0', CONTEXT_STRATEGY: 'none' };
    let session = new CLISession(root, env, ['--model', MODEL, '--guard-rails', mode]);
    const turn = async (question: string, approval: 'user' | 'approval' | 'deletion', answer?: string) => {
      const start = session.text.length;
      session.send(question);
      assert.equal(await session.nextPrompt(start), approval);
      if (answer) { session.send(answer); await session.nextPrompt(session.text.length); }
    };
    try {
      await session.nextPrompt(0);
      assert.ok(session.text.includes(`Local agent: ${MODEL}`));
      assert.equal(session.errors.includes('DANGER: GUARD_RAILS=off'), mode === 'off');
      await turn('ordinary', mode === 'strict' ? 'approval' : 'user', mode === 'strict' ? '1' : undefined);
      assert.equal(fixture.results.get('ordinary')?.is_error, undefined);
      await turn('sensitive', mode === 'off' ? 'user' : 'approval', mode === 'off' ? undefined : '3');
      assert.equal(Boolean(fixture.results.get('sensitive')?.is_error), mode !== 'off');
      await turn('delete', 'deletion', '3');
      await access(deleted);
      assert.equal(fixture.results.get('delete')?.is_error, true);
      assert.ok(fixture.requests.every(request => request.model === MODEL));
      assert.equal(await session.exit(), 0);
      assert.equal(await readFile(project, 'utf8'), projectContent);
      assert.equal(await readFile(join(state, '.env'), 'utf8'), homeContent);
      const saved = JSON.parse(await readFile(join(state, 'sessions', await savedSessionId(state), 'context.json'), 'utf8'));
      assert.equal(saved.model, configuredModel, 'temporary model selection must not become a saved default');
      assert.equal(saved.guardRails, undefined);
      assert.equal(saved['guard-rails'], undefined);
      assert.equal(JSON.stringify(saved).includes(MODEL), false);
      // Without the guard flag, the next process uses its original environment again.
      session = new CLISession(root, env, ['--model', MODEL]);
      await session.nextPrompt(0);
      assert.equal(session.errors.includes('DANGER: GUARD_RAILS=off'), configuredGuard === 'off');
      assert.equal(await session.exit(), 0);
      // Without a model flag, the original (uninstalled) environment model is checked.
      session = new CLISession(root, env);
      assert.equal(await session.waitForExit(3000), 1);
      assert.ok(session.errors.includes(configuredModel));
      assert.match(session.errors, /not installed/);
      assert.equal(await readFile(project, 'utf8'), projectContent);
      assert.equal(await readFile(join(state, '.env'), 'utf8'), homeContent);
      assert.deepEqual(fixture.errors, []);
    } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
  });
}

test('the CLI adds repository agent.md guidance in none and own context strategies', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-agent-md-context-'));
  const directive = 'CLI_GUIDANCE_SENTINEL: prefer TypeScript and verify the result.';
  await writeFile(join(root, 'agent.md'), directive);
  const fixture = await modelServer({ hello: {} });
  try {
    for (const strategy of ['none', 'own']) {
      const session = new CLISession(root, { ...process.env, HARNESS_HOME: join(root, `state-${strategy}`), MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: strategy, VERBOSE: '0' });
      try {
        await session.nextPrompt(0);
        const start = session.text.length;
        session.send('hello');
        await session.nextPrompt(start);
        const request = fixture.requests.at(-1)!;
        assert.match(request.system as string, /CLI_GUIDANCE_SENTINEL/);
        assert.match(request.system as string, /does not grant tool permissions/);
        assert.equal(request.messages[0].content, 'hello');
        assert.equal(await session.exit(), 0);
      } finally { await session.dispose(); }
    }
    assert.deepEqual(fixture.errors, []);
  } finally { await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('session guidance is retained once across resume and replaced only after file contents change', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-guidance-state-'));
  const state = join(root, 'state');
  const path = join(root, 'agent.md');
  await writeFile(path, 'GUIDANCE_VERSION_A');
  const fixture = await modelServer({ first: {}, second: {}, third: {}, fourth: {} });
  const env = { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none' };
  let session = new CLISession(root, env);
  const turn = async (text: string) => { const from = session.text.length; session.send(text); await session.nextPrompt(from); };
  try {
    await session.nextPrompt(0);
    await turn('first');
    const id = await savedSessionId(state);
    const savedPath = join(state, 'sessions', id, 'context.json');
    const original = JSON.parse(await readFile(savedPath, 'utf8')).guidance;
    assert.equal(original.content, 'GUIDANCE_VERSION_A');
    await writeFile(path, 'GUIDANCE_VERSION_A');
    await turn('second');
    assert.deepEqual(JSON.parse(await readFile(savedPath, 'utf8')).guidance, original);
    await session.exit();
    session = new CLISession(root, env, ['-s', id]);
    await session.nextPrompt(0);
    await turn('third');
    assert.deepEqual(JSON.parse(await readFile(savedPath, 'utf8')).guidance, original);
    await writeFile(path, 'GUIDANCE_VERSION_B');
    await turn('fourth');
    const updated = JSON.parse(await readFile(savedPath, 'utf8'));
    assert.equal(updated.guidance.content, 'GUIDANCE_VERSION_B');
    assert.notEqual(updated.guidance.hash, original.hash);
    assert.doesNotMatch(fixture.requests.at(-1)!.system as string, /GUIDANCE_VERSION_A/);
    assert.equal(((fixture.requests.at(-1)!.system as string).match(/GUIDANCE_VERSION_B/g) ?? []).length, 1);
    assert.doesNotMatch(JSON.stringify(updated.messages), /GUIDANCE_VERSION/);
    assert.equal(updated.title, 'first');
    assert.equal(await session.exit(), 0);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

for (const mode of ['off', 'simple', 'strict']) {
  test(`session picker deletion confirms in ${mode}, marks current, and resets a deleted active session`, { timeout: 15000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'harness-picker-delete-'));
    const state = join(root, 'state');
    const previous = await Session.open({ home: state, model: MODEL });
    await previous.completeTurn([{ role: 'user', content: 'old question' }, { role: 'assistant', content: 'old answer' }]);
    const path = join(state, 'sessions', previous.data.id, 'context.json');
    const fixture = await modelServer({ fresh: {} });
    const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: mode, PHASES: '0', CONTEXT_STRATEGY: 'none' }, ['-s', previous.data.id]);
    try {
      await session.nextPrompt(0);
      let from = session.stdout.length;
      session.sendRaw('\u001bl');
      await session.waitFor(() => session.stdout.slice(from).includes('┌') ? true : undefined);
      assert.ok(session.stdout.slice(from).includes(' ●'));
      from = session.text.length;
      session.sendRaw('\u007f');
      await session.waitFor(() => session.text.slice(from).includes('Delete selected session?') ? true : undefined);
      await access(path);
      session.sendRaw('\u001b');
      await access(path);
      from = session.text.length;
      session.sendRaw('\u001b[3~');
      await session.waitFor(() => session.text.slice(from).includes('Delete selected session?') ? true : undefined);
      await access(path);
      from = session.text.length;
      session.sendRaw('\r');
      await session.waitFor(() => session.text.slice(from).includes('No saved sessions') ? true : undefined);
      await assert.rejects(access(path));
      from = session.text.length;
      session.sendRaw('\u001b');
      await session.nextPrompt(from);
      from = session.text.length;
      session.send('fresh');
      await session.nextPrompt(from);
      assert.equal(fixture.requests[0].messages.length, 1);
      assert.equal(fixture.requests[0].messages[0].content, 'fresh');
      assert.notEqual(await savedSessionId(state), previous.data.id);
      assert.equal(await session.exit(), 0);
    } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
  });
}

test('model picker uses Ollama API, marks current, saves an explicit default and preserves session history', { timeout: 15000 }, async () => {
  const { parseEnv } = await import('node:util');
  const root = await mkdtemp(join(tmpdir(), 'harness-model-picker-'));
  const state = join(root, 'state');
  const selected = 'z-selected:9b';
  const fixture = await modelServer({ first: {}, second: {}, next: {} }, { models: [MODEL, selected] });
  const env = { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none' };
  let session = new CLISession(root, env);
  try {
    await session.nextPrompt(0);
    let from = session.text.length;
    session.send('first');
    await session.nextPrompt(from);
    const id = await savedSessionId(state);
    const savedPath = join(state, 'sessions', id, 'context.json');
    from = session.stdout.length;
    session.sendRaw('\u001bm');
    await session.waitFor(() => session.stdout.slice(from).includes('Models - Up/Down') ? true : undefined);
    assert.ok(session.stdout.slice(from).includes(' ●'));
    const chosenFrom = session.text.length;
    session.sendRaw('\u001b[B\r');
    await session.waitFor(() => session.text.slice(chosenFrom).includes(`Model: ${selected}. Saved default`) && session.text.endsWith('you> ') ? true : undefined);
    assert.equal(parseEnv(await readFile(join(state, '.env'), 'utf8')).MODEL, selected);
    assert.equal(JSON.parse(await readFile(savedPath, 'utf8')).model, selected);
    from = session.text.length;
    session.send('second');
    await session.nextPrompt(from);
    assert.equal(fixture.requests.at(-1)!.model, selected);
    assert.equal(fixture.requests.at(-1)!.messages[0].content, 'first');
    assert.equal(JSON.parse(await readFile(savedPath, 'utf8')).messages.length, 4);
    session.sendRaw('unsent draft');
    from = session.stdout.length;
    session.sendRaw('\u001b[109;5u');
    await session.waitFor(() => session.stdout.slice(from).includes('Models - Up/Down') ? true : undefined);
    assert.match(session.stdout.slice(from), /Models/);
    const cancelFrom = session.text.length;
    session.sendRaw('\u001b');
    await session.nextPrompt(cancelFrom);
    await session.waitFor(() => session.text.slice(cancelFrom).includes('you> unsent draft') ? true : undefined);
    assert.equal(fixture.requests.length, 2);
    session.sendRaw('\u0004');
    assert.equal(await session.waitForExit(), 0);
    const nextEnv: NodeJS.ProcessEnv = { ...env };
    delete nextEnv.MODEL;
    session = new CLISession(root, nextEnv);
    await session.nextPrompt(0);
    assert.ok(session.text.includes(`Local agent: ${selected}`));
    from = session.text.length;
    session.send('next');
    await session.nextPrompt(from);
    assert.equal(fixture.requests.at(-1)!.model, selected);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('Option+V cycles prompt labels and live verbosity without submitting drafts or saving settings', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-verbosity-toggle-'));
  const state = join(root, 'state');
  const path = join(root, 'ordinary.txt');
  await writeFile(path, 'synthetic output');
  const fixture = await modelServer(Object.fromEntries(['zero', 'one', 'two', 'quiet', 'prefixsuffix'].map(key => [key, { tool: 'read_file' as const, path }])));
  const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0', TERM: 'xterm-256color' };
  delete env.NO_COLOR; delete env.FORCE_COLOR;
  const session = new CLISession(root, env);
  const turn = async (question: string) => {
    const from = session.text.length;
    const raw = session.stdout.length;
    session.send(question);
    await session.nextPrompt(from);
    return session.stdout.slice(raw);
  };
  const toggle = async (key: string, label: string) => {
    const from = session.text.length;
    const count = fixture.requests.length;
    session.sendRaw(key);
    await session.waitFor(() => session.text.slice(from).endsWith(label) ? true : undefined);
    assert.equal(fixture.requests.length, count);
  };
  try {
    await session.nextPrompt(0);
    assert.ok(session.text.endsWith('you> '));
    const config = await readFile(join(state, '.env'), 'utf8');
    assert.doesNotMatch(await turn('zero'), /tool>/);
    await toggle('\u001bv', 'you verbose> ');
    const one = await turn('one');
    assert.match(one, /\u001b\[33mtool>/);
    assert.doesNotMatch(one, /\u001b\[34mtool>/);
    await toggle('√', 'you verbose2> ');
    const two = await turn('two');
    assert.match(two, /\u001b\[33mtool>/);
    assert.match(two, /\u001b\[34mtool>/);
    await toggle('\u001b[118;3u', 'you> ');
    assert.doesNotMatch(await turn('quiet'), /tool>/);
    session.sendRaw('prefix');
    await session.waitFor(() => session.text.endsWith('you> prefix') ? true : undefined);
    await toggle('\u001bv', 'you verbose> prefix');
    const count = fixture.requests.length;
    const from = session.text.length;
    session.sendRaw('suffix\r');
    await session.nextPrompt(from);
    assert.equal(fixture.requests.length, count + 2);
    assert.equal(fixture.requests.at(-2)!.messages.at(-1)!.content, 'prefixsuffix');
    assert.equal(await session.exit(), 0);
    assert.equal(await readFile(join(state, '.env'), 'utf8'), config);
    const saved = JSON.parse(await readFile(join(state, 'sessions', await savedSessionId(state), 'context.json'), 'utf8'));
    assert.equal(saved.verbose, undefined);
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('Option+V changes verbosity during an active turn without leaking keys into the next prompt', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-running-verbosity-'));
  const gate = Promise.withResolvers<void>();
  const path = join(root, 'ordinary.txt');
  await writeFile(path, 'running toggle output');
  const fixture = await modelServer({ running: { tool: 'read_file', path } }, { preloadGate: gate.promise });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: join(root, 'state'), MODEL, OLLAMA_BASE_URL: fixture.url,
    GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' });
  try {
    await session.nextPrompt(0);
    const from = session.text.length;
    session.send('running');
    // Terminal negotiation marks the active-turn keyboard as ready before inference.
    await session.continuation(session.stdout.length);
    for (const [key, level] of [['\u001bv', 1], ['√', 2], ['\u001b[118;3u', 0], ['\u001bv', 1]] as const) {
      const start = session.text.length;
      session.sendRaw(key);
      await session.waitFor(() => session.text.slice(start).includes(`verbosity> ${level}`) ? true : undefined);
    }
    gate.resolve();
    await session.nextPrompt(from);
    assert.match(session.text.slice(from), /tool> read_file/);
    assert.ok(session.text.endsWith('you verbose> '));
    assert.equal(fixture.requests.length, 2);
    assert.equal(fixture.requests[0].messages.at(-1)!.content, 'running');
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally { gate.resolve(); await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('active verbosity shortcut pauses for approvals and resumes afterward', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-approval-verbosity-'));
  const path = join(root, 'ordinary.txt');
  await writeFile(path, 'approval toggle output');
  const fixture = await modelServer({ running: { tool: 'read_file', path } }, { responseDelayMs: 500 });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: join(root, 'state'), MODEL, OLLAMA_BASE_URL: fixture.url,
    GUARD_RAILS: 'strict', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' });
  try {
    await session.nextPrompt(0);
    let from = session.text.length;
    session.send('running');
    assert.equal(await session.nextPrompt(from), 'approval');
    from = session.text.length;
    const raw = session.stdout.length;
    session.sendRaw('\u001bv1\r');
    await session.continuation(raw);
    assert.doesNotMatch(session.text.slice(from), /verbosity>/);
    session.sendRaw('\u001bv');
    await session.waitFor(() => session.text.slice(from).includes('verbosity> 1') ? true : undefined);
    await session.nextPrompt(from);
    assert.ok(session.text.endsWith('you verbose> '));
    assert.equal(fixture.results.get('running')?.is_error, undefined);
    assert.match(fixture.results.get('running')?.content as string, /approval toggle output/);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('.env verbosity is reflected in the very first prompt without toggling', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-startup-verbosity-'));
  const fixture = await modelServer({});
  try {
    for (const level of [0, 1, 2]) {
      const state = join(root, `state-${level}`);
      await mkdir(state);
      const contents = `VERBOSE=${level}\n`;
      await writeFile(join(state, '.env'), contents);
      const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0' };
      delete env.VERBOSE;
      const session = new CLISession(root, env);
      try {
        await session.nextPrompt(0);
        assert.ok(session.text.endsWith(['you> ', 'you verbose> ', 'you verbose2> '][level]));
        assert.equal(await session.exit(), 0);
        assert.equal(await readFile(join(state, '.env'), 'utf8'), contents);
        assert.deepEqual(await readdir(join(state, 'sessions')), []);
      } finally { await session.dispose(); }
    }
  } finally { await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('verbose first-request diagnostics report observed cold load, prompt size and regular-mode waiting', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-cold-diagnostics-'));
  const fixture = await modelServer({ first: {}, second: {} }, { loadedModels: [], responseDelayMs: 100 });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: join(root, 'state'), MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '1' });
  try {
    await session.nextPrompt(0);
    let from = session.text.length;
    session.send('first');
    await session.nextPrompt(from);
    assert.match(session.text, /request> First request for/);
    assert.match(session.text, /approximately \d+ prompt tokens/);
    assert.match(session.text, /not loaded/);
    assert.match(session.text, /may need to load model weights/);
    assert.match(session.text, /Regular mode waits for the entire answer/);
    assert.match(session.text, /First request ended after \d+\.\d{2}s/);
    from = session.text.length;
    session.send('second');
    await session.nextPrompt(from);
    assert.equal((session.text.match(/request> First request for/g) ?? []).length, 1);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('preloading runs behind the prompt and the first question waits for the shared load', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-background-preload-'));
  const state = join(root, 'state');
  const gate = Promise.withResolvers<void>();
  const fixture = await modelServer({ hello: {} }, { preloadGate: gate.promise });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL: 'env-unavailable:latest', OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' }, ['--model', MODEL]);
  try {
    await session.nextPrompt(0);
    await fixture.preloadStarted;
    assert.deepEqual(fixture.preloads, [{ model: MODEL, keep_alive: -1, stream: false }]);
    assert.deepEqual(await readdir(join(state, 'sessions')), []);
    const from = session.text.length;
    session.send('hello');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(fixture.requests.length, 0);
    gate.resolve();
    await session.nextPrompt(from);
    assert.equal(fixture.requests.length, 1);
    assert.equal(fixture.preloads.length, 1);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally { gate.resolve(); await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('exit cancels a pending background preload without creating a session', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-preload-cancel-'));
  const state = join(root, 'state');
  const gate = Promise.withResolvers<void>();
  const fixture = await modelServer({}, { preloadGate: gate.promise });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', VERBOSE: '0' });
  try {
    await session.nextPrompt(0);
    await fixture.preloadStarted;
    session.sendRaw('\u0004');
    assert.equal(await session.waitForExit(3000), 0);
    assert.deepEqual(await readdir(join(state, 'sessions')), []);
    assert.equal(fixture.requests.length, 0);
    assert.doesNotMatch(session.errors, /error>/);
  } finally { gate.resolve(); await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

test('background preload failure stops clearly without sending a question or saving a session', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-preload-fail-'));
  const state = join(root, 'state');
  const fixture = await modelServer({}, { preloadError: 'insufficient memory' });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', VERBOSE: '0' });
  try {
    assert.equal(await session.waitForExit(3000), 1);
    assert.match(session.errors, /could not preload.*insufficient memory/);
    assert.deepEqual(await readdir(join(state, 'sessions')), []);
    assert.equal(fixture.requests.length, 0);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});

for (const limit of [1, 2]) {
  test(`project MAX_TOOL_ROUNDS=${limit} controls pauses and retains saved conversation`, { timeout: 15000 }, async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'harness-round-limit-')));
    const home = join(root, 'state');
    await mkdir(join(root, '.harness'));
    await writeFile(join(root, '.harness', '.env'), `MAX_TOOL_ROUNDS=${limit}\n`);
    await writeFile(join(root, 'normal.txt'), 'retained tool output');
    const fixture = await modelServer({ hello: {}, read: { tool: 'read_file', path: 'normal.txt' }, continue: {} });
    const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: home, MODEL, OLLAMA_BASE_URL: fixture.url,
      GUARD_RAILS: 'simple', PHASES: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0', MAX_STEPS: '25', MAX_TOKENS: '300000' };
    delete env.MAX_TOOL_ROUNDS;
    const session = new CLISession(root, env);
    try {
      assert.equal(await session.nextPrompt(0), 'user');
      let start = session.text.length;
      session.send('hello');
      assert.equal(await session.nextPrompt(start), 'user');
      start = session.text.length;
      session.send('read');
      assert.equal(await session.nextPrompt(start), 'user');
      if (limit === 1) {
        await session.waitFor(() => session.errors.includes('Agent paused: tool round limit reached (1)') ? true : undefined);
        assert.equal(fixture.requests.length, 2);
        assert.doesNotMatch(session.text.slice(start), /MODEL_ACK:read/);
        const saved = await Session.open({ id: await savedSessionId(home), model: MODEL, home });
        assert.equal(saved.data.messages.length, 5);
        const results = saved.data.messages[4].content as Anthropic.ToolResultBlockParam[];
        assert.equal(JSON.parse(results[0].content as string).content, 'retained tool output');
      } else {
        assert.match(session.text.slice(start), /MODEL_ACK:read/);
        assert.doesNotMatch(session.errors, /tool round limit/);
      }
      start = session.text.length;
      session.send('continue');
      assert.equal(await session.nextPrompt(start), 'user');
      assert.match(session.text.slice(start), /MODEL_ACK:continue/);
      assert.match(JSON.stringify(fixture.requests.at(-1)?.messages), /retained tool output/);
      assert.equal(await session.exit(), 0);
      assert.deepEqual(fixture.errors, []);
    } finally {
      await session.dispose();
      await fixture.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}

for (const enabled of ['0', '1']) {
  test(`CLI SKILLS=${enabled} refreshes repository skills at each manual prompt`, { timeout: 15000 }, async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'harness-cli-skills-')));
    const home = join(root, 'state');
    const directory = join(root, 'skills');
    await mkdir(directory);
    const path = join(directory, 'skill-custom.md');
    await writeFile(path, '---\ndescription: A fixture skill\ntriggers: hello\n---\nSKILL_VERSION_A');
    await writeFile(join(root, 'agent.md'), 'GUIDANCE_CONTENT_NOT_FOR_LOGS');
    const fixture = await modelServer({ 'hello $custom': {}, 'again $custom': {} });
    const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: home, MODEL, OLLAMA_BASE_URL: fixture.url,
      GUARD_RAILS: 'simple', PHASES: '0', SKILLS: enabled, CONTEXT_STRATEGY: 'none', VERBOSE: enabled };
    delete env.NO_COLOR;
    const session = new CLISession(root, env);
    try {
      assert.equal(await session.nextPrompt(0), 'user');
      for (const [prompt, version] of [['hello $custom', 'A'], ['again $custom', 'B']]) {
        if (version === 'B') await writeFile(path, '---\ndescription: A fixture skill\ntriggers: again\n---\nSKILL_VERSION_B');
        const start = session.text.length;
        session.send(prompt);
        assert.equal(await session.nextPrompt(start), 'user');
        assert.match(session.text.slice(start), new RegExp(`MODEL_ACK:${prompt.replace('$', '\\$')}`));
        const latest = JSON.stringify(fixture.requests.at(-1)!.messages);
        if (enabled === '1') {
          assert.match(latest, new RegExp(`SKILL_VERSION_${version}`));
          if (version === 'B') assert.doesNotMatch(latest, /SKILL_VERSION_A/);
        } else assert.doesNotMatch(latest, /SKILL_VERSION|Selected skill guidance/);
      }
      const saved = await Session.open({ id: await savedSessionId(home), model: MODEL, home });
      assert.doesNotMatch(JSON.stringify(saved.data.messages), /SKILL_VERSION|Selected skill guidance/);
      assert.equal(saved.data.messages.length, 4);
      if (enabled === '1') {
        assert.match(session.stdout, /\u001b\[33mcontext> added agent\.md:/);
        assert.match(session.stdout, /\u001b\[33mcontext> added skill:/);
        assert.match(session.stdout, /\u001b\[33mcontext> updated skill:/);
        assert.equal((session.text.match(/context>/g) ?? []).length, 3);
      } else assert.doesNotMatch(session.text, /context>/);
      assert.doesNotMatch(session.text, /GUIDANCE_CONTENT_NOT_FOR_LOGS|SKILL_VERSION/);
      assert.equal(await session.exit(), 0);
      assert.deepEqual(fixture.errors, []);
    } finally {
      await session.dispose();
      await fixture.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('bracketed pastes hide multiline text, expand on Enter, and reset for every command', { timeout: 15000 }, async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'harness-paste-')));
  const home = join(root, 'state');
  const first = 'prefix αlpha\nβeta between second\r\nblock suffix';
  const next = 'next\ncommand';
  const fixture = await modelServer({ [first]: {}, '{{insert-1}}': {}, [next]: {}, 'single line': {} });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: home, MODEL, OLLAMA_BASE_URL: fixture.url,
    GUARD_RAILS: 'simple', PHASES: '0', SKILLS: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' });
  try {
    await session.nextPrompt(0);
    let start = session.text.length;
    session.sendRaw('prefix \u001b[20');
    session.sendRaw('0~αlpha\n');
    session.sendRaw('βeta\u001b[201');
    session.sendRaw('~ between \u001b[200~second\r\nblock\u001b[201~ suffix');
    await session.waitFor(() => session.text.slice(start).includes('{{insert-2}} suffix') ? true : undefined);
    assert.equal(fixture.requests.length, 0, 'pasted newlines must not submit');
    assert.match(session.text.slice(start), /prefix \{\{insert-1\}\} between \{\{insert-2\}\} suffix/);
    assert.doesNotMatch(session.text.slice(start), /αlpha|βeta|second|block/);
    session.sendRaw('\r');
    await session.nextPrompt(start);
    assert.equal(fixture.requests[0].messages[0].content, first);
    assert.match(session.text.slice(start), /input> prefix αlpha βeta between second block suffix\n/);
    assert.equal((session.text.slice(start).match(/input>/g) ?? []).length, 1);
    const saved = await Session.open({ id: await savedSessionId(home), model: MODEL, home });
    assert.equal(saved.data.messages[0].content, first, 'the model and saved history get expanded text');
    start = session.text.length;
    session.send('{{insert-1}}');
    await session.nextPrompt(start);
    assert.equal(fixture.requests[1].messages.at(-1)!.content, '{{insert-1}}');
    assert.doesNotMatch(session.text.slice(start), /input>/);
    start = session.text.length;
    session.sendRaw(`\u001b[200~${next}\u001b[201~`);
    await session.waitFor(() => session.text.slice(start).includes('{{insert-1}}') ? true : undefined);
    assert.doesNotMatch(session.text.slice(start), /next|command/);
    session.sendRaw('\r');
    await session.nextPrompt(start);
    assert.equal(fixture.requests[2].messages.at(-1)!.content, next);
    assert.match(session.text.slice(start), /input> next command\n/);
    start = session.text.length;
    session.sendRaw('\u001b[200~single line\u001b[201~');
    await session.waitFor(() => session.text.slice(start).includes('single line') ? true : undefined);
    assert.equal(fixture.requests.length, 3);
    assert.doesNotMatch(session.text.slice(start), /insert-/);
    session.sendRaw('\r');
    await session.nextPrompt(start);
    assert.equal(fixture.requests[3].messages.at(-1)!.content, 'single line');
    assert.doesNotMatch(session.text.slice(start), /input>/);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally {
    await session.dispose();
    await fixture.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('hidden pastes survive soft newlines and verbosity toggles without exposing controls', { timeout: 15000 }, async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'harness-paste-shortcuts-')));
  const home = join(root, 'state');
  const expanded = 'line one\nline two\nthen α\nβ';
  const fixture = await modelServer({ [expanded]: {} });
  const session = new CLISession(root, { ...process.env, HARNESS_HOME: home, MODEL, OLLAMA_BASE_URL: fixture.url,
    GUARD_RAILS: 'simple', PHASES: '0', SKILLS: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' });
  try {
    await session.nextPrompt(0);
    const start = session.text.length;
    session.sendRaw('\u001b[200~line one\nline two\u001b[201~');
    await session.waitFor(() => session.text.slice(start).includes('{{insert-1}}') ? true : undefined);
    const toggle = session.text.length;
    session.sendRaw('\u001bv');
    await session.waitFor(() => session.text.slice(toggle).includes('you verbose> {{insert-1}}') ? true : undefined);
    const soft = session.stdout.length;
    session.sendRaw('\u001b[13;2u');
    await session.continuation(soft);
    session.sendRaw('then \u001b[200~α\nβ\u001b[201~');
    await session.waitFor(() => session.text.includes('then {{insert-2}}') ? true : undefined);
    assert.doesNotMatch(session.text.slice(start), /line one|line two|α|β/);
    assert.equal(fixture.requests.length, 0);
    const submit = session.text.length;
    session.sendRaw('\r');
    await session.nextPrompt(submit);
    assert.equal(fixture.requests[0].messages[0].content, expanded);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(fixture.errors, []);
  } finally {
    await session.dispose();
    await fixture.close();
    await rm(root, { recursive: true, force: true });
  }
});

for (const streaming of [false, true]) {
  test(`${streaming ? 'streaming' : 'regular'} CLI saves its first text response before waiting for tool approval`, { timeout: 10000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'harness-cli-first-text-'));
    const state = join(root, 'state');
    const fixture = await modelServer({ probe: { tool: 'bash', input: { command: 'printf synthetic-checkpoint' }, toolResponseText: 'I will inspect this now.' } });
    const cli = new CLISession(root, { ...process.env, HARNESS_HOME: state, MODEL, OLLAMA_BASE_URL: fixture.url,
      GUARD_RAILS: 'strict', PHASES: '0', SKILLS: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' }, streaming ? ['--streaming'] : []);
    try {
      await cli.nextPrompt(0);
      const start = cli.text.length;
      cli.send('probe');
      assert.equal(await cli.nextPrompt(start), 'approval');
      assert.match(cli.text.slice(start), /agent> I will inspect this now\./);
      const id = await savedSessionId(state);
      const path = join(state, 'sessions', id, 'context.json');
      const saved = JSON.parse(await readFile(path, 'utf8'));
      assert.equal(saved.messages.length, 2);
      assert.equal(saved.title, 'probe');
      assert.match(JSON.stringify(saved.messages[1]), /tool_use/);
      assert.equal(fixture.results.has('probe'), false);
      const approval = cli.text.length;
      cli.send('3');
      assert.equal(await cli.nextPrompt(approval), 'user');
      const completed = JSON.parse(await readFile(path, 'utf8'));
      assert.equal(completed.messages.length, 4);
      assert.equal(completed.messages[2].content[0].is_error, true);
      assert.equal(await cli.exit(), 0);
      assert.deepEqual(fixture.errors, []);
    } finally { await cli.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
  });
}
