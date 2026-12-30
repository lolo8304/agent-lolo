import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { saveDefaultModel } from '../../../src/features/models/index.ts';

test('explicit model selection updates only global MODEL while preserving settings and private mode', async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-model-default-'));
  try {
    const path = join(home, '.env');
    await writeFile(path, '# custom settings\r\nMODEL=old:latest\r\nVERBOSE=2\r\nGUARD_RAILS=strict\r\n');
    assert.equal(await saveDefaultModel('new:9b', home), path);
    const saved = await readFile(path, 'utf8');
    assert.equal(parseEnv(saved).MODEL, 'new:9b');
    assert.ok(saved.includes('# custom settings\r\n'));
    assert.ok(saved.includes('VERBOSE=2\r\nGUARD_RAILS=strict\r\n'));
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o700);
    await writeFile(path, 'VERBOSE=0');
    await saveDefaultModel('append:latest', home);
    assert.deepEqual({ ...parseEnv(await readFile(path, 'utf8')) }, { VERBOSE: '0', MODEL: 'append:latest' });
    await assert.rejects(saveDefaultModel('bad\nMODEL=injection', home));
  } finally { await rm(home, { recursive: true, force: true }); }
});
