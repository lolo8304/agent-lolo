import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { PRIVATE_MODE } from '../home/index.ts';
import { eventSchema, type TelemetryEvent } from './schema.ts';

export const MAX_TELEMETRY_BYTES = 8 * 1024 * 1024;
const MAX_BUFFERED_EVENTS = 256;

/** One session's bounded append queue. No directory/file exists until enabled. */
export class TelemetryStore {
  private buffer: TelemetryEvent[] = [];
  private enabled = false;
  private failed = false;
  private sealed = false;
  private truncated = false;
  private draining = false;
  private queue = Promise.resolve();
  private readonly path: string;
  private readonly maxBytes: number;
  constructor(path: string, maxBytes = MAX_TELEMETRY_BYTES) {
    this.path = path; this.maxBytes = maxBytes;
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024) throw new Error('Telemetry size allowance must be at least 1024 bytes');
  }
  record(event: TelemetryEvent): void {
    if (this.failed || this.sealed) return;
    const parsed = eventSchema.safeParse(event);
    if (!parsed.success) return;
    if (this.buffer.length >= MAX_BUFFERED_EVENTS) this.truncated = true;
    else this.buffer.push(parsed.data);
    if (this.enabled) this.schedule();
  }
  enable(): void { this.enabled = true; this.schedule(); }
  async flush(): Promise<boolean> {
    if (!this.enabled) return !this.failed;
    do { this.schedule(); await this.queue; } while (this.buffer.length && !this.failed && !this.sealed);
    return !this.failed;
  }
  private schedule(): void {
    if (this.draining || !this.buffer.length || this.failed || this.sealed) return;
    this.draining = true;
    this.queue = this.queue.then(async () => {
      while (this.buffer.length && !this.sealed) await this.append(this.buffer.splice(0));
    }).catch(() => { this.failed = true; this.buffer = []; }).finally(() => { this.draining = false; });
  }
  private async append(events: TelemetryEvent[]): Promise<void> {
    let before;
    try {
      before = await lstat(this.path);
      if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error('Invalid telemetry file');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const file = await open(this.path, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK), PRIVATE_MODE);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1 || (before && (before.dev !== stat.dev || before.ino !== stat.ino))
        || (process.getuid && stat.uid !== process.getuid())) throw new Error('Invalid telemetry file');
      if (process.platform !== 'win32') await file.chmod(PRIVATE_MODE);
      const tail = Buffer.alloc(Math.min(2048, stat.size));
      if (tail.length) await file.read(tail, 0, tail.length, stat.size - tail.length);
      if (tail.toString('utf8').includes('"type":"truncated"')) { this.sealed = true; this.buffer = []; return; }
      let bytes = stat.size;
      let output = tail.length && tail.at(-1) !== 10 ? '\n' : '';
      bytes += Buffer.byteLength(output);
      for (const event of events) {
        const line = JSON.stringify(event) + '\n';
        if (bytes + Buffer.byteLength(line) > this.maxBytes - 512) { this.truncated = true; break; }
        output += line; bytes += Buffer.byteLength(line);
      }
      if (this.truncated) {
        const marker = JSON.stringify({ ...events.at(-1)!, type: 'truncated', data: {} }) + '\n';
        if (bytes + Buffer.byteLength(marker) <= this.maxBytes) output += marker;
        this.sealed = true; this.buffer = [];
      }
      if (output && stat.size < this.maxBytes) await file.writeFile(output);
    } finally { await file.close(); }
  }
}
