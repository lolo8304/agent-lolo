import { taskSnapshotSchema, type TaskSnapshot } from '../task/schema.ts';
import { TelemetryStore } from '../telemetry/store.ts';
import type { TelemetryEvent } from '../telemetry/schema.ts';
import { guidanceSnapshotSchema } from '../guidance/index.ts';
import { sessionTitle, hasQuestion, hasCompletedExchange } from './presentation.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, lstat, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { z } from 'zod';
import { harnessDirectory, PRIVATE_MODE, restrictPermissions } from '../home/index.ts';
import { readCredential, writePrivateFile } from '../authentication/store.ts';

const uuid = z.uuid();
const message = z.object({ role: z.enum(['user', 'assistant']), content: z.union([z.string(), z.array(z.object({ type: z.string() }).passthrough())]) });
const record = z.object({ version: z.literal(1), id: uuid, title: z.string().trim().min(1).max(256).optional(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), cwd: z.string(), model: z.string(), guidance: guidanceSnapshotSchema.optional(), task: taskSnapshotSchema.optional(), messages: z.array(message) });
export type SessionRecord = Omit<z.infer<typeof record>, 'messages'> & { messages: Anthropic.MessageParam[] };

async function sessionRoot(home: string): Promise<string> {
  const directory = join(home, 'sessions');
  await mkdir(directory, { recursive: true, mode: PRIVATE_MODE });
  await restrictPermissions(directory);
  return directory;
}

export class Session {
  readonly data: SessionRecord;
  private readonly path: string;
  private persisted = false;
  private readonly telemetry: TelemetryStore;
  private constructor(data: SessionRecord, path: string) { this.data = data; this.path = path; this.telemetry = new TelemetryStore(join(dirname(path), 'telemetry.jsonl')); }

  static async open(options: { id?: string; model: string; cwd?: string; home?: string }): Promise<Session> {
    const id = options.id === undefined ? randomUUID() : uuid.parse(options.id);
    const directory = join(await sessionRoot(options.home ?? harnessDirectory()), id);
    const path = join(directory, 'context.json');
    if (options.id !== undefined) {
      const data = record.parse(JSON.parse(await readCredential(path, 64 * 1024 * 1024))) as SessionRecord;
      if (data.id !== id) throw new Error('Session ID does not match its directory');
      const session = new Session(data, path);
      session.persisted = hasCompletedExchange(data.messages);
      if (session.persisted) session.telemetry.enable();
      return session;
    }
    const now = new Date().toISOString();
    const session = new Session({ version: 1, id, createdAt: now, updatedAt: now, cwd: options.cwd ?? process.cwd(), model: options.model, messages: [] }, path);
    return session;
  }

  setTask(task: TaskSnapshot): void { this.data.task = taskSnapshotSchema.parse(structuredClone(task)); }

  recordTelemetry(event: TelemetryEvent): void { this.telemetry.record(event); }
  flushTelemetry(): Promise<boolean> { return this.telemetry.flush(); }

  /** Final checkpoint; saving already begins at the first complete assistant text response. */
  async completeTurn(messages: readonly Anthropic.MessageParam[]): Promise<void> {
    await this.save(messages);
  }

  async save(messages: readonly Anthropic.MessageParam[]): Promise<void> {
    this.data.messages = structuredClone([...messages]);
    if (!this.persisted && hasCompletedExchange(messages)) {
      this.data.title ??= sessionTitle(messages);
      this.persisted = true;
    }
    if (!this.persisted || !hasQuestion(messages)) return;
    this.data.updatedAt = new Date().toISOString();
    await mkdir(dirname(this.path), { recursive: true, mode: PRIVATE_MODE });
    await restrictPermissions(dirname(this.path));
    await writePrivateFile(this.path, JSON.stringify(this.data, null, 2) + '\n');
    this.telemetry.enable();
    await this.telemetry.flush();
  }
}

/** Do not automatically repeat a tool whose execution was interrupted or not recorded. */
export function recoverHistory(messages: readonly Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  const history = structuredClone([...messages]);
  const last = history.at(-1);
  const partial = last?.role === 'user' && Array.isArray(last.content)
    && last.content.some(block => block.type === 'tool_result') ? last : undefined;
  const assistant = partial ? history.at(-2) : last;
  if (assistant?.role === 'assistant' && Array.isArray(assistant.content)) {
    const existing = partial && Array.isArray(partial.content) ? partial.content : [];
    const completed = new Set(existing.flatMap(block => block.type === 'tool_result' ? [block.tool_use_id] : []));
    const missing: Anthropic.ToolResultBlockParam[] = [];
    for (const block of assistant.content) if (block.type === 'tool_use' && !completed.has(block.id)) missing.push({
      type: 'tool_result', tool_use_id: block.id, is_error: true,
      content: 'Session interrupted before a result was saved. Execution outcome is unknown. Inspect state before proposing any retry; do not assume this operation did not run.',
    });
    if (missing.length) {
      if (partial) partial.content = [...existing, ...missing];
      else history.push({ role: 'user', content: missing });
    }
  }
  return history;
}

export async function listSessions(home = harnessDirectory()): Promise<Omit<SessionRecord, 'messages'>[]> {
  const directory = await sessionRoot(home);
  const sessions: Omit<SessionRecord, 'messages'>[] = [];
  for (const id of await readdir(directory)) {
    if (!uuid.safeParse(id).success || !(await lstat(join(directory, id))).isDirectory()) continue;
    const { messages, guidance: _, ...metadata } = (await Session.open({ id, home, model: '' })).data;
    if (hasCompletedExchange(messages)) sessions.push(metadata);
  }
  return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Explicit, fresh confirmation is mandatory regardless of the configured guard mode. */
export async function cleanSessions(confirm: (count: number) => Promise<boolean>, home = harnessDirectory()): Promise<number> {
  const directory = await sessionRoot(home);
  const ids = (await readdir(directory)).filter(id => uuid.safeParse(id).success);
  if (!ids.length || !await confirm(ids.length)) return 0;
  for (const id of ids) await rm(join(directory, id), { recursive: true });
  return ids.length;
}

export async function deleteSession(id: string, confirm: () => Promise<boolean>, home = harnessDirectory()): Promise<boolean> {
  uuid.parse(id);
  const path = join(await sessionRoot(home), id);
  try { if (!(await lstat(path)).isDirectory()) throw new Error('Session must be a directory'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  if (!await confirm()) return false;
  await rm(path, { recursive: true });
  return true;
}
