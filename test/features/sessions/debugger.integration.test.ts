import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

for (const verbosity of [0, 1, 2]) for (const explicit of [false, true]) test(`shell verbosity ${verbosity} ${explicit ? 'explicit context' : 'picker'} follows atomic context replacements and exits on Ctrl+C`, { timeout: 10000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-debugger-'));
  const id = '12345678-1234-4234-8234-123456789abc';
  const directory = join(home, 'sessions', id);
  await mkdir(directory, { recursive: true });
  const filename = explicit ? 'custom context.json' : 'context.json';
  const data = { version: 1, id, title: 'Synthetic session', updatedAt: '2026-01-01T12:00:00Z', messages: [
    { role: 'user', content: 'initial input' },
    { role: 'assistant', content: [
      { type: 'thinking', thinking: 'hidden fixture' },
      { type: 'tool_use', id: 'call', name: 'fixture_tool', input: {} },
    ] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call', content: 'tool fixture result' }] },
  ] };
  await writeFile(join(directory, filename), JSON.stringify(data));
  const child = spawn('./debugger.sh', [...(explicit ? ['--context', join(directory, filename)] : []), ...(verbosity ? [verbosity === 1 ? '-v' : '-vv'] : [])], { env: { ...process.env, HARNESS_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  let selected = false;
  let updated = false;
  child.stdout.on('data', async chunk => {
    output += chunk;
    if (!selected && output.includes('Choose session number:')) { selected = true; child.stdin.write('1\n'); }
    if (!updated && output.includes('initial input')) {
      updated = true;
      data.messages.push({ role: 'assistant', content: 'live answer' });
      await writeFile(join(directory, 'next.json'), JSON.stringify(data));
      await rename(join(directory, 'next.json'), join(directory, filename));
    }
    if (output.includes('live answer')) child.kill('SIGINT');
  });
  try {
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
    for (const text of [...(explicit ? [] : ['Synthetic session', id, '2026']), 'USER INPUT', 'AGENT TEXT', 'live answer']) assert.ok(output.includes(text), text);
    assert.equal(output.split('initial input').length, 2);
    if (explicit) assert.ok(!output.includes('Choose session number:'));
    assert.equal(output.includes('TOOL CALL'), verbosity >= 1);
    assert.equal(output.includes('TOOL RESULT'), verbosity === 2);
    assert.equal(output.includes('hidden fixture'), verbosity === 2);
    assert.ok(!output.includes('\u001b')); // piped output never emits color controls
  } finally {
    child.kill('SIGKILL');
    await rm(home, { recursive: true, force: true });
  }
});

for (const args of [['--context'], ['--context', 'one', 'extra']]) {
  test(`rejects invalid context arguments: ${args.join(' ')}`, { timeout: 5000 }, async () => {
    const child = spawn('./debugger.sh', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let error = '';
    child.stderr.on('data', chunk => { error += chunk; });
    const [code] = await once(child, 'exit');
    assert.equal(code, 1);
    assert.match(error, /--context <filename>/);
  });
}

test('live v cycles levels without replay and Ctrl+C input exits', { timeout: 10000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-debugger-keys-'));
  const path = join(home, 'context.json');
  const id = '12345678-1234-4234-8234-123456789abc';
  await writeFile(path, JSON.stringify({ version: 1, id, updatedAt: 'now', messages: [{ role: 'user', content: 'once only' }] }));
  const child = spawn('./debugger.sh', ['--context', path], { env: { ...process.env, HARNESS_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  let stage = 0;
  child.stdout.on('data', chunk => {
    output += chunk;
    const expected = ['once only', 'Verbosity: -v\n', 'Verbosity: -vv\n', 'Verbosity: normal\n'][stage];
    if (expected && output.includes(expected)) {
      stage++;
      child.stdin.write(stage === 4 ? '\u0003' : 'v');
    }
  });
  try {
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
    assert.equal(stage, 4);
    assert.equal(output.split('once only').length, 2);
  } finally {
    child.kill('SIGKILL');
    await rm(home, { recursive: true, force: true });
  }
});
