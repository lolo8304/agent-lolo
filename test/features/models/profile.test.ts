import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executionProfile, profileDefaults, selectTools, inputAllowance } from '../../../src/features/models/profile.ts';
import { tools } from '../../../src/tools.ts';

test('small profile reduces exposed tools while explicit selection can broaden them', () => {
  const standard = profileDefaults(executionProfile());
  const small = profileDefaults(executionProfile('local-small'));
  assert.equal(standard.maxTokens, 16000);
  assert.equal(small.maxTokens, 2048);
  assert.equal(small.phases, false);
  assert.equal(selectTools(tools, 'all'), tools);
  const selected = selectTools(tools, small.toolGroups).map(tool => tool.definition.name);
  assert.ok(selected.length < tools.length);
  for (const name of ['read_file', 'write_file', 'bash', 'calculate']) assert.ok(selected.includes(name));
  assert.ok(!selected.includes('gh_pr_create'));
  assert.ok(selectTools(tools, 'github,kubernetes').some(tool => tool.definition.name === 'gh_pr_create'));
  for (const invalid of ['', 'unknown', 'inspect,']) assert.throws(() => selectTools(tools, invalid), /TOOL_GROUPS/);
  assert.throws(() => executionProfile('tiny'), /EXECUTION_PROFILE/);
});

test('request allowance reserves response space and margin independently of task budgets', () => {
  assert.equal(inputAllowance(16384, 2048, 1024), 13312);
  assert.equal(inputAllowance(undefined, 16000, 1024), undefined);
  for (const values of [[0, 100, 100], [1000, NaN, 100], [1000, 100, -1], [1000, 900, 100]]) {
    assert.throws(() => inputAllowance(values[0], values[1], values[2]));
  }
});

test('script runners are available through the verify group in the small profile', () => {
  const selected = selectTools(tools, profileDefaults('local-small').toolGroups).map(tool => tool.definition.name);
  assert.ok(selected.includes('run_python'));
  assert.ok(selected.includes('run_javascript'));
});
