import { constants } from 'node:fs';
import { mkdir, lstat, chmod, open, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { harnessDirectory, PRIVATE_MODE } from '../home/index.ts';

export async function tokenDirectory(service: string): Promise<string> {
  if (!/^[a-z-]+$/.test(service)) throw new Error('Invalid authentication service');
  let directory = harnessDirectory();
  for (const component of ['', 'tokens', service]) {
    if (component) directory = join(directory, component);
    await mkdir(directory, { recursive: true, mode: PRIVATE_MODE });
    const stat = await lstat(directory);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Token directories cannot be symbolic links');
    if (process.getuid && stat.uid !== process.getuid()) throw new Error('Token directory must belong to the current user');
    if (process.platform !== 'win32') await chmod(directory, PRIVATE_MODE);
  }
  return directory;
}

/** Verify the opened file before reading or changing permissions; never follow a cache link. */
async function privateCredentialFile(path: string) {
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error('Credential must be a regular private file, not a symbolic link');
  const file = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.nlink !== 1
      || (process.getuid && stat.uid !== process.getuid())) throw new Error('Credential must be a regular private file owned by the current user');
    if (process.platform !== 'win32') await file.chmod(PRIVATE_MODE);
    return file;
  } catch (error) { await file.close(); throw error; }
}

export async function secureCredentialFile(path: string): Promise<void> {
  const file = await privateCredentialFile(path);
  await file.close();
}

export async function readCredential(path: string, maxSize = 1024 * 1024): Promise<string> {
  const file = await privateCredentialFile(path);
  try {
    if ((await file.stat()).size > maxSize) throw new Error('Credential file exceeds size limit');
    return await file.readFile('utf8');
  } finally { await file.close(); }
}

export async function writePrivateFile(path: string, content: string): Promise<void> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('Credential/policy files cannot be symbolic links or hard links');
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode: PRIVATE_MODE, flag: 'wx' });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

export async function saveCredential(path: string, value: unknown): Promise<void> {
  await writePrivateFile(path, JSON.stringify(value));
}
