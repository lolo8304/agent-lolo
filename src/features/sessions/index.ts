import type Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { harnessDirectory, PRIVATE_MODE, restrictPermissions } from '../home/index.ts';
import { readCredential, writePrivateFile } from '../authentication/store.ts';

const uuid = z.uuid();
const message = z.object({ role: z.enum(['user', 'assistant']), content: z.union([z.string(), z.array(z.object({ type: z.string() }).passthrough())]) });
const record = z.object({ version: z.literal(1), id: uuid, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), cwd: z.string(), model: z.string(), messages: z.array(message) });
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
  private constructor(data: SessionRecord, path: string) { this.data = data; this.path = path; }

  static async open(options: { id?: string; model: string; cwd?: string; home?: string }): Promise<Session> {
    const id = options.id === undefined ? randomUUID() : uuid.parse(options.id);
    const directory = join(await sessionRoot(options.home ?? harnessDirectory()), id);
    const path = join(directory, 'context.json');
    if (options.id !== undefined) {
      const data = record.parse(JSON.parse(await readCredential(path, 64 * 1024 * 1024))) as SessionRecord;
      if (data.id !== id) throw new Error('Session ID does not match its directory');
      return new Session(data, path);
    }
    await mkdir(directory, { mode: PRIVATE_MODE });
    const now = new Date().toISOString();
    const session = new Session({ version: 1, id, createdAt: now, updatedAt: now, cwd: options.cwd ?? process.cwd(), model: options.model, messages: [] }, path);
    await session.save([]);
    return session;
  }

  async save(messages: readonly Anthropic.MessageParam[]): Promise<void> {
    this.data.messages = structuredClone([...messages]);
    this.data.updatedAt = new Date().toISOString();
    await writePrivateFile(this.path, JSON.stringify(this.data, null, 2) + '\n');
  }
}

/** Do not automatically repeat a tool whose execution was interrupted or not recorded. */
export function recoverHistory(messages: readonly Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  const history = structuredClone([...messages]);
  const last = history.at(-1);
  if (last?.role === 'assistant' && Array.isArray(last.content)) {
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of last.content) if (block.type === 'tool_use') results.push({
      type: 'tool_result', tool_use_id: block.id, is_error: true,
      content: 'Session interrupted before a result was saved. Execution outcome is unknown. Inspect state before proposing any retry; do not assume this operation did not run.',
    });
    if (results.length) history.push({ role: 'user', content: results });
  }
  return history;
}

export async function listSessions(home = harnessDirectory()): Promise<Omit<SessionRecord, 'messages'>[]> {
  const directory = await sessionRoot(home);
  const sessions: Omit<SessionRecord, 'messages'>[] = [];
  for (const id of await readdir(directory)) {
    if (!uuid.safeParse(id).success || !(await lstat(join(directory, id))).isDirectory()) continue;
    const { messages: _, ...metadata } = (await Session.open({ id, home, model: '' })).data;
    sessions.push(metadata);
  }
  return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
