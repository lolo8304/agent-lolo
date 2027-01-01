import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createConsoleFeature } from '../../../src/features/console/index.ts';

test('renders agent messages, information, and errors through injected writers', async () => {
  const output: string[] = [];
  const errors: string[] = [];
  const feature = createConsoleFeature({ color: false, write: text => output.push(text), writeError: text => errors.push(text) });
  await feature.onText?.('**hello**');
  feature.write('# Welcome');
  feature.error('**failed**');
  assert.equal(feature.name, 'console');
  assert.deepEqual(output, ['\nagent> hello\n', 'Welcome\n']);
  assert.deepEqual(errors, ['\nerror> failed\n']);
});

test('uses Chalk ANSI styling when color is enabled', async () => {
  let output = '';
  const feature = createConsoleFeature({ color: true, write: text => { output += text; }, writeError: text => { output += text; } });
  await feature.onText?.('hello');
  feature.error('failed');
  assert.match(output, /\u001b\[36magent>/);
  assert.match(output, /\u001b\[31merror>/);
});

test('verbose calls are yellow and results and failures are blue', () => {
  const output: string[] = [];
  const feature = createConsoleFeature({ verbose: 2, color: true, write: text => output.push(text) });
  const call = { type: 'tool_use' as const, id: 'call_1', name: 'calculate', input: { a: 1 } };
  feature.onToolStart?.(call);
  feature.onToolEnd?.(call, { type: 'tool_result', tool_use_id: call.id, content: '2' });
  feature.onToolEnd?.(call, { type: 'tool_result', tool_use_id: call.id, content: 'failed', is_error: true });
  assert.equal(output.length, 3);
  assert.match(output[0], /\u001b\[33mtool> calculate \(call_1\)/);
  for (const line of output.slice(1)) assert.match(line, /\u001b\[34mtool> calculate \(call_1\)/);
  assert.match(output[0], /input:/);
  assert.match(output[1], /result:/);
  assert.match(output[2], /error:/);
});

test('tool logging stays silent when verbose is disabled', () => {
  const feature = createConsoleFeature({ write: () => assert.fail('Unexpected output') });
  const call = { type: 'tool_use' as const, id: 'quiet', name: 'calculate', input: {} };
  feature.onToolStart?.(call);
  feature.onToolEnd?.(call, { type: 'tool_result', tool_use_id: call.id, content: 'ok' });
});


test('verbose 1 logs yellow calls and hides tool output and errors', () => {
  const output: string[] = [];
  const feature = createConsoleFeature({ verbose: 1, color: true, write: text => output.push(text) });
  const call = { id: 'one', name: 'read_file', input: { path: 'README.md' } };
  feature.onToolStart?.(call);
  feature.onToolEnd?.(call, { type: 'tool_result', tool_use_id: call.id, content: 'hidden output' });
  feature.onToolEnd?.(call, { type: 'tool_result', tool_use_id: call.id, content: 'hidden error', is_error: true });
  assert.equal(output.length, 1);
  assert.match(output[0], /\u001b\[33mtool>/);
  assert.doesNotMatch(output.join(''), /hidden/);
});

test('verbose usage reporting includes prompt, output, cache and local zero API cost', () => {
  const output: string[] = [];
  const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5 } as import('@anthropic-ai/sdk').default.Usage;
  const quiet = createConsoleFeature({ verbose: 0, write: () => assert.fail('Unexpected usage output') });
  quiet.onUsage?.(usage);
  const feature = createConsoleFeature({ verbose: 1, color: false, write: text => output.push(text) });
  feature.onUsage?.(usage);
  assert.match(output[0], /105 prompt tokens \(5 cached\), 20 output/);
  assert.match(output[0], /local API cost \$0.000000/);
});

test('phase console output is labelled and indented, including errors and usage', async () => {
  const output: string[] = [];
  const errors: string[] = [];
  const feature = createConsoleFeature({ verbose: 1, color: false, write: text => output.push(text), writeError: text => errors.push(text) });
  feature.onPhaseStart?.('Inspect file');
  const child = feature.fork!('Inspect file') as import('../../../src/features/console/index.ts').ConsoleFeature;
  await child.onText?.('done');
  child.error('failed');
  child.write('info');
  feature.onPhaseEnd?.('Inspect file', 'done');
  assert.match(output.join(''), /phase> Inspect file/);
  assert.match(output.join(''), /  │ agent> done/);
  assert.match(errors.join(''), /  │ error> failed/);
  const quiet = createConsoleFeature({ verbose: 0, write: () => assert.fail('Unexpected completion log') });
  quiet.onPhaseEnd?.('quiet', 'done');
});

test('model parser recovery is visible even with verbose logging disabled', async () => {
  const errors: string[] = [];
  const feature = createConsoleFeature({ verbose: 0, color: false, writeError: text => errors.push(text) });
  await feature.onModelRetry?.(1, 2);
  assert.match(errors[0], /malformed tool-call XML/);
  assert.match(errors[0], /1\/2/);
});

test('disabled guard rails warning is red', async () => {
  const output: string[] = [];
  const feature = createConsoleFeature({ color: true, writeError: text => output.push(text) });
  feature.warning('GUARD_RAILS=off: tool approvals are disabled.');
  assert.match(output[0], /\u001b\[31mwarning>/);
  const { stripVTControlCharacters } = await import('node:util');
  assert.match(stripVTControlCharacters(output[0]), /warning>\nGUARD_RAILS=off/);
});

test('tool and phase labels cannot inject clipboard or cursor control sequences', async () => {
  const output: string[] = [];
  const feature = createConsoleFeature({ verbose: 2, color: true, write: text => output.push(text) });
  const malicious = 'name\u001b]52;c;YXR0YWNr\u0007\u001b[2J\u001b[8mhidden\u001b[0m';
  feature.onPhaseEnd?.(malicious, 'note');
  feature.onToolStart?.({ name: malicious, id: malicious, input: {} });
  feature.onToolEnd?.({ name: malicious, id: malicious, input: {} }, { type: 'tool_result', tool_use_id: malicious, content: 'ok' });
  for (const text of output) {
    assert.doesNotMatch(text, /\u001b\]52|\u001b\[2J|\u001b\[8m/);
    assert.doesNotMatch(text, /YXR0YWNr/);
  }
});

test('live verbosity changes update parent and phase loggers without rebuilding features', async () => {
  let level = 0;
  let output = '';
  const feature = createConsoleFeature({ verbose: () => level, color: true, write: text => { output += text; } });
  const phase = feature.fork!('phase');
  const call = { name: 'read_file', id: 'call', input: { path: 'fixture' } };
  const result = { type: 'tool_result' as const, tool_use_id: 'call', content: 'output' };
  await phase.onToolStart?.(call);
  assert.equal(output, '');
  level = 1;
  await feature.onToolStart?.(call);
  await phase.onToolStart?.(call);
  assert.match(output, /\u001b\[33m/);
  await phase.onToolEnd?.(call, result);
  assert.doesNotMatch(output, /\u001b\[34m/);
  level = 2;
  await phase.onToolEnd?.(call, result);
  assert.match(output, /\u001b\[34m/);
  const previous = output;
  level = 0;
  await phase.onToolStart?.(call);
  await phase.onToolEnd?.(call, result);
  assert.equal(output, previous);
});

test('context notices follow live verbosity, sanitize paths and use the phase logger', async () => {
  let level = 0;
  const output: string[] = [];
  const feature = createConsoleFeature({ verbose: () => level, color: true, write: text => output.push(text) });
  const notice = { kind: 'skill' as const, path: '/repo/skills/skill-probe.md\u001b]52;c;SECRET\u0007\nspoof', change: 'added' as const };
  await feature.onContextAdded?.(notice);
  assert.equal(output.length, 0);
  level = 1;
  await feature.onContextAdded?.(notice);
  assert.match(output[0], /\u001b\[33mcontext> added skill:/);
  assert.doesNotMatch(output[0], /SECRET|\u001b\]52|\.md\nspoof/);
  level = 2;
  await feature.fork!('worker').onContextAdded?.({ kind: 'guidance', path: '/repo/agent.md', change: 'updated' });
  assert.match(output[1], /  │ .*context> updated agent\.md:/);
  const plain: string[] = [];
  await createConsoleFeature({ verbose: 1, color: false, write: text => plain.push(text) }).onContextAdded?.(notice);
  assert.doesNotMatch(plain[0], /\u001b/);
});

test('expanded paste echo is one plain text line even at verbosity zero', () => {
  const output: string[] = [];
  const feature = createConsoleFeature({ verbose: 0, color: false, write: text => output.push(text) });
  feature.echoPrompt('prefix first\nblock then second\r\nblock\rthird\tend\u2028last\u2029line\u001b]52;c;HIDDEN\u0007\u001b[2J');
  assert.deepEqual(output, ['input> prefix first block then second block third end last line\n']);
  feature.echoPrompt('# heading **literal**&#10;next');
  assert.equal(output[1], 'input> # heading **literal** next\n');
});

test('compaction notices with task totals are visible without verbosity and inherit phase indentation', async () => {
  const output: string[] = [];
  const feature = createConsoleFeature({ verbose: 0, color: true, write: text => output.push(text) });
  const counters = { tokens: 1234, steps: 0, toolRounds: 0 };
  await feature.onContextCompacted?.(counters);
  assert.match(output[0], /\u001b\[33mcontext> compressed: ~1234 context tokens; task totals: 0 model calls, 0 tool rounds\./);
  await feature.fork!('worker').onContextCompacted?.(counters);
  assert.match(output[1], /  │ .*context> compressed/);
  const plain: string[] = [];
  await createConsoleFeature({ color: false, write: text => plain.push(text) }).onContextCompacted?.(counters);
  assert.deepEqual(plain, ['context> compressed: ~1234 context tokens; task totals: 0 model calls, 0 tool rounds.\n']);
});


test('task descriptions appear at every verbosity before detailed logs and stay plain and bounded', async () => {
  for (const verbose of [0, 1, 2]) {
    const output: string[] = [];
    const feature = createConsoleFeature({ verbose, color: false, write: text => output.push(text) });
    await feature.onToolStart?.({ name: 'bash', id: 'task', input: { task_description: 'Checking **types**\nnow\u001b]52;c;SECRET\u0007' } });
    assert.equal(output[0], 'tool> Checking **types** now\n');
    assert.equal(output.length, verbose === 0 ? 1 : 2);
    await feature.fork!('worker').onToolStart?.({ name: 'bash', id: 'child', input: { task_description: 'x'.repeat(200) } });
    assert.ok(output.some(line => line === `  │ tool> ${'x'.repeat(120)}\n`));
  }
});
