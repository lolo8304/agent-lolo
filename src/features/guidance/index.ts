import { resolve } from 'node:path';
import type { HarnessFeature } from '../feature.ts';
import { openSafeFile, withFileAccess, type FileAccessRequest } from '../file-access/index.ts';

const MAX_GUIDANCE = 64 * 1024;

/** One immutable project-guidance snapshot per agent tree; no conversation is shared. */
export function createGuidanceFeature(options: {
  directory?: string;
  authorize?: (access: FileAccessRequest) => Promise<boolean>;
} = {}): HarnessFeature {
  const path = resolve(options.directory ?? process.cwd(), 'agent.md');
  let snapshot: Promise<string> | undefined;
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
          return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length)).trim();
        } finally { await file.close(); }
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
  };
  return {
    name: 'guidance:agent.md',
    async beforeModelRequest(request) {
      const content = await (snapshot ??= load());
      if (!content) return request;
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
