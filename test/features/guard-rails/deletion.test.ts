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
