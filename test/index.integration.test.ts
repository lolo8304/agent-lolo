import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, realpath, symlink, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLISession } from './support/cli-session.ts';
import { MODEL, modelServer } from './support/model-server.ts';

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
      'read-direct-allowed': { tool: 'read_file', path: protectedFile },
      'read-alias-denied': { tool: 'read_file', path: alias },
      'read-alias-allowed': { tool: 'read_file', path: alias },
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
      assert.match(session.text.slice(start), new RegExp(`MODEL_ACK:${key}`));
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

      // Check both explicit protected paths and aliases into a protected directory.
      for (const source of ['direct', 'alias']) {
        if (mode !== 'off') {
          const denied = await turn(`read-${source}-denied`, 'approval', '3');
          assert.equal(denied?.is_error, true);
          assert.doesNotMatch(denied?.content as string, new RegExp(marker));
        }
        const allowed = await turn(`read-${source}-allowed`, mode === 'off' ? 'user' : 'approval', '1');
        assert.equal(allowed?.is_error, undefined);
        const contents = JSON.parse(allowed?.content as string);
        assert.equal(contents.content, marker);
        assert.equal(contents.path, protectedFile);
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
    const id = /Session: ([a-f0-9-]{36})/.exec(session.text)![1];
    let start = session.text.length;
    session.send('first');
    await session.nextPrompt(start);
    assert.equal(await session.exit(), 0);
    const saved = JSON.parse(await readFile(join(state, 'sessions', id, 'context.json'), 'utf8'));
    assert.equal(saved.messages.length, 2);
    session = new CLISession(root, { ...env, OLLAMA_BASE_URL: 'http://127.0.0.1:1' }, ['--list']);
    await session.waitFor(() => session.text.includes(id) ? true : undefined);
    await session.dispose();
    assert.doesNotMatch(session.errors, /Ollama is unavailable/);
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
    assert.equal(JSON.parse(await readFile(join(state, 'sessions', id, 'context.json'), 'utf8')).messages.length, 4);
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
    const olderId = /Session: ([a-f0-9-]{36})/.exec(session.text)![1];
    let start = session.text.length;
    session.send('older');
    await session.nextPrompt(start);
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
