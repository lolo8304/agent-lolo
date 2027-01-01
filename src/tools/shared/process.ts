import { cancellationSignal } from '../../features/cancellation/index.ts';
import { spawn } from 'node:child_process';
import { TerminalTextFilter } from '../../features/console/sanitize.ts';

export interface ProcessOptions {
  signal?: AbortSignal;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  interactive?: boolean;
  inheritInput?: boolean;
  timeoutMs?: number;
  onStderr?: (text: string) => void;
}
export interface ProcessResult { stdout: string; stderr: string; exitCode: number }
export interface CapturedProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  status: 'passed' | 'failed' | 'timed_out' | 'cancelled';
  durationMs: number;
  error?: string;
}
export type ProcessRunner = (binary: string, args: readonly string[], options?: ProcessOptions) => Promise<ProcessResult>;

/** Capture the actual child outcome; on Unix own a process group and await its pipe closure. */
export function captureProcess(binary: string, args: readonly string[], options: ProcessOptions = {}): Promise<CapturedProcessResult> {
  const started = performance.now();
  const signal = options.signal ?? cancellationSignal();
  if (signal?.aborted) return Promise.resolve({ stdout: '', stderr: '', exitCode: null, signal: null, status: 'cancelled', durationMs: 0 });
  return new Promise(resolve => {
    const grouped = process.platform !== 'win32';
    const child = spawn(binary, [...args], {
      cwd: options.cwd, env: options.env ?? process.env, shell: false,
      stdio: [options.interactive || options.inheritInput ? 'inherit' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true, detached: grouped,
    });
    const displayOut = new TerminalTextFilter(), displayError = new TerminalTextFilter();
    let stdout = '', stderr = '', error: string | undefined;
    let status: CapturedProcessResult['status'] | undefined;
    const kill = () => {
      if (grouped && child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); return; } catch { /* Group may already have exited. */ }
      }
      child.kill('SIGKILL');
    };
    const stop = (outcome: CapturedProcessResult['status'], message: string) => {
      if (status) return;
      status = outcome; error = message; kill();
    };
    const cancelled = () => stop('cancelled', `${binary} cancelled; execution may be incomplete`);
    const timer = setTimeout(() => stop('timed_out', `${binary} timed out`), options.timeoutMs ?? 30000);
    signal?.addEventListener('abort', cancelled, { once: true });
    // Covers cancellation between the initial check and listener installation.
    if (signal?.aborted) cancelled();
    const capture = (chunk: string, stream: 'stdout' | 'stderr') => {
      const current = stream === 'stdout' ? stdout : stderr;
      const next = current + chunk;
      const oversized = Buffer.byteLength(next) > 1024 * 1024;
      const bounded = oversized ? new TextDecoder().decode(Buffer.from(next).subarray(0, 1024 * 1024), { stream: true }) : next;
      if (stream === 'stdout') {
        stdout = bounded;
        if (options.interactive) process.stdout.write(displayOut.write(chunk));
      } else {
        stderr = bounded;
        const displayed = displayError.write(chunk);
        options.onStderr?.(displayed);
        if (options.interactive) process.stderr.write(displayed);
      }
      if (oversized) stop('failed', `${binary} exceeded its output limit`);
    };
    child.stdout?.setEncoding('utf8'); child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', chunk => capture(chunk, 'stdout'));
    child.stderr?.on('data', chunk => capture(chunk, 'stderr'));
    child.on('error', failure => { error = failure.message; status ??= 'failed'; });
    child.on('exit', () => {
      // A detached descendant may retain inherited pipes after the owned process
      // has terminated. Do not let it defeat a deadline or output limit.
      if (status) { child.stdout?.destroy(); child.stderr?.destroy(); }
    });
    child.on('close', (code, terminationSignal) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancelled);
      kill();
      resolve({ stdout, stderr, exitCode: code, signal: terminationSignal,
        status: status ?? (code === 0 ? 'passed' : 'failed'), durationMs: Math.max(0, performance.now() - started),
        ...(error ? { error } : {}),
      });
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input);
  });
}

/** Fixed binary + argument vector; preserve the throwing contract used by existing adapters. */
export const runProcess: ProcessRunner = async (binary, args, options) => {
  const result = await captureProcess(binary, args, options);
  if (result.status !== 'passed') {
    const error = new Error(result.error ?? `${binary} exited ${result.exitCode}: ${result.stderr || result.stdout}`);
    if (result.status === 'cancelled') error.name = 'AbortError';
    throw error;
  }
  return { stdout: result.stdout, stderr: result.stderr, exitCode: 0 };
};
