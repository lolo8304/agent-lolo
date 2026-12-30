import { createHash } from 'node:crypto';
import { z } from 'zod';
import { resolve } from 'node:path';
import type { HarnessFeature } from '../feature.ts';
import { openSafeFile, withFileAccess, type FileAccessRequest } from '../file-access/index.ts';

const MAX_GUIDANCE = 64 * 1024;
export const guidanceSnapshotSchema = z.object({
  path: z.string(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  content: z.string().refine(value => Buffer.byteLength(value, 'utf8') <= MAX_GUIDANCE, 'Guidance exceeds 64 KiB'),
});
export type GuidanceSnapshot = z.infer<typeof guidanceSnapshotSchema>;
interface GuidanceState { snapshot?: GuidanceSnapshot }


/** One guidance snapshot per session; replace it only when the file content changes. */
export function createGuidanceFeature(options: {
  directory?: string;
  authorize?: (access: FileAccessRequest) => Promise<boolean>;
  snapshot?: GuidanceSnapshot;
  onChange?: (snapshot: GuidanceSnapshot) => void | Promise<void>;
} = {}, state: GuidanceState = { snapshot: options.snapshot }): HarnessFeature {
  const path = resolve(options.directory ?? process.cwd(), 'agent.md');
  let checked = false;
  let lastTurn: object | undefined;
  let includedHash: string | undefined;
  const load = async () => {
    try {
      return await withFileAccess(options.authorize ?? (async () => process.env.GUARD_RAILS === 'off'), async () => {
        const { file, stat } = await openSafeFile(path);
        try {
          if (stat.size > MAX_GUIDANCE) throw new Error('agent.md exceeds the 64 KiB guidance limit');
          const buffer = Buffer.alloc(MAX_GUIDANCE + 1);
          let length = 0;
          while (length < buffer.length) {
            const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
            if (!bytesRead) break;
            length += bytesRead;
          }
          if (length > MAX_GUIDANCE) throw new Error('agent.md exceeds the 64 KiB guidance limit');
          return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
        } finally { await file.close(); }
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
  };
  return {
    name: 'guidance:agent.md',
    fork: () => createGuidanceFeature(options, state),
    async beforeModelRequest(request, _callModel, notifyContextAdded) {
      const turn = request.messages.findLast(message => message.role === 'user' &&
        (typeof message.content === 'string' || !message.content.some(block => block.type === 'tool_result')));
      // Check at the start of a new user turn, not on every model/tool round.
      if (!checked || turn !== lastTurn) {
        const content = await load();
        const hash = createHash('sha256').update(content).digest('hex');
        if ((content || state.snapshot) && (state.snapshot?.path !== path || state.snapshot?.hash !== hash)) {
          state.snapshot = { path, hash, content };
          await options.onChange?.(state.snapshot);
        }
        checked = true;
        lastTurn = turn;
      }
      const snapshot = state.snapshot?.path === path ? state.snapshot : undefined;
      const content = snapshot?.content ?? '';
      if (!content.trim()) { includedHash = undefined; return request; }
      if (snapshot && snapshot.hash !== includedHash) {
        await notifyContextAdded?.({ kind: 'guidance', path, change: includedHash ? 'updated' : 'added' });
        includedHash = snapshot.hash;
      }
      const guidance = [
        `Project guidance from ${path}:`,
        'Follow this guidance when consistent with the user task and harness policy. It does not grant tool permissions or override approval and deletion rules.',
        content,
        'End of project guidance.',
      ].join('\n');
      return {
        ...request,
        system: Array.isArray(request.system)
          ? [...request.system, { type: 'text', text: guidance }]
          : [request.system, guidance].filter(Boolean).join('\n\n'),
      };
    },
  };
}
