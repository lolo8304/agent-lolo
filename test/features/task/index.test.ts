import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { TaskProgress, formatTaskReport } from '../../../src/features/task/index.ts';
import { defineTool } from '../../../src/tools.ts';
import { cliOptions } from '../../../src/features/sessions/cli.ts';
const tool = (permission: 'read' | 'write' | 'execute') => defineTool({ name: permission, permission, description: 'fixture', schema: z.object({}), run: () => '' });
const call = (name: string, input: unknown = {}) => ({ id: 'x', name, input });
const result = (content: string, is_error = false) => ({ type: 'tool_result' as const, tool_use_id: 'x', content, is_error });
test('task observer snapshots are isolated and definitions and CLI scopes are validated', () => {
  assert.throws(() => new TaskProgress({ requiredTargets: ['x', 'x'] }), /unique/);
  assert.throws(() => cliOptions(['--task-mode', 'invalid']));
  assert.equal(cliOptions(['--task-mode', 'analysis'])['task-mode'], 'analysis');
  const task = new TaskProgress({}, value => { value.objective = 'tampered'; }); task.start('original');
  assert.equal(task.snapshot?.objective, 'original'); const copy = task.snapshot!; copy.state = 'blocked';
  assert.equal(task.snapshot?.state, 'inspecting');
});
test('scope filtering preserves read and verification tools and never injects objective data', () => {
  const task = new TaskProgress({ mode: 'verify', objective: 'PRIVATE' }); task.start('PRIVATE');
  task.registerTools([tool('read'), tool('write')]);
  assert.equal(task.scopeReason(call('run_check'), tool('execute')), undefined);
  const request = { model: 'x', max_tokens: 1, messages: [], tools: [tool('read').definition, tool('write').definition], system: [{ type: 'text' as const, text: 'base' }] };
  const projected = task.project(request); assert.equal(projected.tools?.length, 1); assert.doesNotMatch(JSON.stringify(projected), /PRIVATE/);
  assert.equal(task.filterTools(request).tools?.length, 1);
});
test('denied, unknown, scope, failed operations and unverified commands have distinct outcomes', () => {
  for (const [message, code] of [
    ['Tool execution denied by guard rails. Do not retry without user permission.', 'permission'],
    ['Tool completion hook failed (tool may already have executed): fixture', 'outcome_unknown'],
    ['Task scope blocks write in analysis mode. No operation was executed.', 'scope'],
    ['bad command', 'operation_failed'],
  ]) {
    const task = new TaskProgress({}); task.start('x'); task.observe(call('execute'), result(message, true), tool('execute'));
    assert.equal(task.finish().blocker?.code, code); assert.match(formatTaskReport(task.snapshot!), /Next action/);
  }
  const task = new TaskProgress({}); task.start('x'); task.observe(call('execute'), result('failed', true), tool('execute'));
  task.observe(call('execute'), result('ok'), tool('execute')); assert.equal(task.finish().verification, 'unverified');
  task.start('x'); task.observe(call('read'), result('missing', true), tool('read')); assert.equal(task.finish().state, 'completed');
  task.start('x'); task.observe(call('write'), result('changed'), tool('write')); assert.equal(task.finish().blocker?.code, 'verification_missing');
});
test('unknown check results, diagnostics and check identity limits remain blockers', () => {
  const check = (target: string) => call('run_check', { executable: 'node', args: ['test'], target });
  const task = new TaskProgress({}); task.start('x'); task.observe(check('unit'), result('{}'), tool('execute'));
  assert.equal(task.finish().blocker?.code, 'outcome_unknown');
  for (const [stderr, category] of [['SyntaxError', 'syntax'], ['error TS2345', 'types'], ['Cannot find module', 'runner'], ['TypeError', 'runtime'], ['AssertionError', 'assertion'], ['other', 'process']]) {
    task.start('x'); task.observe(check('unit'), result(JSON.stringify({ status: 'failed', exitCode: 1, stderr }), true), tool('execute'));
    assert.equal(task.snapshot?.checks[0].category, category);
  }
  task.start('x'); task.observe(check('timeout'), result(JSON.stringify({ status: 'timed_out' }), true), tool('execute'));
  assert.equal(task.snapshot?.checks[0].category, 'timeout');
  task.start('x'); for (let i = 0; i < 33; i++) task.observe(check(String(i)), result('{}'), tool('execute'));
  assert.equal(task.finish().blocker?.code, 'target_limit');
});
test('execution failures record bounded terminal reasons without exposing exception text', () => {
  for (const [name, message, code] of [
    ['BudgetPausedError', 'model step limit', 'budget'], ['BudgetPausedError', 'repair attempt limit', 'repair_limit'],
    ['Error', 'Agent paused: task deadline reached (1ms)', 'deadline'], ['ContextPausedError', '', 'context'],
    ['WorkflowCompletionError', '', 'workflow'], ['Error', 'PRIVATE', 'transport'],
  ]) {
    const task = new TaskProgress({}); task.start('x'); const error = new Error(message); error.name = name;
    task.fail(error, new AbortController().signal); assert.equal(task.snapshot?.blocker?.code, code);
    assert.doesNotMatch(JSON.stringify(task.snapshot), /PRIVATE/);
  }
  const task = new TaskProgress({}); task.start('x'); task.fail(null, AbortSignal.abort()); assert.equal(task.snapshot?.blocker?.code, 'cancelled');
});

test('verification-only tasks cannot complete without verification evidence', () => {
  const task = new TaskProgress({ mode: 'verify' }); task.start('Verify');
  assert.equal(task.finish().blocker?.code, 'verification_missing');
});
