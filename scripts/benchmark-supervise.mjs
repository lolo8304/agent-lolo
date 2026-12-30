import { spawn } from 'node:child_process';

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error('Expected an executable and arguments');
const child = spawn(command, args, { detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '', stderr = '', timedOut = false;
const stop = () => {
  if (!child.pid) return;
  try { process.platform === 'win32' ? child.kill('SIGKILL') : process.kill(-child.pid, 'SIGKILL'); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
};
const timer = setTimeout(() => { timedOut = true; stop(); }, 20000);
child.stdout.on('data', chunk => { stdout += chunk; });
child.stderr.on('data', chunk => { stderr += chunk; });
child.on('error', error => { clearTimeout(timer); console.error(JSON.stringify({ error: error.message })); process.exitCode = 1; });
child.on('close', (code, signal) => {
  clearTimeout(timer);
  stop();
  // JSON escapes untrusted control characters, including those split across output chunks.
  console.log(JSON.stringify({ command, args, code, signal, timedOut, stdout, stderr }));
  process.exitCode = timedOut ? 124 : code ?? 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stop(); process.exit(signal === 'SIGINT' ? 130 : 143); });
