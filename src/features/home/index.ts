import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { mkdir, lstat, chmod, readdir, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';

// The user explicitly requested owner rwx for directories AND stored data files.
export const PRIVATE_MODE = 0o700;

export function harnessDirectory(): string {
  return process.env.HARNESS_HOME ? resolve(process.env.HARNESS_HOME) : join(homedir(), '.harness');
}

export async function restrictPermissions(path: string): Promise<void> {
  const stat = await lstat(path);
  if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))) {
    throw new Error('Harness state must contain only regular files and directories, not links');
  }
  if (process.getuid && stat.uid !== process.getuid()) throw new Error('Harness state must belong to the current user');
  if (process.platform !== 'win32') await chmod(path, PRIVATE_MODE);
  if (stat.isDirectory()) for (const entry of await readdir(path)) await restrictPermissions(join(path, entry));
}

/** Seed missing defaults without replacing user configuration or copying repository secrets. */
export async function initializeHome(directory = harnessDirectory()): Promise<{ directory: string; created: boolean }> {
  let created = false;
  try { await mkdir(directory, { mode: PRIVATE_MODE }); created = true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      await mkdir(directory, { recursive: true, mode: PRIVATE_MODE }); created = true;
    } else if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  if (!(await lstat(directory)).isDirectory()) throw new Error('Harness home must be a directory');
  await restrictPermissions(directory);
  for (const [source, name] of [['config.env', '.env'], ['config.env.standard', '.env.standard'], ['config.env.local-small', '.env.local-small'], ['allow-simple-tools.txt', 'allow-simple-tools.txt']] as const) {
    const target = join(directory, name);
    try { await copyFile(new URL(`../../../defaults/${source}`, import.meta.url), target, constants.COPYFILE_EXCL); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    await restrictPermissions(target);
  }
  return { directory, created };
}
