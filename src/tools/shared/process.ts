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
export type ProcessRunner = (binary: string, args: readonly string[], options?: ProcessOptions) => Promise<ProcessResult>;

/** Fixed binary + argument vector; no shell expansion or shell interpretation. */
export const runProcess: ProcessRunner = (binary, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(binary, [...args], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    shell: false,
    stdio: [options.interactive || options.inheritInput ? 'inherit' : 'pipe', 'pipe', 'pipe'],
    windowsHide: true,
    signal: options.signal ?? cancellationSignal(),
    killSignal: 'SIGKILL',
  });
  const displayOut = new TerminalTextFilter();
  const displayError = new TerminalTextFilter();
  child.stdout?.setEncoding('utf8'); child.stderr?.setEncoding('utf8');
  let stdout = '';
  let stderr = '';
  let failure: Error | undefined;
  const abort = (error: Error) => {
    if (failure) return;
    failure = error;
    clearTimeout(timer);
    child.kill('SIGKILL');
    reject(error);
  };
  const timer = setTimeout(() => abort(new Error(`${binary} timed out`)), options.timeoutMs ?? 30000);
  const capture = (chunk: string, stream: 'stdout' | 'stderr') => {
    if (failure) return;
    if (stream === 'stdout') {
      stdout += chunk;
      if (options.interactive) process.stdout.write(displayOut.write(chunk));
    } else {
      stderr += chunk;
      const displayed = displayError.write(chunk);
      options.onStderr?.(displayed);
      if (options.interactive) process.stderr.write(displayed);
    }
    if (Buffer.byteLength(stdout) > 1024 * 1024 || Buffer.byteLength(stderr) > 1024 * 1024) {
      abort(new Error(`${binary} exceeded its output limit`));
    }
  };
  child.stdout?.on('data', chunk => capture(chunk, 'stdout'));
  child.stderr?.on('data', chunk => capture(chunk, 'stderr'));
  child.on('error', error => { clearTimeout(timer); reject(error); });
  child.on('close', code => {
    clearTimeout(timer);
    if (failure) reject(failure);
    else if (code !== 0) reject(new Error(`${binary} exited ${code}: ${stderr || stdout}`));
    else resolve({ stdout, stderr, exitCode: 0 });
  });
  child.stdin?.on('error', () => {});
  child.stdin?.end(options.input);
});
