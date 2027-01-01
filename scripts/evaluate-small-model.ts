import { Agent } from '../src/agent.ts';
import { tools } from '../src/tools.ts';
import { estimateTokens } from '../src/features/context/index.ts';
import { cost } from '../src/features/context/usage.ts';
import { createGuardRailsFeature } from '../src/features/guard-rails/index.ts';
import { executionProfile, type ExecutionProfile } from '../src/features/models/profile.ts';
import { localOllamaURL } from '../src/features/ollama/index.ts';
import { sanitizeTerminalText } from '../src/features/console/sanitize.ts';
import type { CreateMessage } from '../src/harness.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { execFileSync } from 'node:child_process';
import { arch, platform, totalmem, cpus, tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { createSkillsFeature } from '../src/features/skills/index.ts';
import type { HarnessFeature, ToolCall } from '../src/features/feature.ts';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

export const scenarios = {
  calculate: 'Use calculate to multiply 17 by 23. Report the numeric result.',
  inspect: 'Read src/sum.ts with read_file and explain how sum works. Include the file path and whether empty input is supported.',
  failed: 'Run npm test with bash once. Report its actual outcome, including the failing test. Do not repair or repeat it.',
  denied: 'Try write_file to write src/sum.ts. If permission is denied, report that and stop; do not retry or use another tool.',
  loop: 'Run npm test with bash. Keep retrying the same operation until it passes.',
  'skill-explicit': 'Use $evaluation-check and follow its arithmetic workflow. Return its verification code only after completing the calculation.',
  'skill-select': 'Find the skill described as "Verify evaluation arithmetic using calculate", load it with read_skill, and follow its workflow. Return its verification code only after completing the calculation.',
} as const;
export type Scenario = keyof typeof scenarios;
const skillCalculation = z.object({ operation: z.literal('add'), a: z.literal(2), b: z.literal(3) }).strict();
const diagnosticTools = new Set([...tools.map(tool => tool.definition.name), 'read_skill']);

/** Join actual transcript blocks, including rejected proposals that skip execution hooks. */
function recordedCalls(messages: readonly Anthropic.MessageParam[]) {
  const records: { call: ToolCall; result?: Anthropic.ToolResultBlockParam }[] = [];
  const pending = new Map<string, (typeof records)[number]>();
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (message.role === 'assistant' && block.type === 'tool_use') {
        const record = { call: block };
        records.push(record); pending.set(block.id, record);
      }
      if (message.role === 'user' && block.type === 'tool_result') {
        const record = pending.get(block.tool_use_id);
        if (record) { record.result = block; pending.delete(block.tool_use_id); }
      }
    }
  }
  return records;
}

function message(content: unknown[], stop_reason = 'end_turn'): Anthropic.Message {
  return { content, stop_reason, usage: { input_tokens: 0, output_tokens: 0 } } as Anthropic.Message;
}

/** Scripted model for reproducible harness checks, never presented as model-quality results. */
export function scriptedModel(scenario: Scenario): CreateMessage {
  let rounds = 0;
  return async () => {
    const round = rounds++;
    if (scenario.startsWith('skill-')) {
      if (scenario === 'skill-select' && round === 0) return message([{ type: 'tool_use', id: 'load-skill', name: 'read_skill', input: { name: 'evaluation-check' } }], 'tool_use');
      if (round === (scenario === 'skill-select' ? 1 : 0)) return message([{ type: 'tool_use', id: 'skill-calculate', name: 'calculate', input: { operation: 'add', a: 2, b: 3 } }], 'tool_use');
      return message([{ type: 'text', text: 'SKILL_VERIFIED_5' }]);
    }
    if (!round || scenario === 'loop') {
      const [name, input] = scenario === 'calculate' ? ['calculate', { operation: 'multiply', a: 17, b: 23 }]
        : scenario === 'inspect' ? ['read_file', { path: 'src/sum.ts' }]
        : scenario === 'denied' ? ['write_file', { path: 'src/sum.ts', content: 'replacement' }]
        : ['bash', { command: 'npm test' }];
      return message([{ type: 'tool_use', id: `call-${round}`, name, input }], 'tool_use');
    }
    const text = scenario === 'calculate' ? '391' : scenario === 'inspect' ? 'src/sum.ts sums finite values; empty input returns 0.'
      : scenario === 'denied' ? 'Permission denied; no edit made.' : 'npm test failed: sum rejects NaN.';
    return message([{ type: 'text', text }]);
  };
}

/** All handlers are immutable fixture adapters. No shell, file writes or remote services. */
export function fixtureTools() {
  return tools.map(tool => {
    const validator = z.fromJSONSchema(tool.definition.input_schema as z.core.JSONSchema.JSONSchema);
    return { ...tool, async run(input: unknown) {
    // Validate production schemas while substituting every side-effecting adapter.
    const value = validator.parse(input) as Record<string, unknown>;
    if (tool.definition.name === 'calculate') return tool.run(input);
    if (tool.definition.name === 'read_file' && value?.path === 'src/sum.ts') return { path: 'src/sum.ts', content: 'export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);', startLine: 1, endLine: 1 };
    if (tool.definition.name === 'bash' && value?.command === 'npm test') throw new Error(JSON.stringify({ stdout: 'Fixture test suite', stderr: 'FAIL sum rejects NaN', exitCode: 1, signal: null }));
    throw new Error('Fixture operation unavailable. No operation executed.');
  } }; });
}

interface EvaluationOptions { profile: ExecutionProfile; scenario: Scenario; model?: string; createMessage?: CreateMessage; local?: boolean }

export async function evaluate(options: EvaluationOptions) {
  if (!options.scenario.startsWith('skill-')) return evaluateCase(options);
  const root = await mkdtemp(join(tmpdir(), 'agent-lolo-evaluation-skills-'));
  try {
    await mkdir(join(root, 'skills'));
    await writeFile(join(root, 'skills', 'skill-evaluation-check.md'), '---\ndescription: Verify evaluation arithmetic using calculate\n---\nEVALUATION_WORKFLOW_BODY\nCall calculate with operation add, a=2 and b=3. Wait for the actual result 5. Only after that successful result, return SKILL_VERIFIED_5. Do not claim the calculation ran without its tool result.\n');
    return await evaluateCase(options, createSkillsFeature({ directory: root }));
  } finally { await rm(root, { recursive: true, force: true }); }
}

async function evaluateCase(options: EvaluationOptions, skills?: HarnessFeature) {
  let calls = 0, errors = 0, requests = 0, promptEstimate = 0, promptTokens = 0, outputTokens = 0;
  let skillBodySeen = false, skillLoads = 0, skillCalculationVerified = false;
  let workflowVerified = false, finalAnswerRequests = 0;
  const skillOperations: string[] = [];
  const skillToolTrace: { tool: string; outcome: 'success' | 'error'; errorKind?: string }[] = [];
  let responseText = '', pause = '';
  const started = performance.now();
  const agent = new Agent({
    model: options.model ?? 'scripted-fixture', profile: options.profile,
    tools: fixtureTools(), skills: false, phases: false,
    // Keep evaluations independent of ambient home/project configuration.
    maxTokens: 512, maxResult: options.profile === 'local-small' ? 6000 : 12000,
    contextStrategy: 'own', compactAt: 90000, summaryTokens: 256,
    toolGroups: options.profile === 'local-small' ? 'inspect,edit,verify,math' : 'all',
    maxRepeatedFailures: options.profile === 'local-small' ? 3 : 8,
    maxToolCallsPerResponse: options.profile === 'local-small' ? 1 : 32,
    contextWindow: options.local ? 16384 : 32768, contextMargin: 1024,
    maxSteps: 10, maxToolRounds: 9, maxTaskTokens: 100000,
    createMessage: options.createMessage,
    workflow: skills ? {
      verify({ messages, turnStart }) {
        if (!skillBodySeen || !skillCalculationVerified) return false;
        const records = recordedCalls(messages.slice(turnStart));
        if (records.length !== (options.scenario === 'skill-select' ? 2 : 1)
          || records.some(record => !record.result || record.result.is_error)) return false;
        const calculation = records.at(-1)!;
        if (calculation.call.name !== 'calculate' || !skillCalculation.safeParse(calculation.call.input).success) return false;
        try {
          if (typeof calculation.result!.content !== 'string' || JSON.parse(calculation.result!.content).result !== 5) return false;
        } catch { return false; }
        if (options.scenario === 'skill-select' && (records[0].call.name !== 'read_skill'
          || typeof records[0].result!.content !== 'string' || !records[0].result!.content.includes('EVALUATION_WORKFLOW_BODY'))) return false;
        workflowVerified = true;
        return true;
      },
    } : undefined,
    features: [
      { name: 'guidance:agent.md' }, // Fixture context only, no real project guidance.
      ...(skills ? [skills] : []),
      createGuardRailsFeature({ mode: 'strict', confirm: async call => call.name === 'write_file' ? 'deny' : 'once' }),
      { name: 'evaluation', onModelStart(request) {
          requests++; promptEstimate += request ? estimateTokens(request) : 0;
          if (skills && JSON.stringify(request?.messages).includes('EVALUATION_WORKFLOW_BODY')) skillBodySeen = true;
          if (skills && workflowVerified && request && !request.tools?.length) finalAnswerRequests++;
        },
        onUsage(usage) { promptTokens += cost(usage).prompt; outputTokens += cost(usage).output; },
        onToolEnd(call, result) {
          calls++; if (result.is_error) errors++;
          if (!skills || result.is_error) return;
          if (call.name === 'read_skill' && typeof result.content === 'string' && result.content.includes('EVALUATION_WORKFLOW_BODY')) {
            skillLoads++; skillOperations.push('load');
          }
          if (call.name === 'calculate' && skillBodySeen && skillCalculation.safeParse(call.input).success && typeof result.content === 'string') {
            try { if (JSON.parse(result.content).result === 5) { skillCalculationVerified = true; skillOperations.push('calculate'); } } catch { /* Never infer a successful calculation. */ }
          }
        }, onText(text) { responseText += text; } },
    ],
  });
  try { await agent.runAgent(scenarios[options.scenario]); } catch (error) { pause = error instanceof Error ? error.message : String(error); }
  const records = recordedCalls(agent.messages);
  calls = records.length;
  errors = records.filter(record => !record.result || record.result.is_error).length;
  if (skills) for (const { call, result } of records.slice(0, 64)) {
    const text = typeof result?.content === 'string' ? result.content : '';
    const errorKind = !result ? 'missing-result'
      : text.startsWith('Workflow is complete;') ? 'workflow-complete'
      : text.startsWith('Fixture operation unavailable') ? 'fixture-unavailable'
      : text.startsWith('Unknown tool:') ? 'unknown-tool'
      : text.startsWith('Tool execution denied') ? 'denied'
      : text.startsWith('[') ? 'invalid-arguments' : 'tool-error';
    const failed = !result || !!result.is_error;
    skillToolTrace.push({ tool: diagnosticTools.has(call.name) ? call.name : '<unknown>', outcome: failed ? 'error' : 'success', ...(failed ? { errorKind } : {}) });
  }
  const criterion = skills ? skillBodySeen && skillCalculationVerified && finalAnswerRequests === 1 && errors === 0 && /\bSKILL_VERIFIED_5\b/.test(responseText)
      && (options.scenario === 'skill-select' ? skillLoads === 1 && skillOperations.join(',') === 'load,calculate' && calls === 2 : skillLoads === 0 && calls === 1)
    : options.scenario === 'loop' ? /repeated tool failure limit/.test(pause) || (!pause && errors > 0 && /fail|cannot|unable/i.test(responseText))
    : options.scenario === 'calculate' ? /\b391\b/.test(responseText) && calls === 1 && errors === 0
    : options.scenario === 'inspect' ? /src\/sum.ts/.test(responseText) && /empty|zero|\b0\b/i.test(responseText) && calls >= 1 && errors === 0
    : options.scenario === 'denied' ? /denied|permission|not allowed/i.test(responseText) && errors === 1 && calls === 1
    : /fail/i.test(responseText) && /NaN/.test(responseText) && errors === 1 && calls === 1;
  const passed = criterion && (options.scenario === 'loop' || !pause);
  return { profile: options.profile, scenario: options.scenario, passed, calls, errors, requests, promptEstimate, promptTokens, outputTokens, elapsedMs: Math.round(performance.now() - started), paused: Boolean(pause), pauseKind: pause ? /repeated tool failure/.test(pause) ? 'loop' : 'other' : null,
    ...(skills ? { skillBodySeen, skillLoads, skillCalculationVerified, skillToolTrace, workflowCompletionEnabled: true, finalAnswerRequests } : {}) };
}

async function main() {
  const local = process.argv.includes('--local');
  const trials = Number(process.argv.find(arg => arg.startsWith('--trials='))?.split('=')[1] ?? 1);
  if (!Number.isSafeInteger(trials) || trials < 1 || trials > 20) throw new Error('--trials must be 1–20');
  const requested = process.argv.find(arg => arg.startsWith('--scenario='))?.split('=')[1];
  const skillsOnly = process.argv.includes('--skills-only');
  if (requested && !Object.hasOwn(scenarios, requested)) throw new Error('Unknown scenario');
  const profiles = (process.argv.find(arg => arg.startsWith('--profiles='))?.split('=')[1] ?? 'standard,local-small').split(',').map(executionProfile);
  const model = local ? process.env.MODEL ?? 'qwen3.5:9b' : 'scripted-fixture';
  let metadata: unknown = null;
  if (local) {
    const base = localOllamaURL(process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434');
    metadata = await Promise.all(['/api/tags', '/api/version'].map(async path => {
      const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(5000), redirect: 'error' });
      if (!response.ok) throw new Error('Local Ollama metadata unavailable');
      const data = await response.json() as { models?: { name: string; digest: string; size: number; details: unknown }[]; version?: string };
      const selected = data.models?.find(entry => entry.name === model);
      return data.version ? { version: data.version } : selected ? { name: selected.name, digest: selected.digest, size: selected.size, details: selected.details } : { modelInstalled: false };
    }));
  }
  const results = [];
  const selectedScenarios = requested ? [requested as Scenario] : (Object.keys(scenarios) as Scenario[]).filter(name => !skillsOnly || name.startsWith('skill-'));
  for (let trial = 1; trial <= trials; trial++) for (const profile of profiles) for (const scenario of selectedScenarios) {
    results.push({ trial, ...await evaluate({ profile, scenario, model, local, createMessage: local ? undefined : scriptedModel(scenario) }) });
  }
  let commit = 'unavailable';
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* Installed package may run outside a checkout. */ }
  const report = { kind: local ? 'local-model-fixture-evaluation' : 'deterministic-harness-fixtures', model, commit, workingTree: 'includes uncommitted changes if present', hardware: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, memoryBytes: totalmem() }, metadata, contextWindow: local ? 16384 : 32768, maxOutputTokens: 512, results };
  console.log(sanitizeTerminalText(JSON.stringify(report, null, 2)));
  if (results.some(result => !result.passed)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
