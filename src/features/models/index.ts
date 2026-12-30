import { join } from 'node:path';
import { parseEnv } from 'node:util';
import type { ReadStream, WriteStream } from 'node:tty';
import { initializeHome, harnessDirectory } from '../home/index.ts';
import { readCredential, writePrivateFile } from '../authentication/store.ts';
import { modelNameSchema, normalizeModelName, type LocalModel } from '../ollama/index.ts';
import { pickItem, type PickerOptions } from '../picker/index.ts';

export function pickModel(models: readonly LocalModel[], current: string, input: ReadStream, output: WriteStream, options: Pick<PickerOptions, 'signal' | 'onInterrupt'> = {}): Promise<string | undefined> {
  const currentName = models.find(model => normalizeModelName(model.name) === normalizeModelName(current))?.name ?? current;
  return pickItem(models.map(model => ({
    id: model.name,
    label: model.name,
    current: model.name === currentName,
  })), input, output, { ...options, title: 'Models', noun: 'model', verb: 'use and save', currentId: currentName });
}

/** Explicit model-picker confirmation permits this one global configuration update. */
export async function saveDefaultModel(model: string, home = harnessDirectory()): Promise<string> {
  modelNameSchema.parse(model);
  const encoded = JSON.stringify(model);
  if (parseEnv(`MODEL=${encoded}`).MODEL !== model) throw new Error('Model name cannot be safely stored in an env file');
  await initializeHome(home);
  const path = join(home, '.env');
  const source = await readCredential(path);
  const pattern = /^([ \t]*(?:export[ \t]+)?MODEL[ \t]*=)[^\r\n]*/gm;
  let changed: string;
  if (pattern.test(source)) changed = source.replace(pattern, (_match, prefix) => `${prefix}${encoded}`);
  else {
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    changed = `${source}${source && !source.endsWith('\n') ? newline : ''}MODEL=${encoded}${newline}`;
  }
  await writePrivateFile(path, changed);
  return path;
}
