import { createProgressFeature } from './features/progress/index.ts';
import { preloadOllama } from './features/ollama/preload.ts';
import { createGuidanceFeature, type GuidanceSnapshot } from './features/guidance/index.ts';
import { createSkillsFeature } from './features/skills/index.ts';
import { withCancellation } from './features/cancellation/index.ts';
import Anthropic from '@anthropic-ai/sdk';
import { verifyOllama, localOllamaURL } from './features/ollama/index.ts';
import { createGuardRailsFeature, parseGuardRailsMode } from './features/guard-rails/index.ts';
import { parseValidateXML } from './features/xml-validation/index.ts';
import { AgentHarness, type CreateMessage } from './harness.ts';
import type { HarnessFeature } from './features/feature.ts';
import { CONTEXT, SUMMARY_TOKENS, createContextFeature, parseContextStrategy, type ContextStrategy } from './features/context/index.ts';
import { createRunPhaseTool } from './tools/orchestration/run-phase.ts';
import { LEAD, PHASE, phaseFeatures } from './features/phases/index.ts';
import type { TaskBudget } from './features/guard-rails/budget.ts';
import { tools as defaultTools, type AgentTool } from './tools.ts';

export interface AgentOptions {
  model?: string;
  signal?: AbortSignal;
  streaming?: boolean;
  ready?: Promise<void>;
  guidance?: { snapshot?: GuidanceSnapshot; onChange?: (snapshot: GuidanceSnapshot) => void | Promise<void> };
  skills?: boolean;
  initialMessages?: readonly Anthropic.MessageParam[];
  onHistoryChange?: (messages: readonly Anthropic.MessageParam[]) => Promise<void>;
  system?: string;
  validateXML?: boolean;
  phases?: boolean;
  maxPhases?: number;
  phaseMaxSteps?: number;
  phaseMaxTokens?: number;
  baseURL?: string;
  tools?: readonly AgentTool[];
  features?: readonly HarnessFeature[];
  maxTokens?: number;
  maxToolRounds?: number;
  maxSteps?: number;
  maxTaskTokens?: number;
  createMessage?: CreateMessage;
  contextStrategy?: ContextStrategy;
  compactAt?: number;
  summaryTokens?: number;
  maxResult?: number;
}

/** An agent composes its model, tools, features, and conversation harness. */
export class Agent {
  readonly model: string;
  private readonly harness: AgentHarness;
  private readonly signal?: AbortSignal;

  constructor(options: AgentOptions = {}) {
    this.signal = options.signal;
    this.model = options.model ?? process.env.MODEL ?? 'qwen3.5:9b';
    const createMessage = options.createMessage ?? (() => {
      const baseURL = localOllamaURL(options.baseURL ?? process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434').toString();
      const client = new Anthropic({
        baseURL,
        apiKey: 'ollama',
        maxRetries: 0,
        timeout: 120_000,
      });
      let ready: Promise<void> | undefined = options.ready;
      return async (request: Parameters<CreateMessage>[0], onFirstToken?: () => void) => {
        options.signal?.throwIfAborted();
        try { await (ready ??= (async () => {
          await verifyOllama(baseURL, this.model);
          await preloadOllama(baseURL, this.model, fetch, options.signal);
        })()); }
        catch (error) { ready = undefined; throw error; }
        options.signal?.throwIfAborted();
        if (!options.streaming) return client.messages.create(request, { signal: options.signal });
        const stream = client.messages.stream(request, { signal: options.signal });
        stream.once('text', () => onFirstToken?.());
        stream.once('thinking', () => onFirstToken?.());
        stream.once('inputJson', () => onFirstToken?.());
        return stream.finalMessage();
      };
    })();
    const suppliedFeatures = options.features ?? [];
    // A library caller without UI must fail closed for operations requiring consent.
    const features = suppliedFeatures.some(feature => feature.authorizeTool) ? suppliedFeatures : [
      ...suppliedFeatures,
      createGuardRailsFeature({ mode: parseGuardRailsMode(process.env.GUARD_RAILS), confirm: async () => 'deny' }),
    ];
    const context = features.some(feature => feature.name.startsWith('context:')) ? [] : [createContextFeature({
      strategy: parseContextStrategy(options.contextStrategy ?? process.env.CONTEXT_STRATEGY),
      compactAt: options.compactAt ?? Number(process.env.COMPACT_AT ?? 90_000),
      summaryTokens: options.summaryTokens ?? Number(process.env.SUMMARY_TOKENS ?? SUMMARY_TOKENS),
      maxResult: options.maxResult ?? Number(process.env.MAX_RESULT ?? 12_000),
    })];
    const guidance = features.some(feature => feature.name === 'guidance:agent.md') ? [] : [createGuidanceFeature({
      ...options.guidance,
      authorize: async access => {
        const guards = features.filter(feature => feature.authorizeFile);
        if (!guards.length) return process.env.GUARD_RAILS === 'off';
        const call = { name: 'read_file', id: 'guidance:agent.md', input: { path: 'agent.md' } };
        for (const feature of guards) if (!await feature.authorizeFile!(access, call)) return false;
        return true;
      },
    })];
    const skills = (options.skills ?? process.env.SKILLS !== '0') && !features.some(feature => feature.name === 'skills:markdown') ? [createSkillsFeature({
      authorize: async access => {
        const guards = features.filter(feature => feature.authorizeFile);
        if (!guards.length) return process.env.GUARD_RAILS === 'off';
        const call = { name: 'read_file', id: 'skills:markdown', input: { path: access.path } };
        for (const feature of guards) if (!await feature.authorizeFile!(access, call)) return false;
        return true;
      },
    })] : [];
    const progress = features.some(feature => feature.name === 'progress:diagnosis') ? [] : [createProgressFeature()];
    const allFeatures = [...guidance, ...skills, ...context, ...progress, ...features];
    const system = options.system ?? CONTEXT.system;
    const tools = options.tools ?? defaultTools;
    const phasesEnabled = options.phases ?? process.env.PHASES === '1';
    const maxPhaseSteps = options.phaseMaxSteps ?? 12;
    const maxPhaseTokens = options.phaseMaxTokens ?? 300_000;
    if (!Number.isSafeInteger(maxPhaseSteps) || maxPhaseSteps < 1 || !Number.isSafeInteger(maxPhaseTokens) || maxPhaseTokens < 1) {
      throw new Error('Phase step and token limits must be positive safe integers');
    }
    const phaseTool = phasesEnabled ? createRunPhaseTool({
      maxPhases: options.maxPhases,
      runPhase: async (name, brief, execution) => {
        for (const feature of allFeatures) await feature.onPhaseStart?.(name);
        const phase = new Agent({
          ...options,
          initialMessages: undefined,
          onHistoryChange: undefined,
          model: this.model,
          system: `${system}\n${PHASE}`,
          phases: false,
          tools: tools.filter(tool => tool.definition.name !== 'run_phase'),
          features: phaseFeatures(allFeatures, name),
          maxSteps: maxPhaseSteps,
          maxTaskTokens: maxPhaseTokens,
          createMessage,
        });
        const response = await phase.runAgent(brief, execution.budget);
        const note = response.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
        for (const feature of allFeatures) await feature.onPhaseEnd?.(name, note);
        return note;
      },
    }) : undefined;
    this.harness = new AgentHarness({
      initialMessages: options.initialMessages,
      onHistoryChange: options.onHistoryChange,
      model: this.model,
      signal: options.signal,
      validateXML: options.validateXML ?? parseValidateXML(process.env.VALIDATE_XML),
      system: phasesEnabled ? `${system}\n${LEAD}` : system,
      tools: phaseTool ? [...tools, phaseTool] : tools,
      features: allFeatures,
      maxTokens: options.maxTokens,
      maxToolRounds: options.maxToolRounds,
      maxSteps: options.maxSteps,
      maxTaskTokens: options.maxTaskTokens,
      createMessage,
    });
  }

  get messages(): readonly Anthropic.MessageParam[] {
    return this.harness.messages;
  }

  /** Run a complete model/tool cycle, retaining history for subsequent turns. */
  runAgent(prompt: string, sharedBudget?: TaskBudget): Promise<Anthropic.Message> {
    return withCancellation(this.signal, () => this.harness.run(prompt, sharedBudget));
  }
}
