/**
 * Exercise the actual CLI in an isolated child with terminal-like streams.
 * This avoids native PTY/Python dependencies on CI and works on Windows too.
 * Production has no test-only environment flag or bypass: only this fixture sets TTY flags.
 */
Object.defineProperty(process.stdin, 'isTTY', { value: true });
Object.defineProperty(process.stdout, 'isTTY', { value: true });
Object.defineProperty(process.stdout, 'columns', { value: 120 });
process.stdin.setRawMode = () => process.stdin;
await import(new URL('../../bin/lolo-agent-harness.js', import.meta.url).href);
