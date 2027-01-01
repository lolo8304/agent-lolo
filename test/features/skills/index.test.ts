import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelRequest } from '../../../src/features/feature.ts';
import { createSkillsFeature, verifySkills } from '../../../src/features/skills/index.ts';

const previousHome = process.env.HARNESS_HOME;
let home: string;
before(async () => { home = await mkdtemp(join(tmpdir(), 'harness-skills-test-home-')); process.env.HARNESS_HOME = home; });
after(async () => {
  if (previousHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

const request = (text: string): ModelRequest => ({ model: 'test', max_tokens: 100, system: 'Base rules', messages: [{ role: 'user', content: text }] });
const noModel = async (): Promise<never> => { throw new Error('Selection must not call a model'); };
const skill = (triggers: string, body: string) => `---\ndescription: Fixture workflow\ntriggers: ${triggers}\n---\n${body}`;

test('standalone verification validates the runtime catalog and returns names/paths without executing or exposing bodies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-skills-verify-'));
  await mkdir(join(root, 'skills'));
  const path = join(root, 'skills', 'skill-verify-fixture.md');
  try {
    await writeFile(path, skill('verify', 'SYNTHETIC_PRIVATE_BODY\nDo not execute this workflow during validation.'));
    const verified = await verifySkills({ directory: root });
    const resolved = await realpath(path);
    assert.ok(verified.some(item => item.name === 'verify-fixture' && item.path === resolved));
    assert.ok(verified.some(item => item.name === 'typescript-test'));
    assert.doesNotMatch(JSON.stringify(verified), /SYNTHETIC_PRIVATE_BODY/);
    await writeFile(path, 'Invalid metadata');
    await assert.rejects(verifySkills({ directory: root }), /metadata/);
    await rm(path);
    await mkdir(join(root, '.ssh'));
    await writeFile(join(root, '.ssh', 'synthetic'), skill('verify', 'SYNTHETIC_ONLY'));
    await symlink(join(root, '.ssh', 'synthetic'), path);
    let approvals = 0;
    await assert.rejects(verifySkills({ directory: root, authorize: async () => { approvals++; return false; } }), /Protected file access denied/);
    assert.ok(approvals > 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('built-in workflows load through explicit names without changing the transcript', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-skills-'));
  try {
    const feature = createSkillsFeature({ directory: root });
    for (const [prompt, name, evidence] of [
      ['Initialize a TypeScript repository', 'typescript-init', 'src/'],
      ['Implement a parser', 'typescript-write', 'test/'],
      ['Build the code', 'typescript-build', 'npm run build'],
      ['Test the code', 'typescript-test', 'sequential'],
      ['Run the code', 'typescript-run', 'npm start'],
      ['Use $typescript-test', 'typescript-test', 'sequential'],
      ['Use $bash-task', 'bash-task', "python3 - 'example value'"],
      ['Use skill-bash-task.md', 'bash-task', 'fresh one-time deletion confirmation'],
      ['Investigate a bug', 'systematic-debugging', 'Root cause investigation'],
      ['Fix unexpected behavior', 'systematic-debugging', 'One hypothesis'],
      ['The build is failing', 'systematic-debugging', 'regression test'],
      ['Use $systematic-debugging', 'systematic-debugging', 'Pattern analysis'],
      ['Use skill-systematic-debugging.md', 'systematic-debugging', 'sequential'],
      ['Separate classes so the code is testable', 'typescript-testable-design', 'Dependency boundaries'],
      ['Implement a TypeScript service', 'typescript-testable-design', 'setInterval'],
      ['Write deterministic tests', 'typescript-testable-design', 'no real elapsed time'],
      ['Use $typescript-testable-design', 'typescript-testable-design', 'Arrange'],
      ['Add a proper .gitignore for Node.js and TypeScript', 'typescript-gitignore', 'node_modules/'],
      ['Check ignored files', 'typescript-gitignore', 'git check-ignore'],
      ['Use $typescript-gitignore', 'typescript-gitignore', 'bin/'],
      ['Update README.md with a quick start', 'readme', 'README.md'],
      ['Commit all tracked and untracked changes with a message', 'git-workflow', 'git diff --cached'],
      ['Make a branch and push it', 'git-workflow', 'git switch -c'],
      ['Make a PR and merge it', 'github-pull-requests', 'gh pr merge'],
      ['Use $github-pull-requests', 'github-pull-requests', '--match-head-commit'],
    ]) {
      const original = request(`${prompt} $${name}`);
      const before = structuredClone(original);
      const result = await feature.beforeModelRequest!(original, noModel);
      assert.match(JSON.stringify(result.messages), new RegExp(`skill-${name}\\.md`));
      assert.ok(JSON.stringify(result.messages).includes(evidence));
      assert.equal(result.system, original.system);
      assert.deepEqual(original, before);
    }
    const unrelated = request('What is the capital of France?');
    assert.doesNotMatch(JSON.stringify((await feature.beforeModelRequest!(unrelated, noModel)).messages), /Selected skill guidance/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('repository skills override built-ins, refresh on manual turns, and preserve complete tool blocks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-skills-refresh-'));
  await mkdir(join(root, 'skills'));
  const path = join(root, 'skills', 'skill-typescript-test.md');
  try {
    await writeFile(path, skill('test', 'CUSTOM_FIRST'));
    const feature = createSkillsFeature({ directory: root });
    const original = request('Use $typescript-test');
    const first = await feature.beforeModelRequest!(original, noModel);
    assert.match(JSON.stringify(first.messages), /CUSTOM_FIRST/);
    assert.doesNotMatch(JSON.stringify(first.messages), /# Test TypeScript code sequentially/);
    await writeFile(path, skill('test', 'CUSTOM_SECOND'));
    const assistant: ModelRequest['messages'][number] = { role: 'assistant', content: [{ type: 'tool_use', id: 'one', name: 'calculate', input: {} }] };
    const results: ModelRequest['messages'][number] = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'one', content: '5' }] };
    const round = { ...original, messages: [...original.messages, assistant, results] };
    const same = await feature.beforeModelRequest!(round, noModel);
    assert.match(JSON.stringify(same.messages), /CUSTOM_FIRST/);
    assert.equal(same.messages[1], assistant);
    assert.equal(same.messages[2], results);
    const next = await feature.beforeModelRequest!({ ...round, messages: [...round.messages, { role: 'user', content: 'Use $typescript-test again' }] }, noModel);
    assert.match(JSON.stringify(next.messages), /CUSTOM_SECOND/);
    assert.doesNotMatch(JSON.stringify(next.messages), /CUSTOM_FIRST/);
    const unrelated = request('hello');
    assert.doesNotMatch(JSON.stringify((await feature.beforeModelRequest!(unrelated, noModel)).messages), /Selected skill guidance/);
    await rm(path);
    const fallback = await feature.beforeModelRequest!(request('Use $typescript-test'), noModel);
    assert.match(JSON.stringify(fallback.messages), /npm run test:coverage/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('block prompts, multiple matches, and phase forks get fresh selection without duplicate blocks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-skills-blocks-'));
  try {
    const feature = createSkillsFeature({ directory: root });
    const original: ModelRequest = { ...request(''), messages: [{ role: 'user', content: [{ type: 'text', text: 'Use $typescript-build and $typescript-test' }] }] };
    const result = await feature.beforeModelRequest!(original, noModel);
    const text = JSON.stringify(result.messages);
    assert.match(text, /skill-typescript-build/);
    assert.match(text, /skill-typescript-test/);
    assert.deepEqual((original.messages[0].content as unknown[]).length, 1);
    const same = await feature.beforeModelRequest!(original, noModel);
    assert.deepEqual(same, result);
    const worker = feature.fork!('worker');
    const phase = await worker.beforeModelRequest!(request('Use $typescript-run'), noModel);
    assert.match(JSON.stringify(phase.messages), /skill-typescript-run/);
    assert.doesNotMatch(JSON.stringify(phase.messages), /skill-typescript-test/);
    const empty: ModelRequest = { ...request(''), messages: [] };
    assert.equal(await feature.beforeModelRequest!(empty, noModel), empty);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('skill reads require protected-target approval and validate content before including it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-skills-safe-'));
  await mkdir(join(root, 'skills'));
  await mkdir(join(root, '.ssh'));
  const path = join(root, 'skills', 'skill-custom.md');
  try {
    await writeFile(join(root, '.ssh', 'synthetic'), skill('probe', 'SYNTHETIC_ONLY'));
    await symlink(join(root, '.ssh', 'synthetic'), path);
    let approvals = 0;
    const feature = createSkillsFeature({ directory: root, authorize: async () => { approvals++; return false; } });
    await assert.rejects(async () => feature.beforeModelRequest!(request('probe'), noModel), /Protected file access denied/);
    assert.ok(approvals > 0);
    const allowed = await createSkillsFeature({ directory: root, authorize: async () => true }).beforeModelRequest!(request('$custom'), noModel);
    assert.match(JSON.stringify(allowed.messages), /SYNTHETIC_ONLY/);
    await rm(path);
    for (const [contents, pattern] of [
      ['Missing metadata', /metadata/],
      [skill('', 'body'), /triggers/],
      [skill('probe', ''), /body/],
      ['x'.repeat(33 * 1024), /32 KiB/],
      [Buffer.from([0xff]), /encoded data/],
    ] as const) {
      await writeFile(path, contents);
      await assert.rejects(async () => createSkillsFeature({ directory: root }).beforeModelRequest!(request('probe'), noModel), pattern);
    }
    await rm(path);
    await mkdir(path);
    await assert.rejects(async () => createSkillsFeature({ directory: root }).beforeModelRequest!(request('probe'), noModel), /regular file/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('catalog limits reject excessive files and total bytes without model calls', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-skills-limits-'));
  await mkdir(join(root, 'skills'));
  try {
    for (let index = 0; index < 28; index++) await writeFile(join(root, 'skills', `skill-fixture-${index}.md`), skill('probe', 'body'));
    await assert.rejects(async () => createSkillsFeature({ directory: root }).beforeModelRequest!(request('probe'), noModel), /32 file/);
    await rm(join(root, 'skills'), { recursive: true });
    await mkdir(join(root, 'skills'));
    for (let index = 0; index < 5; index++) await writeFile(join(root, 'skills', `skill-large-${index}.md`), skill('probe', 'x'.repeat(25 * 1024)));
    await assert.rejects(async () => createSkillsFeature({ directory: root }).beforeModelRequest!(request('probe'), noModel), /128 KiB/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('skill triggers remain hints while explicit names load bodies and unrelated filenames are ignored', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-skills-literal-'));
  await mkdir(join(root, 'skills'));
  try {
    await writeFile(join(root, 'skills', 'notes.md'), 'Not a skill');
    await writeFile(join(root, 'skills', 'skill-custom.md'), skill('a+b, exact phrase', 'LITERAL_SENTINEL'));
    const feature = createSkillsFeature({ directory: root });
    for (const prompt of ['$custom', 'skill-custom.md']) {
      assert.match(JSON.stringify((await feature.beforeModelRequest!(request(prompt), noModel)).messages), /LITERAL_SENTINEL/);
    }
    for (const prompt of ['please a+b', 'EXACT PHRASE', 'aaaab', 'preexact phrasepost', 'contest']) {
      const original = request(prompt);
      assert.doesNotMatch(JSON.stringify((await feature.beforeModelRequest!(original, noModel)).messages), /LITERAL_SENTINEL/);
    }
    await rm(join(root, 'skills'), { recursive: true });
    await mkdir(join(root, '.ssh'));
    await symlink(join(root, '.ssh'), join(root, 'skills'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(async () => createSkillsFeature({ directory: root, authorize: async () => false }).beforeModelRequest!(request('probe'), noModel), /Protected file access denied/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
