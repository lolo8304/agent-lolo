import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { AgentHarness } from '../../../src/harness.ts';
import { createGuidanceFeature } from '../../../src/features/guidance/index.ts';
import { createSkillsFeature } from '../../../src/features/skills/index.ts';
import { createConsoleFeature } from '../../../src/features/console/index.ts';
import calculate from '../../../src/tools/math/calculate.command.ts';

const skill = (body: string) => `---\ndescription: Fixture workflow\ntriggers: workflow-probe\n---\n${body}`;
const response = (content: unknown[], stop_reason = 'end_turn') => ({ content, stop_reason } as Anthropic.Message);

test('yellow context notices report new and changed files without repeating on tool rounds or unchanged turns', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-context-notice-'));
  await mkdir(join(root, 'skills'));
  const guidancePath = join(root, 'agent.md');
  const skillPath = join(root, 'skills', 'skill-probe.md');
  await writeFile(guidancePath, 'GUIDANCE_CONTENT_NOT_FOR_LOGS');
  await writeFile(skillPath, skill('SKILL_CONTENT_NOT_FOR_LOGS'));
  const output: string[] = [];
  let calls = 0;
  const harness = new AgentHarness({ model: 'test', tools: [calculate], features: [
    createGuidanceFeature({ directory: root }), createSkillsFeature({ directory: root }),
    createConsoleFeature({ verbose: 1, color: true, write: text => output.push(text) }),
  ], createMessage: async () => ++calls === 1
    ? response([{ type: 'tool_use', id: 'one', name: 'calculate', input: { operation: 'add', a: 1, b: 2 } }], 'tool_use')
    : response([{ type: 'text', text: 'done' }]) });
  const notices = () => output.filter(line => line.includes('context>'));
  try {
    await harness.run('$probe');
    assert.equal(calls, 2);
    assert.equal(notices().length, 2);
    for (const line of notices()) assert.match(line, /\u001b\[33mcontext>/);
    assert.match(notices()[0], /added agent\.md:/);
    assert.match(notices()[1], /added skill:/);
    assert.ok(notices()[0].includes(guidancePath));
    assert.ok(notices()[1].includes(skillPath));
    assert.doesNotMatch(output.join(''), /GUIDANCE_CONTENT_NOT_FOR_LOGS|SKILL_CONTENT_NOT_FOR_LOGS/);
    await harness.run('$probe');
    assert.equal(notices().length, 2);
    await writeFile(guidancePath, 'UPDATED_GUIDANCE_CONTENT');
    await writeFile(skillPath, skill('UPDATED_SKILL_CONTENT'));
    await harness.run('$probe');
    assert.equal(notices().length, 4);
    assert.match(notices()[2], /updated agent\.md:/);
    assert.match(notices()[3], /updated skill:/);
    await harness.run('unrelated');
    await harness.run('$probe');
    assert.equal(notices().length, 5, 'a deselected skill reports its return to context');
    assert.match(notices()[4], /added skill:/);
    await rm(guidancePath);
    await harness.run('unrelated');
    await writeFile(guidancePath, 'UPDATED_GUIDANCE_CONTENT');
    await harness.run('unrelated');
    assert.equal(notices().length, 6);
    assert.match(notices()[5], /added agent\.md:/);
    assert.doesNotMatch(JSON.stringify(harness.messages), /context>|GUIDANCE_CONTENT|SKILL_CONTENT/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('compaction is announced once without renewing exhausted budgets in quiet mode without entering history', async () => {
  const { createContextFeature } = await import('../../../src/features/context/index.ts');
  for (const recovery of [false, true]) {
    const output: string[] = [];
    let calls = 0;
    const original = 'Remember ORCHID. ' + 'x'.repeat(12000);
    const harness = new AgentHarness({ model: 'test', tools: [calculate], maxTaskTokens: 10000,
      initialMessages: [
        { role: 'user', content: original }, { role: 'assistant', content: 'Noted' },
        { role: 'user', content: 'Recent question' }, { role: 'assistant', content: 'Recent answer' },
      ],
      features: [createContextFeature({ compactAt: recovery ? 90000 : 1 }),
        createConsoleFeature({ verbose: 0, color: false, write: text => output.push(text) })],
      createMessage: async request => {
        if (typeof request.system === 'string' && request.system.startsWith('Summarize')) {
          return response([{ type: 'text', text: 'The user asked to remember ORCHID.' }]);
        }
        if (++calls === 1) return { ...response([{ type: 'tool_use', id: 'once', name: 'calculate', input: { operation: 'add', a: 1, b: 2 } }], 'tool_use'),
          usage: { input_tokens: recovery ? 10000 : 1, output_tokens: 1 } } as Anthropic.Message;
        return response([{ type: 'text', text: 'done' }]);
      },
    });
    if (recovery) await assert.rejects(harness.run('Calculate'), /task token limit/);
    else await harness.run('Calculate');
    const notices = output.filter(line => line.includes('context> compressed'));
    assert.equal(notices.length, recovery ? 0 : 1);
    if (!recovery) {
      assert.match(notices[0], /compressed: ~\d+ context tokens; task totals: 1 model calls, 0 tool rounds/);
      assert.doesNotMatch(notices[0], /\u001b/);
    }
    assert.equal(harness.messages[0].content, original);
    assert.doesNotMatch(JSON.stringify(harness.messages), /counters reset|context> compressed/);
  }
});
