import { z } from 'zod';
export const taskModeSchema = z.enum(['auto', 'analysis', 'verify', 'change']);
export const taskStateSchema = z.enum(['inspecting', 'reproducing', 'repairing', 'verifying', 'ready', 'verified', 'completed', 'blocked']);
export const taskVerificationSchema = z.enum(['not_required', 'unverified', 'not_run', 'failed', 'stale', 'unknown', 'checks_passed', 'contract']);
export const blockerCodeSchema = z.enum(['verification_failed', 'verification_missing', 'verification_stale', 'permission', 'scope', 'outcome_unknown', 'operation_failed', 'target_limit', 'budget', 'deadline', 'repair_limit', 'cancelled', 'context', 'workflow', 'transport']);
export const taskDefinitionSchema = z.object({
  mode: taskModeSchema.default('auto'), objective: z.string().trim().min(1).max(512).optional(),
  requiredTargets: z.array(z.string().trim().min(1).max(120)).max(32).default([]),
}).strict();
export type TaskDefinition = z.input<typeof taskDefinitionSchema>;
const observationSchema = z.object({ tool: z.string().max(128), outcome: z.enum(['succeeded', 'failed', 'denied', 'unknown', 'not-executed']), diagnostic: z.string().max(800) }).strict();
export const taskSnapshotSchema = z.object({
  version: z.literal(1), mode: taskModeSchema, objective: z.string().max(512), state: taskStateSchema,
  terminal: z.boolean(), verification: taskVerificationSchema, mutationCount: z.number().int().nonnegative(),
  checks: z.array(z.object({ target: z.string().max(120), commandHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    status: z.enum(['not_run', 'passed', 'failed', 'stale', 'unknown']),
    category: z.enum(['runner', 'syntax', 'types', 'runtime', 'assertion', 'timeout', 'process']), diagnostic: z.string().max(800),
  }).strict()).max(32),
  latestObservation: observationSchema.nullable(),
  blocker: z.object({ code: blockerCodeSchema, detail: z.string().max(1200), nextAction: z.string().max(400) }).strict().nullable(),
}).strict();
export type TaskSnapshot = z.infer<typeof taskSnapshotSchema>;
export type TaskBlocker = NonNullable<TaskSnapshot['blocker']>;
