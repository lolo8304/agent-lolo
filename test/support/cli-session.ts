import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

/** Child-process driver: read real readline prompts, then provide actual approval input. */
export class CLISession {
  private readonly child;
  private readonly changed = new Set<() => void>();
  private readonly closed: Promise<number | null>;
  private code: number | null | undefined;
  private error: Error | undefined;
  stdout = '';
  stderr = '';

  constructor(cwd: string, env: NodeJS.ProcessEnv, args: string[] = []) {
    this.child = spawn(process.execPath, [fileURLToPath(new URL('./cli-terminal.ts', import.meta.url)), ...args], {
      cwd, env: { ...env, SKILLS: env.SKILLS ?? '0' }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', text => { this.stdout += text; this.notify(); });
    this.child.stderr.on('data', text => { this.stderr += text; this.notify(); });
    this.child.on('error', error => { this.error = error; this.notify(); });
    this.closed = new Promise(resolve => this.child.once('close', code => { this.code = code; this.notify(); resolve(code); }));
  }

  private notify() { for (const notify of this.changed) notify(); }

  async waitFor<T>(check: () => T | undefined, timeoutMs = 10000): Promise<T> {
    return new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); this.changed.delete(inspect); };
      const inspect = () => {
        const value = check();
        if (value !== undefined) { cleanup(); resolve(value); }
        else if (this.error || this.code !== undefined) {
          cleanup(); reject(this.error ?? new Error(`CLI exited ${this.code}: ${JSON.stringify(this.stderr)}`));
        }
      };
      const timer = setTimeout(() => {
        cleanup(); reject(new Error(`Timed out waiting for CLI: ${JSON.stringify({ stdout: this.stdout.slice(-2500), stderr: this.stderr.slice(-2500) })}`));
      }, timeoutMs);
      this.changed.add(inspect);
      inspect();
    });
  }

  async continuation(from: number): Promise<void> {
    await this.waitFor(() => this.stdout.slice(from).includes('\u001b[?2004h') ? true : undefined);
  }

  get text() { return stripVTControlCharacters(this.stdout).replaceAll('\r', ''); }
  get errors() { return stripVTControlCharacters(this.stderr).replaceAll('\r', ''); }

  sendRaw(text: string) { this.child.stdin.write(text); }

  send(line: string) {
    if (this.code !== undefined) throw new Error('Cannot send input after the CLI exits');
    this.child.stdin.write(`${line}\r`);
  }

  async nextPrompt(from: number): Promise<'user' | 'approval' | 'deletion'> {
    return this.waitFor(() => {
      const text = this.text.slice(from);
      if (text.includes('Deletion requires approval:')) return 'deletion';
      if (text.includes('Allow [1] once, [2] always for this exact call this session')) return 'approval';
      if (/you(?: verbose2?)?> /.test(text)) return 'user';
    });
  }

  signal(signal: NodeJS.Signals) { this.child.kill(signal); }

  async waitForExit(timeoutMs = 10000): Promise<number | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([this.closed, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`CLI did not exit promptly: ${JSON.stringify({ stdout: this.stdout.slice(-1600), stderr: this.stderr.slice(-1600) })}`)), timeoutMs); })]);
    } finally { clearTimeout(timer); }
  }

  async exit(): Promise<number | null> {
    this.send('/exit');
    return this.waitForExit();
  }

  async dispose(): Promise<void> {
    if (this.code === undefined) this.child.kill('SIGKILL');
    await this.closed;
  }
}
