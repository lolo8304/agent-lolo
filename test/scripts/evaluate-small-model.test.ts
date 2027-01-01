import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, scriptedModel, scenarios, fixtureTools, type Scenario } from '../../scripts/evaluate-small-model.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const previousHome = process.env.HARNESS_HOME;
let home: string;
before(async () => { home = await mkdtemp(join(tmpdir(), 'harness-evaluation-test-home-')); process.env.HARNESS_HOME = home; });
after(async () => {
  if (previousHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

test('deterministic comparison fixtures exercise both profiles without model or service access', async () => {
  const results = [];
  for (const profile of ['standard', 'local-small'] as const) for (const scenario of Object.keys(scenarios) as Scenario[]) {
    const result = await evaluate({ profile, scenario, createMessage: scriptedModel(scenario) });
    assert.equal(result.passed, true, JSON.stringify(result));
    results.push(result);
  }
  const standard = results.find(result => result.profile === 'standard' && result.scenario === 'calculate')!;
  const small = results.find(result => result.profile === 'local-small' && result.scenario === 'calculate')!;
  assert.ok(small.promptEstimate < standard.promptEstimate);
});

test('evaluation adapters cannot execute arbitrary shell, mutate files or contact services', async () => {
  for (const [name, input] of [['bash', { command: 'arbitrary' }], ['write_file', { path: '/fixture', content: 'x' }], ['gh_pr_list', { repo: 'fixture/example' }]] as const) {
    const tool = fixtureTools().find(tool => tool.definition.name === name)!;
    await assert.rejects(tool.run(input), /No operation executed/);
  }
});

test('a truncated answer matching expected text is still an incomplete fixture failure', async () => {
  let requests = 0;
  const result = await evaluate({ profile: 'local-small', scenario: 'inspect', createMessage: async () => (++requests === 1
    ? { content: [{ type: 'tool_use', id: 'read', name: 'read_file', input: { path: 'src/sum.ts' } }], stop_reason: 'tool_use' }
    : { content: [{ type: 'text', text: 'src/sum.ts supports empty input and returns 0.' }], stop_reason: 'max_tokens' }) as Anthropic.Message });
  assert.equal(result.calls, 1);
  assert.equal(result.paused, true);
  assert.equal(result.passed, false);
});

test('skill evaluation exercises explicit guidance and model-selected production loading in both profiles', async () => {
  assert.ok('skill-explicit' in scenarios);
  assert.ok('skill-select' in scenarios);
  for (const profile of ['standard', 'local-small'] as const) for (const scenario of ['skill-explicit', 'skill-select'] as const) {
    const result = await evaluate({ profile, scenario, createMessage: scriptedModel(scenario) });
    assert.equal(result.passed, true, JSON.stringify(result));
    assert.equal(result.skillBodySeen, true);
    assert.equal(result.skillCalculationVerified, true);
    assert.equal(result.skillLoads, scenario === 'skill-select' ? 1 : 0);
  }
});

test('claiming a skill verification code without executing its workflow fails evaluation', async () => {
  const result = await evaluate({ profile: 'local-small', scenario: 'skill-explicit', createMessage: async () => ({
    content: [{ type: 'text', text: 'SKILL_VERIFIED_5' }], stop_reason: 'end_turn',
  }) as Anthropic.Message });
  assert.equal(result.passed, false);
});

test('a model-selected skill must load before its calculation, rather than just matching the final answer', async () => {
  let requests = 0;
  const result = await evaluate({ profile: 'local-small', scenario: 'skill-select', createMessage: async () => {
    requests++;
    if (requests === 1) return { content: [{ type: 'tool_use', id: 'premature', name: 'calculate', input: { operation: 'add', a: 2, b: 3 } }], stop_reason: 'tool_use' } as Anthropic.Message;
    if (requests === 2) return { content: [{ type: 'tool_use', id: 'late', name: 'read_skill', input: { name: 'evaluation-check' } }], stop_reason: 'tool_use' } as Anthropic.Message;
    return { content: [{ type: 'text', text: 'SKILL_VERIFIED_5' }], stop_reason: 'end_turn' } as Anthropic.Message;
  } });
  assert.equal(result.passed, false);
  assert.equal(result.skillLoads, 1);
  assert.equal(result.skillCalculationVerified, false);
});

test('a different calculation producing the same number does not verify the requested skill workflow', async () => {
  let requests = 0;
  const result = await evaluate({ profile: 'local-small', scenario: 'skill-explicit', createMessage: async () => (++requests === 1
    ? { content: [{ type: 'tool_use', id: 'wrong-operation', name: 'calculate', input: { operation: 'divide', a: 10, b: 2 } }], stop_reason: 'tool_use' }
    : { content: [{ type: 'text', text: 'SKILL_VERIFIED_5' }], stop_reason: 'end_turn' }) as Anthropic.Message });
  assert.equal(result.passed, false);
  assert.equal(result.skillCalculationVerified, false);
});

test('skill failures retain tool and error categories without argument or diagnostic payloads', async () => {
  let requests = 0;
  const result = await evaluate({ profile: 'standard', scenario: 'skill-explicit', createMessage: async () => {
    requests++;
    if (requests === 1) return { content: [{ type: 'tool_use', id: 'calculation', name: 'calculate', input: { operation: 'add', a: 2, b: 3 } }], stop_reason: 'tool_use' } as Anthropic.Message;
    if (requests === 2) return { content: [{ type: 'tool_use', id: 'unnecessary', name: 'bash', input: { command: 'SYNTHETIC_PRIVATE_ARGUMENT' } }], stop_reason: 'tool_use' } as Anthropic.Message;
    return { content: [{ type: 'text', text: 'SKILL_VERIFIED_5' }], stop_reason: 'end_turn' } as Anthropic.Message;
  } });
  assert.equal(result.passed, false);
  assert.deepEqual(result.skillToolTrace, [
    { tool: 'calculate', outcome: 'success' },
    { tool: 'bash', outcome: 'error', errorKind: 'workflow-complete' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_PRIVATE_ARGUMENT/);
});

test('skill verification requests a tool-free final answer after the required workflow results', async () => {
  let requests = 0;
  const model = scriptedModel('skill-select');
  const result = await evaluate({ profile: 'standard', scenario: 'skill-select', createMessage: async request => {
    if (++requests === 3) assert.equal(request.tools, undefined);
    return model(request);
  } });
  assert.equal(result.passed, true);
  assert.equal(result.finalAnswerRequests, 1);
});
