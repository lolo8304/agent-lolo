import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/agent.ts';

test('default library transport preloads its model once before sending conversation requests', async () => {
  const { modelServer, MODEL } = await import('./support/model-server.ts');
  const fixture = await modelServer({ hello: {} });
  try {
    const agent = new Agent({ model: MODEL, baseURL: fixture.url, tools: [], phases: false, contextStrategy: 'none' });
    await agent.runAgent('hello');
    await agent.runAgent('hello');
    assert.equal(fixture.preloads.length, 1);
    assert.equal(fixture.preloads[0].keep_alive, -1);
    assert.equal(fixture.requests.length, 2);
    assert.deepEqual(fixture.errors, []);
  } finally { await fixture.close(); }
});
