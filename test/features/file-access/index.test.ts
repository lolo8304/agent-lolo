import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { protectedPathReason, safePath, openSafeFile } from '../../../src/features/file-access/index.ts';
import edit from '../../../src/tools/filesystem/edit-file.command.ts';
import write from '../../../src/tools/filesystem/write-file.command.ts';
import list from '../../../src/tools/filesystem/list-files.command.ts';

test('classifies Linux, macOS, Windows, and common credential paths without opening them', () => {
  for (const path of ['/etc/shadow', '/etc/passwd', '/etc/sudoers.d/a', '/etc/ssh/ssh_host_key', '/proc/self/environ', '/sys/a', '/dev/mem', '/root/data', '/run/secrets/token', '/var/lib/kubelet/config', '/private/etc/shadow', '/private/var/db/dslocal/nodes', '/Library/Keychains/login.keychain-db', '/Users/me/Library/Keychains/item', '/tmp/project/.ssh/id_ed25519', '/tmp/.aws/config', '/tmp/.kube/config', '/tmp/.config/gh/hosts.yml', '/tmp/.docker/config.json', '/tmp/.codex/auth.json', '/tmp/.ollama/id_ed25519', '/tmp/.env', '/tmp/.env.production', '/tmp/.netrc', '/tmp/private.pem', '/tmp/.harness/tokens/github/hosts.yml', 'C:\\Windows\\System32\\config\\SAM', 'C:\\WINDOWS\\NTDS\\ntds.dit', 'C:\\Users\\me\\NTUSER.DAT', 'C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Credentials\\a', 'C:\\project\\file:secret', '\\\\server\\share\\file', 'bad\0name']) {
    assert.ok(protectedPathReason(path), `Expected protected path: ${path}`);
  }
  for (const path of ['/tmp/project/src/index.ts', '/tmp/.env.example', '/tmp/.env.sample', '/tmp/normal.txt']) assert.equal(protectedPathReason(path), undefined);
  assert.ok(protectedPathReason('/PRIVATE/ETC/SHADOW', 'darwin'));
  assert.equal(protectedPathReason('C:\\project\\src\\index.ts', 'win32'), undefined);
});

test('checks parent links for reads, edits, writes, and listings; safe aliases remain readable', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'guard-path-')));
  try {
    await mkdir(join(directory, '.ssh'));
    await writeFile(join(directory, '.ssh', 'secret'), 'synthetic fixture');
    await symlink(join(directory, '.ssh'), join(directory, 'alias'));
    await assert.rejects(safePath(join(directory, 'alias', 'new.txt'), true), /Protected file/);
    await assert.rejects(write.run({ path: join(directory, 'alias', 'new.txt'), content: 'x' }), /Protected file/);
    await assert.rejects(edit.run({ path: join(directory, 'alias', 'secret'), oldText: 'fixture', newText: 'changed' }), /Protected file/);
    await assert.rejects(list.run({ path: join(directory, 'alias') }), /Protected file/);
    await writeFile(join(directory, 'normal.txt'), 'safe');
    await symlink(join(directory, 'normal.txt'), join(directory, 'normal-alias'));
    const { file } = await openSafeFile(join(directory, 'normal-alias'));
    try { assert.equal(await file.readFile('utf8'), 'safe'); } finally { await file.close(); }
    await assert.rejects(openSafeFile(directory), /regular file/);
    await assert.rejects(safePath(join(directory, 'missing')), /ENOENT/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
