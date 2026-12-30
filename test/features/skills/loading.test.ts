import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { AgentHarness } from '../../../src/harness.ts';
import { createSkillsFeature } from '../../../src/features/skills/index.ts';

const response = (content: unknown[], stop_reason = 'end_turn') => ({ content, stop_reason } as Anthropic.Message);

test('model loads a triggerless skill from the compact catalog through validated, grouped tools', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-skill-loading-'));
  await mkdir(join(root, 'skills'));
  await writeFile(join(root, 'skills', 'skill-probe.md'), '---\ndescription: Investigate intermittent failures\n---\nPRIVATE_WORKFLOW_BODY');
  let calls = 0;
  const notices: string[] = [];
  const feature = createSkillsFeature({ directory: root });
  const harness = new AgentHarness({ model: 'test', tools: [], features: [feature, {
    name: 'observer', onContextAdded: async addition => { notices.push(addition.path); },
  }], createMessage: async request => {
    calls++;
    assert.ok(request.tools?.some(tool => 'name' in tool && tool.name === 'read_skill'));
    if (calls === 1) {
      assert.match(JSON.stringify(request.messages), /Investigate intermittent failures/);
      assert.doesNotMatch(JSON.stringify(request.messages), /PRIVATE_WORKFLOW_BODY/);
      return response([
        { type: 'text', text: 'I will load the relevant workflow.' },
        { type: 'tool_use', id: 'bad', name: 'read_skill', input: { name: '../probe' } },
        { type: 'tool_use', id: 'missing', name: 'read_skill', input: { name: 'missing' } },
        { type: 'tool_use', id: 'ok', name: 'read_skill', input: { name: 'probe' } },
      ], 'tool_use');
    }
    assert.match(JSON.stringify(request.messages), /PRIVATE_WORKFLOW_BODY/);
    return response([{ type: 'text', text: 'done' }]);
  } });
  try {
    await harness.run('Track down this flaky failure');
    const results = harness.messages[2].content as Anthropic.ToolResultBlockParam[];
    assert.deepEqual(results.map(result => [result.tool_use_id, !!result.is_error]), [['bad', true], ['missing', true], ['ok', false]]);
    assert.equal(notices.length, 1);
    assert.equal((harness.messages[1].content as unknown[]).length, 4);
    assert.equal(harness.messages[0].content, 'Track down this flaky failure');
    await harness.run('hello');
    assert.equal(notices.length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('skill loading honors authorization and phase forks have isolated runtime tools', async () => {
  const feature = createSkillsFeature();
  let calls = 0;
  const harness = new AgentHarness({ model: 'test', tools: [], features: [feature, {
    name: 'deny', authorizeTool: async () => false,
  }], createMessage: async request => {
    if (++calls === 1) return response([{ type: 'tool_use', id: 'one', name: 'read_skill', input: { name: 'typescript-test' } }], 'tool_use');
    assert.match(JSON.stringify(request.messages.at(-1)), /denied by guard rails/);
    assert.doesNotMatch(JSON.stringify(request.messages), /# Test TypeScript code sequentially/);
    return response([{ type: 'text', text: 'done' }]);
  } });
  await harness.run('Verify the code');
  const worker = feature.fork!('worker');
  assert.notEqual(worker.tools![0], feature.tools![0]);
  await assert.rejects(worker.tools![0].run({ name: 'typescript-test' }), /Unknown skill/);
  assert.throws(() => new AgentHarness({ model: 'test', tools: feature.tools!, features: [feature], createMessage: async () => response([]) }), /Duplicate tool/);
});
