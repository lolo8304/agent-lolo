import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve } from 'node:path';
import { runProcess, type ProcessRunner } from '../../tools/shared/process.ts';

export type ShellRuntime = 'host' | 'docker' | 'podman';
export function shellRuntime(env: NodeJS.ProcessEnv = process.env): { runtime: ShellRuntime; image?: string } {
  const runtime = env.SHELL_RUNTIME ?? 'host';
  if (runtime !== 'host' && runtime !== 'docker' && runtime !== 'podman') throw new Error('SHELL_RUNTIME must be host, docker, or podman');
  if (runtime === 'host') return { runtime };
  const image = env.SHELL_CONTAINER_IMAGE;
  if (!image || !/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/.test(image)) throw new Error('SHELL_CONTAINER_IMAGE must name a locally available container image');
  return { runtime, image };
}

export interface ContainerPlan { runtime: 'docker' | 'podman'; name: string; args: string[] }
export async function containerPlan(runtime: 'docker' | 'podman', image: string, command: string, cwd: string | undefined, project = process.cwd()): Promise<ContainerPlan> {
  const root = await realpath(project);
  const directory = await realpath(resolve(root, cwd ?? '.'));
  const child = relative(root, directory);
  if (!root || root === resolve(root, '..') || root.includes(',') || child === '..' || child.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(child)) {
    throw new Error('Container shell requires a project directory and working directory inside it; commas in the project path are unsupported');
  }
  const name = `agent-lolo-${randomUUID()}`;
  const workdir = child ? `/workspace/${child.split(/[\\/]/).join('/')}` : '/workspace';
  const user = process.platform === 'linux' && process.getuid && process.getgid ? ['--user', `${process.getuid()}:${process.getgid()}`] : [];
  const userNamespace = process.platform === 'linux' && runtime === 'podman' ? ['--userns=keep-id'] : [];
  return { runtime, name, args: ['run', '--rm', '--name', name, '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--tmpfs', '/tmp:rw,nosuid,nodev,size=64m', '--mount', `type=bind,source=${root},target=/workspace`, '--workdir', workdir, ...userNamespace, ...user, '--entrypoint', '/bin/bash', image, '-c', command] };
}

const cleanup = (runtime: string, name: string): Promise<void> => new Promise((resolveResult, reject) => {
  execFile(runtime, ['rm', '-f', name], { timeout: 5000, maxBuffer: 64 * 1024 }, (error, _stdout, stderr) => {
    if (!error || /no such container/i.test(stderr)) resolveResult();
    else reject(error);
  });
});

/** Container runtime is intentionally injected for deterministic tests. */
export async function runContainer(plan: ContainerPlan, timeoutMs: number, run: ProcessRunner = runProcess, remove = cleanup) {
  try { return await run(plan.runtime, plan.args, { timeoutMs }); }
  catch (error) {
    try { await remove(plan.runtime, plan.name); }
    catch { throw new Error(`Container command failed: ${error instanceof Error ? error.message : String(error)}. Cleanup could not be confirmed for ${plan.name}; inspect the ${plan.runtime} runtime.`, { cause: error }); }
    throw error;
  }
}
