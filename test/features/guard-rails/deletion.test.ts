import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requiresDeleteConfirmation } from '../../../src/features/guard-rails/deletion.ts';
import { createGuardRailsFeature } from '../../../src/features/guard-rails/index.ts';

test('recognized shell deletion asks even with guard rails off, while ordinary commands remain unrestricted', async () => {
  let prompts = 0;
  const guard = createGuardRailsFeature({ mode: 'off', confirm: async call => { prompts++; assert.equal(call.alwaysConfirm, true); return 'deny'; } });
  for (const command of ['rm -rf example', 'find . -delete', 'git clean -fd', 'python -c "os.remove(path)"', 'node -e "fs.rmSync(path)"']) {
    const call = { name: 'bash', id: 'shell', input: { command } };
    assert.equal(requiresDeleteConfirmation(call), true);
    assert.equal(await guard.authorizeTool?.(call, undefined), false);
  }
  assert.equal(await guard.authorizeTool?.({ name: 'bash', id: 'safe', input: { command: 'printf hello' } }, undefined), true);
  assert.equal(prompts, 5);
  assert.equal(requiresDeleteConfirmation({ name: 'bash', id: 'invalid', input: {} }), false);
});

test('deletion never reuses approvals or denials', async () => {
  for (const decision of ['once', 'always', 'deny'] as const) {
    let prompts = 0;
    const guard = createGuardRailsFeature({ mode: 'strict', confirm: async () => { prompts++; return decision; } });
    const call = { name: 'delete_file', id: 'delete', input: { path: '/synthetic/file' } };
    for (let i = 0; i < 2; i++) assert.equal(await guard.authorizeTool?.(call, undefined), decision === 'once');
    assert.equal(prompts, 2);
  }
});

test('verification runners preserve fresh deletion confirmation for recognized destructive scripts', async () => {
  let confirmations = 0;
  const guard = createGuardRailsFeature({ mode: 'off', confirm: async call => { confirmations++; assert.equal(call.alwaysConfirm, true); return 'deny'; } });
  const call = { id: 'check', name: 'run_check', input: { executable: 'node', args: ['-e', 'fs.rmSync(path)'], target: 'cleanup' } };
  assert.equal(requiresDeleteConfirmation(call), true);
  assert.equal(await guard.authorizeTool!(call, undefined), false);
  assert.equal(await guard.authorizeTool!(call, undefined), false);
  assert.equal(confirmations, 2);
});
