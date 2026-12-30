import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** Explicit environment wins, then project .harness/.env, then user-home defaults. */
export async function loadConfiguration(home: string, cwd = process.cwd()): Promise<{ loaded: string[]; project: string }> {
  const project = resolve(cwd, '.harness', '.env');
  const loaded: string[] = [];
  for (const path of new Set([project, join(home, '.env')])) {
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Configuration must be a regular file: ${path}`);
      process.loadEnvFile(path);
      loaded.push(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return { loaded, project };
}
