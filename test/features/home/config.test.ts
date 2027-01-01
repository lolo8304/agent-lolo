import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, link, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfiguration } from '../../../src/features/home/config.ts';

let state: string;
let originalHome: string | undefined, originalProfile: string | undefined;
beforeEach(async () => {
  originalHome = process.env.HARNESS_HOME; originalProfile = process.env.EXECUTION_PROFILE;
  state = await mkdtemp(join(tmpdir(), 'harness-config-test-home-'));
  process.env.HARNESS_HOME = state; delete process.env.EXECUTION_PROFILE;
});
afterEach(async () => {
  if (originalHome === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = originalHome;
  if (originalProfile === undefined) delete process.env.EXECUTION_PROFILE; else process.env.EXECUTION_PROFILE = originalProfile;
  await rm(state, { recursive: true, force: true });
});

test('selected profile overrides base files while process settings and the CLI profile selector win', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-config-profile-'));
  const home = join(root, 'home');
  const keys = ['HARNESS_HOME', 'EXECUTION_PROFILE', 'HARNESS_PROFILE_VALUE', 'HARNESS_PROFILE_EXPLICIT', 'HARNESS_PROFILE_ONLY'];
  const previous = keys.map(key => process.env[key]);
  try {
    for (const key of keys) delete process.env[key];
    process.env.HARNESS_HOME = home;
    process.env.EXECUTION_PROFILE = 'standard';
    process.env.HARNESS_PROFILE_EXPLICIT = 'process';
    await mkdir(home);
    await writeFile(join(home, '.env'), 'HARNESS_PROFILE_VALUE=home\n');
    const shared = 'EXECUTION_PROFILE=standard\nHARNESS_PROFILE_VALUE=base\nHARNESS_PROFILE_EXPLICIT=base\n';
    const small = 'HARNESS_PROFILE_VALUE=small\nHARNESS_PROFILE_EXPLICIT=profile\nHARNESS_PROFILE_ONLY=selected\n';
    await writeFile(join(root, '.env'), shared);
    await writeFile(join(root, '.env.local-small'), small);
    await writeFile(join(root, '.env.standard'), 'HARNESS_PROFILE_ONLY=wrong-profile\n');
    const loaded = await loadConfiguration(home, root, 'local-small');
    assert.equal(process.env.EXECUTION_PROFILE, 'local-small');
    assert.equal(process.env.HARNESS_PROFILE_VALUE, 'small');
    assert.equal(process.env.HARNESS_PROFILE_EXPLICIT, 'process');
    assert.equal(process.env.HARNESS_PROFILE_ONLY, 'selected');
    assert.deepEqual(loaded.loaded, [join(home, '.env'), join(root, '.env'), join(root, '.env.local-small')]);
    assert.equal(await readFile(join(root, '.env'), 'utf8'), shared);
    assert.equal(await readFile(join(root, '.env.local-small'), 'utf8'), small);
  } finally {
    keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
    await rm(root, { recursive: true, force: true });
  }
});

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
    assert.deepEqual(result.loaded, [join(home, '.env'), join(project, '.env')]);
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
    assert.deepEqual((await loadConfiguration(home, root)).loaded, []);
    assert.equal((await loadConfiguration(home, root)).project, join(home, '.env'));
    await mkdir(home);
    await writeFile(join(home, '.env'), '# defaults only');
    assert.deepEqual((await loadConfiguration(home, root)).loaded, [join(home, '.env')]);
    await rm(join(home, '.env'));
    await writeFile(join(root, 'fixture'), 'VALUE=synthetic');
    await symlink(join(root, 'fixture'), join(home, '.env'));
    await assert.rejects(loadConfiguration(home, root), /regular file/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('profile layers follow all base layers and project profile settings override home profile settings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-profile-layers-'));
  const home = join(root, 'home'), project = join(root, '.harness');
  const previous = process.env.HARNESS_PROFILE_LAYER;
  try {
    delete process.env.HARNESS_PROFILE_LAYER;
    await mkdir(home); await mkdir(project);
    const paths = [join(home, '.env'), join(root, '.env'), join(project, '.env'), join(home, '.env.standard'), join(root, '.env.standard'), join(project, '.env.standard')];
    for (const [index, path] of paths.entries()) await writeFile(path, `HARNESS_PROFILE_LAYER=${index}\n`);
    const result = await loadConfiguration(home, root);
    assert.deepEqual(result.loaded, paths);
    assert.equal(process.env.HARNESS_PROFILE_LAYER, '5');
  } finally {
    if (previous === undefined) delete process.env.HARNESS_PROFILE_LAYER; else process.env.HARNESS_PROFILE_LAYER = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('invalid profile files fail before applying any base values', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-profile-invalid-'));
  const home = join(root, 'home');
  const key = 'HARNESS_CONFIG_ATOMIC';
  const previous = process.env[key];
  try {
    delete process.env[key];
    await mkdir(home);
    await writeFile(join(root, '.env'), `${key}=must-not-apply\nEXECUTION_PROFILE=standard\n`);
    const path = join(root, '.env.standard');
    for (const [contents, pattern] of [
      ['EXECUTION_PROFILE=local-small\n', /cannot change EXECUTION_PROFILE/],
      [Buffer.from([0xff]), /encoded data/],
      ['x'.repeat(1024 * 1024 + 1), /1 MiB/],
    ] as const) {
      await writeFile(path, contents);
      await assert.rejects(loadConfiguration(home, root), pattern);
      assert.equal(process.env[key], undefined);
    }
    await rm(path);
    const target = join(root, 'synthetic');
    await writeFile(target, `${key}=synthetic-only\n`);
    await symlink(target, path);
    await assert.rejects(loadConfiguration(home, root), /regular file/);
    await rm(path); await link(target, path);
    await assert.rejects(loadConfiguration(home, root), /regular file/);
    await assert.rejects(loadConfiguration(home, root, '../escape'), /EXECUTION_PROFILE/);
    assert.equal(process.env[key], undefined);
  } finally {
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('configuration provenance follows profile and process precedence without recording secret values', async () => {
  const home = await mkdtemp(join(tmpdir(), 'harness-config-provenance-'));
  const root = await mkdtemp(join(tmpdir(), 'harness-project-provenance-'));
  const before = { ...process.env };
  try {
    delete process.env.MODEL; delete process.env.MAX_STEPS; delete process.env.EXECUTION_PROFILE;
    await writeFile(join(home, '.env'), 'MODEL=base\nMAX_STEPS=10\nPRIVATE_VALUE=SECRET\n');
    await writeFile(join(home, '.env.standard'), 'MODEL=profile\n');
    process.env.MAX_STEPS = '17';
    const result = await loadConfiguration(home, root);
    assert.equal(result.sources.MODEL, 'home.profile');
    assert.equal(result.sources.MAX_STEPS, 'environment');
    assert.equal(result.sources.PRIVATE_VALUE, undefined);
    assert.doesNotMatch(JSON.stringify(result.sources), /SECRET/);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
    await rm(home, { recursive: true, force: true }); await rm(root, { recursive: true, force: true });
  }
});
