import { z } from 'zod';

const count = z.number().int().nonnegative().safe();
const ms = z.number().finite().nonnegative();
export const settingFields = {
  model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,255}$/),
  profile: z.enum(['standard', 'local-small']), guardRails: z.enum(['off', 'simple', 'strict']).nullable(),
  streaming: z.boolean(), skills: z.boolean(), phases: z.boolean(),
  contextStrategy: z.enum(['none', 'own']).nullable(), contextMargin: count,
  maxPhases: count.nullable(), phaseMaxSteps: count, phaseMaxTokens: count,
  contextWindow: count.nullable(), maxInputTokens: count.nullable(), maxTokens: count, maxResult: count,
  maxSteps: count, maxToolRounds: count, maxTaskTokens: count, maxTaskMs: count.nullable(),
  modelTimeoutMs: count, compactAt: count, summaryTokens: count, maxRepeatedFailures: count,
  maxToolCallsPerResponse: count.nullable(), toolGroups: z.string().regex(/^(?:all|inspect|edit|verify|math|git|github|kubernetes)(?:,(?:all|inspect|edit|verify|math|git|github|kubernetes))*$/),
};
const origin = z.enum(['default', 'environment', 'cli', 'programmatic', 'model_picker', 'home.shared', 'project.shared', 'project.harness.shared', 'home.profile', 'project.profile', 'project.harness.profile']);
export const metadataSchema = z.object({
  settings: z.object(settingFields).partial().strict().optional(),
  provenance: z.object(Object.fromEntries(Object.keys(settingFields).map(key => [key, origin.optional()]))).strict().optional(),
  source: z.object({ revision: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/).nullable(), dirty: z.boolean().nullable() }).strict().optional(),
  fixtureRevision: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/).nullable().optional(),
}).strict();
export type TelemetryMetadata = z.infer<typeof metadataSchema>;
export const usageSchema = z.object({ input: count, output: count, cacheRead: count, cacheWrite: count }).strict();
export const dataSchema = z.object({
  result: z.enum(['succeeded', 'failed', 'denied', 'unknown', 'not-executed']).optional(),
  approvalKind: z.enum(['policy', 'prompt']).optional(),
  tool: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  model: settingFields.model.optional(), requestKind: z.enum(['ordinary', 'summary', 'final']).optional(),
  attempt: count.optional(), estimatedInputTokens: count.optional(), maxOutputTokens: count.optional(),
  messages: count.optional(), tools: count.optional(), firstTokenMs: ms.nullable().optional(),
  usage: usageSchema.nullable().optional(), stopReason: z.enum(['end_turn', 'tool_use', 'max_tokens', 'stop_sequence', 'pause_turn', 'refusal', 'model_context_window_exceeded', 'unknown']).nullable().optional(),
  reason: z.enum(['completed', 'budget', 'deadline', 'cancelled', 'context', 'workflow', 'error']).optional(),
  skill: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).optional(), hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  selection: z.enum(['explicit', 'model_selected']).optional(), count: count.optional(),
  beforeTokens: count.optional(), afterTokens: count.optional(),
  configuration: metadataSchema.optional(),
}).strict();
export type TelemetryData = z.infer<typeof dataSchema>;
export const eventSchema = z.object({
  version: z.literal(1), type: z.enum(['span.start', 'span.end', 'first_token', 'retry', 'compaction', 'skill', 'catalog', 'configuration', 'truncated']),
  runId: z.uuid(), scopeId: z.uuid(), role: z.enum(['lead', 'phase']),
  spanId: z.uuid().optional(), parentSpanId: z.uuid().nullable(),
  at: z.iso.datetime(), offsetMs: ms, name: z.enum(['turn', 'model', 'tool', 'approval', 'checkpoint', 'context', 'skills']).optional(),
  durationMs: ms.optional(), outcome: z.enum(['succeeded', 'failed', 'cancelled', 'paused']).optional(), data: dataSchema,
}).strict();
export type TelemetryEvent = z.infer<typeof eventSchema>;
