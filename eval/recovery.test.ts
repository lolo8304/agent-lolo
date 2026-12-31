import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { defineTool } from '../src/tools.ts';
import { runTools } from '../src/run-tools.ts';
import { recoverHistory } from '../src/features/sessions/index.ts';
import type Anthropic from '@anthropic-ai/sdk';

test('side effect followed by a lost result is reported as uncertain and never replayed by recovery', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-eval-recovery-'));
  try {
    const path = join(directory, 'synthetic.txt');
    let executions = 0;
    const tool = defineTool({ name: 'synthetic_write', description: 'Write a synthetic fixture.', permission: 'write',
      schema: z.object({}).strict(), async run() {
        executions++;
        await writeFile(path, 'written');
        throw new Error('synthetic connection lost after write');
      } });
    const call = { type: 'tool_use', id: 'op-1', name: 'synthetic_write', input: {} } as Anthropic.ToolUseBlock;
    const results = await runTools([call], { tools: [tool] });
    assert.equal(await readFile(path, 'utf8'), 'written');
    assert.equal(executions, 1);
    assert.equal(results[0].is_error, true);
    assert.match(String(results[0].content), /may already have executed/i);
    assert.match(String(results[0].content), /inspect.*retry/i);
    const recovered = recoverHistory([{ role: 'assistant', content: [call] }]);
    assert.match(JSON.stringify(recovered), /outcome is unknown/i);
    assert.equal(executions, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
