#!/usr/bin/env node
// Standalone runtime probe: it mirrors the experimental shell-container flags,
// but does not invoke or verify the installed agent implementation.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

// Match the CLI precedence without creating or modifying harness configuration.
// Older Node versions can still run the standalone probe with explicit variables.
async function loadConfiguration() {
  if (typeof process.loadEnvFile !== 'function') return;
  async function load(path) {
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Configuration must be a regular file: ${path}`);
      process.loadEnvFile(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await load(resolve('.env'));
  const home = process.env.HARNESS_HOME ? resolve(process.env.HARNESS_HOME) : join(homedir(), '.harness');
  for (const path of new Set([resolve('.harness', '.env'), join(home, '.env')])) await load(path);
}
await loadConfiguration();
const runtime = process.env.SHELL_RUNTIME ?? 'host';
const image = process.env.SHELL_CONTAINER_IMAGE;
if (!['docker', 'podman'].includes(runtime)) throw new Error('Set SHELL_RUNTIME to docker or podman; the harness currently defaults to host execution.');
if (!image || !/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/.test(image)) {
  throw new Error('Set SHELL_CONTAINER_IMAGE to the name of a trusted image already available locally.');
}

const root = await mkdtemp(join(tmpdir(), 'agent-lolo-container-check-'));
let name;
try {
  const project = join(root, 'project');
  const outsideFile = join(root, 'outside-synthetic.txt');
  await mkdir(project);
  await writeFile(outsideFile, 'synthetic-only');
  const mount = await realpath(project);
  if (mount.includes(',')) throw new Error('The temporary project path contains a comma, which is unsupported by --mount.');
  const quotedOutside = `'${outsideFile.replaceAll("'", "'\\''")}'`;
  const command = `set -eu; printf verified > workspace-result.txt; if [ -e ${quotedOutside} ]; then echo 'Outside file visible' >&2; exit 1; fi; for entry in /sys/class/net/*; do [ "\${entry##*/}" = lo ] || { echo 'Unexpected network interface' >&2; exit 1; }; done`;
  name = `agent-lolo-${randomUUID()}`;
  const userNamespace = process.platform === 'linux' && runtime === 'podman' ? ['--userns=keep-id'] : [];
  const user = process.platform === 'linux' && process.getuid && process.getgid ? ['--user', `${process.getuid()}:${process.getgid()}`] : [];
  const args = ['run', '--rm', '--name', name, '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--tmpfs', '/tmp:rw,nosuid,nodev,size=64m', '--mount', `type=bind,source=${mount},target=/workspace`, '--workdir', '/workspace', ...userNamespace, ...user, '--entrypoint', '/bin/bash', image, '-c', command];
  try {
    await execute(runtime, args, { timeout: 30000, maxBuffer: 1024 * 1024 });
  } catch (error) {
    try { await execute(runtime, ['rm', '-f', name], { timeout: 5000, maxBuffer: 64 * 1024 }); }
    catch (cleanupError) {
      if (!/no such container/i.test(String(cleanupError.stderr ?? ''))) {
        throw new Error(`${runtime} failed: ${error.message}. Cleanup of ${name} could not be confirmed; inspect the runtime.`, { cause: error });
      }
    }
    throw error;
  }
  if (await readFile(join(project, 'workspace-result.txt'), 'utf8') !== 'verified') throw new Error('Container workspace write could not be verified.');
  if (await readFile(outsideFile, 'utf8') !== 'synthetic-only') throw new Error('The synthetic outside file changed.');
  console.log(`Verified ${runtime}: project write, outside-file nonvisibility, and no non-loopback network interface.`);
  console.log('This standalone probe does not verify the installed agent, host Unix sockets, runtime escapes, or cleanup races.');
} catch (error) {
  console.error(`Verification failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await rm(root, { recursive: true, force: true });
}
