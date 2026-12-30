import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfiguration } from '../../../src/features/home/config.ts';

test('configuration loads optional project settings before home defaults while explicit environment wins', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-config-'));
  const home = join(root, 'home');
  const project = join(root, '.harness');
  const keys = ['HARNESS_TEST_EXPLICIT', 'HARNESS_TEST_PROJECT', 'HARNESS_TEST_HOME'];
  const previous = keys.map(key => process.env[key]);
  try {
    for (const key of keys) delete process.env[key];
    process.env.HARNESS_TEST_EXPLICIT = 'environment';
    await mkdir(home);
    await mkdir(project);
    await writeFile(join(home, '.env'), 'HARNESS_TEST_EXPLICIT=home\nHARNESS_TEST_PROJECT=home\nHARNESS_TEST_HOME=home');
    await writeFile(join(project, '.env'), 'HARNESS_TEST_EXPLICIT=project\nHARNESS_TEST_PROJECT=project');
    const result = await loadConfiguration(home, root);
    assert.deepEqual(result.loaded, [join(project, '.env'), join(home, '.env')]);
    assert.equal(process.env.HARNESS_TEST_EXPLICIT, 'environment');
    assert.equal(process.env.HARNESS_TEST_PROJECT, 'project');
    assert.equal(process.env.HARNESS_TEST_HOME, 'home');
  } finally {
    keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
    await rm(root, { recursive: true, force: true });
  }
});

test('missing config is optional and duplicate paths load once; linked configs are rejected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-config-missing-'));
  try {
    const home = join(root, '.harness');
    assert.deepEqual(await loadConfiguration(home, root), { loaded: [], project: join(home, '.env') });
    await mkdir(home);
    await writeFile(join(home, '.env'), '# defaults only');
    assert.deepEqual((await loadConfiguration(home, root)).loaded, [join(home, '.env')]);
    await rm(join(home, '.env'));
    await writeFile(join(root, 'fixture'), 'VALUE=synthetic');
    await symlink(join(root, 'fixture'), join(home, '.env'));
    await assert.rejects(loadConfiguration(home, root), /regular file/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
