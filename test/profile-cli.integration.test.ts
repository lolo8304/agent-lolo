import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeHome } from '../src/features/home/index.ts';
import { CLISession } from './support/cli-session.ts';
import { modelServer, MODEL } from './support/model-server.ts';

test('--profile overrides the environment/base selector for this run without rewriting any configuration', { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-profile-cli-'));
  const home = join(root, 'state');
  await initializeHome(home);
  const sharedPath = join(root, '.env'), profilePath = join(root, '.env.local-small');
  await writeFile(sharedPath, `EXECUTION_PROFILE=standard\nMODEL=${MODEL}\n`);
  await writeFile(profilePath, 'MAX_OUTPUT_TOKENS=256\nPHASES=0\n');
  const paths = [sharedPath, profilePath, ...['.env', '.env.standard', '.env.local-small'].map(name => join(home, name))];
  const before = await Promise.all(paths.map(path => readFile(path, 'utf8')));
  const fixture = await modelServer({ hello: {} }, { contextLength: 16384 });
  const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_HOME: home, EXECUTION_PROFILE: 'standard', OLLAMA_BASE_URL: fixture.url, GUARD_RAILS: 'simple', PHASES: '0', SKILLS: '0', CONTEXT_STRATEGY: 'none', VERBOSE: '0' };
  for (const key of ['MODEL', 'CONTEXT_WINDOW', 'MAX_OUTPUT_TOKENS', 'TOOL_GROUPS', 'MAX_RESULT', 'MAX_REPEATED_FAILURES', 'MAX_TOOL_CALLS_PER_RESPONSE', 'EVIDENCE_LEDGER']) delete env[key];
  let session = new CLISession(root, env, ['--profile', 'local-small']);
  try {
    await session.nextPrompt(0);
    const start = session.text.length; session.send('hello'); await session.nextPrompt(start);
    assert.equal(fixture.requests[0].max_tokens, 256);
    assert.equal(fixture.requests[0].tools!.some(tool => 'name' in tool && tool.name === 'gh_pr_list'), false);
    assert.ok(session.text.includes(await realpath(profilePath)));
    assert.equal(await session.exit(), 0);
    session = new CLISession(root, env);
    await session.nextPrompt(0);
    const next = session.text.length; session.send('hello'); await session.nextPrompt(next);
    assert.equal(fixture.requests[1].max_tokens, 16000);
    assert.equal(fixture.requests[1].tools!.some(tool => 'name' in tool && tool.name === 'gh_pr_list'), true);
    assert.equal(await session.exit(), 0);
    assert.deepEqual(await Promise.all(paths.map(path => readFile(path, 'utf8'))), before);
    assert.deepEqual(fixture.errors, []);
  } finally { await session.dispose(); await fixture.close(); await rm(root, { recursive: true, force: true }); }
});
