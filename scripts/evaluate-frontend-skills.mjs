import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { AgentHarness } from '../src/harness.ts';
import { createSkillsFeature } from '../src/features/skills/index.ts';

// Read-only evaluation: the only available tool is the actual runtime skill loader.
const names = ['react', 'nodejs', 'typescript-patterns', 'tailwindcss', 'react-uiux'];
const bodies = new Map(await Promise.all(names.map(async name => {
  const source = await readFile(new URL(`../skills/skill-${name}.md`, import.meta.url), 'utf8');
  return [name, source.split(/---\r?\n/).slice(2).join('---\n').trim()];
})));
const response = content => ({ content, stop_reason: 'end_turn' });
const report = { kind: 'frontend-skill-evaluation', scope: 'Combined design review; no generated application or browser interaction was executed. Automated checks screen for coverage; semantic review is required.', explicit: [], live: null };
for (const name of names) {
  let requests = 0;
  const harness = new AgentHarness({ model: 'fixture', tools: [], features: [createSkillsFeature()], createMessage: async request => {
    requests++;
    assert.ok(JSON.stringify(request.messages).includes(JSON.stringify(bodies.get(name)).slice(1, -1)), `${name}: full body missing`);
    return response([{ type: 'text', text: 'Loaded.' }]);
  } });
  await harness.run(`Use $${name} for this task.`);
  assert.equal(requests, 1);
  report.explicit.push({ name, fullBodyDelivered: true });
}
console.log('All five explicit skill-loading probes passed.');
if (process.argv.includes('--live')) {
  const model = process.env.MODEL || 'qwen3.5:9b';
  const client = new Anthropic({ baseURL: 'http://localhost:11434', apiKey: 'ollama', maxRetries: 0 });
  const loaded = [], calls = [], delivered = new Set();
  let answer = '';
  const signal = AbortSignal.timeout(600000);
  const harness = new AgentHarness({ model, tools: [], maxTokens: 2400, maxSteps: 8,
    system: 'You are reviewing an application design. Consult relevant skills from the catalog before answering. Only read_skill is available. Return concrete corrections, not a claim that files were changed. Keep the final answer under 700 words.',
    features: [createSkillsFeature(), { name: 'evaluation-observer',
      onContextAdded(addition) { loaded.push(addition.path.split('/').at(-1)); },
      onToolEnd(call, result) { calls.push({ name: call.name, input: call.input, error: !!result.is_error }); },
      onText(text) { answer += text; },
    }],
    createMessage: async request => {
      const serialized = JSON.stringify(request.messages);
      for (const [name, body] of bodies) if (serialized.includes(JSON.stringify(body).slice(1, -1))) delivered.add(name);
      return client.messages.create(request, { signal });
    },
  });
  let error;
  try {
    await harness.run('Review this React + Node.js + TypeScript + Tailwind CSS design and propose specific fixes. The React list uses random keys, copies derived props into state and never cleans up subscriptions. The Node endpoint casts request JSON to its domain type, trusts the client ownerId and starts unbounded asynchronous work without awaiting it. TypeScript represents loading/success/error with independent booleans and casts external input with any. Tailwind builds class names as bg-${color}-500 and uses fixed-height containers that clip text. The UI stacks huge cards and repeated descriptions vertically; tabs only update local state and every page has the same URL. We need a compact interface with more tabs and horizontal comparison tables, direct links to every page/tab, reload restoration, and correct browser Back and Forward. Consult the relevant available workflows before reviewing.');
  } catch (cause) { error = cause.message; }
  const checks = {
    react: /stable|domain.{0,12}id/i.test(answer) && /deriv|calculat/i.test(answer) && /clean.?up|unsubscribe/i.test(answer),
    nodejs: /validat/i.test(answer) && /authoriz|authenticated|ownership|server.side/i.test(answer) && /await/i.test(answer) && /bound|limit.{0,15}concurr|concurr.{0,15}limit/i.test(answer),
    typescript: /discriminat|tagged.union/i.test(answer) && /unknown/i.test(answer),
    tailwindcss: /static|complete.class|class.{0,25}map|map.{0,25}class/i.test(answer) && /fixed.height|clip|overflow|content.driven|min.height/i.test(answer),
    uiux: /tabs/i.test(answer) && /tables?\b/i.test(answer) && /back/i.test(answer) && /forward/i.test(answer) && /reload|refresh|direct/i.test(answer) && /push/i.test(answer) && /replace/i.test(answer),
  };
  report.live = { checks, passed: !error && names.every(name => delivered.has(name)) && Object.values(checks).every(Boolean) && calls.every(call => !call.error), model, loaded, calls, fullBodiesDelivered: [...delivered], allFiveLoaded: names.every(name => delivered.has(name)), answer, ...(error ? { error } : {}) };
  console.log(JSON.stringify(report.live, null, 2));
}
const output = new URL('../evaluations/frontend-skills.json', import.meta.url);
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
if (report.live && !report.live.passed) process.exitCode = 1;
