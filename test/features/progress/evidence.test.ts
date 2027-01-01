import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { createEvidenceFeature } from '../../../src/features/progress/evidence.ts';
import type { ModelRequest } from '../../../src/features/feature.ts';

const noModel = async (): Promise<never> => assert.fail('No model call for evidence');
test('resumed evidence reflects real results, keeps unknown outcomes and excludes argument/output payloads', async () => {
  const feature = createEvidenceFeature();
  const history: Anthropic.MessageParam[] = [
    { role: 'assistant', content: [
      { type: 'tool_use', id: 'check', name: 'bash', input: { command: 'SYNTHETIC_SECRET' } },
      { type: 'tool_use', id: 'lost', name: 'write_file', input: { content: 'SYNTHETIC_SECRET' } },
    ] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'check', is_error: true, content: '{"exitCode":1,"stderr":"SYNTHETIC_SECRET"}' }] },
  ];
  await feature.onTurnStart!('continue', history);
  const request: ModelRequest = { model: 'test', max_tokens: 100, system: 'policy', messages: history };
  const original = structuredClone(request);
  const projected = await feature.beforeModelRequest!(request, noModel);
  const note = JSON.stringify(projected.messages.at(-1));
  assert.match(note, /failed/); assert.match(note, /exitCode/); assert.match(note, /unknown/);
  assert.doesNotMatch(note.slice(note.indexOf('Execution evidence')), /SYNTHETIC_SECRET/);
  assert.deepEqual(request, original);
  assert.equal(projected.system, 'policy');
  assert.equal((projected.messages[1].content as unknown[]).length, 2);
  assert.deepEqual(await feature.fork!('phase').beforeModelRequest!(request, noModel), request);
});

test('bounded ledger handles denials, skipped calls and unavailable exit codes without inventing checks', async () => {
  const feature = createEvidenceFeature();
  await feature.onTurnStart!('start', [{ role: 'user', content: 'start' }]);
  for (let index = 0; index < 20; index++) await feature.onToolEnd!({ id: String(index), name: 'bash', input: {} }, { type: 'tool_result', tool_use_id: String(index), content: 'plain failure', is_error: true });
  for (const [id, content] of [['deny', 'Tool execution denied by guard rails'], ['skip', 'Tool batch limit reached before tool execution'], ['ok', '{"exitCode":0}'], ['no-code', '{}']] as const) {
    await feature.onToolEnd!({ id, name: 'bash', input: {} }, { type: 'tool_result', tool_use_id: id, content, is_error: id === 'deny' || id === 'skip' });
  }
  const request: ModelRequest = { model: 'test', max_tokens: 100, messages: [{ role: 'user', content: 'continue' }] };
  const note = JSON.stringify((await feature.beforeModelRequest!(request, noModel)).messages);
  assert.match(note, /latest 16 operations/); assert.match(note, /denied/); assert.match(note, /not-executed/); assert.match(note, /succeeded/);
  assert.doesNotMatch(note, /plain failure/);
  const afterAssistant = await feature.beforeModelRequest!({ ...request, messages: [{ role: 'assistant', content: 'answer' }] }, noModel);
  assert.equal(afterAssistant.messages.length, 2);
});

test('diagnostic and file text cannot masquerade as a harness outcome', async () => {
  const feature = createEvidenceFeature();
  for (const [id, content, is_error] of [
    ['read', 'Execution outcome is unknown', false],
    ['test', '{"exitCode":1,"stderr":"limit reached; outcome is unknown"}', true],
  ] as const) await feature.onToolEnd!({ id, name: 'bash', input: {} }, { type: 'tool_result', tool_use_id: id, content, is_error });
  const active = await feature.beforeModelRequest!({ model: 'test', max_tokens: 100, messages: [{ role: 'user', content: 'continue' }] }, noModel);
  const note = JSON.stringify(active.messages);
  assert.match(note, /succeeded/);
  assert.match(note, /failed/);
  assert.doesNotMatch(note, /unknown|not-executed/);
});

test('script execution exit codes reach the evidence ledger without source payloads', async () => {
  const feature = createEvidenceFeature();
  await feature.onToolEnd!({ id: 'python', name: 'run_python', input: { code: 'PRIVATE_SOURCE' } }, { type: 'tool_result', tool_use_id: 'python', is_error: true, content: '{"status":"failed","stage":"execution","exitCode":7}' });
  await feature.onToolEnd!({ id: 'js', name: 'run_javascript', input: { code: 'PRIVATE_SOURCE' } }, { type: 'tool_result', tool_use_id: 'js', content: '{"status":"passed","exitCode":0}' });
  const request = await feature.beforeModelRequest!({ model: 'test', max_tokens: 100, messages: [{ role: 'user', content: 'continue' }] }, noModel);
  const note = JSON.stringify(request.messages);
  assert.match(note, /exitCode\\":7/);
  assert.match(note, /exitCode\\":0/);
  assert.doesNotMatch(note, /PRIVATE_SOURCE/);
});
