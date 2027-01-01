import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToolFactory } from '../../src/tools/factory.ts';
import calculate from '../../src/tools/math/calculate.command.ts';

test('discovers command modules and finds tools by name', async () => {
  const factory = await ToolFactory.discover();
  assert.deepEqual(factory.commands.map(command => command.definition.name).sort(),
    ['bash', 'calculate', 'delete_file', 'edit_file', 'gh_issue_create', 'gh_issue_list', 'gh_pr_create', 'gh_pr_list', 'gh_pr_view', 'git_add', 'git_commit', 'git_diff', 'git_log', 'git_push', 'git_status', 'k8s_apply', 'k8s_context', 'k8s_delete', 'k8s_describe', 'k8s_get', 'k8s_logs', 'list_files', 'read_file', 'replace_line', 'run_check', 'run_javascript', 'run_python', 'write_file']);
  assert.equal(factory.find('calculate'), calculate);
  assert.equal(factory.find('unknown'), undefined);
});

test('rejects duplicate command names', () => {
  assert.throws(() => new ToolFactory([calculate, calculate]), /Duplicate tool name/);
});

test('rejects invalid discovered commands', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const directory = await mkdtemp(join(tmpdir(), 'agent-factory-'));
  try {
    await writeFile(join(directory, 'invalid.command.ts'), 'export default {};');
    await assert.rejects(ToolFactory.discover(pathToFileURL(directory + '/')), /Invalid tool command/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('exposes Anthropic definitions separately from executable commands', async () => {
  const factory = await ToolFactory.discover();
  const definition = factory.definitions.find(tool => tool.name === 'read_file');
  assert.ok(definition);
  assert.equal(typeof definition.description, 'string');
  assert.equal(definition.input_schema.type, 'object');
  assert.equal('run' in definition, false);
  assert.equal('permission' in definition, false);
  assert.equal(typeof factory.find('read_file')?.run, 'function');
  const schema = definition.input_schema as { properties: { path: { description: string } } };
  assert.match(schema.properties.path.description, /src\/index.ts/);
});


test('all model tool definitions request a short task description', async () => {
  const factory = await ToolFactory.discover();
  for (const definition of factory.definitions) {
    assert.ok(definition.input_schema.required?.includes('task_description'));
    const properties = definition.input_schema.properties as Record<string, { type: string; maxLength: number }>;
    assert.equal(properties.task_description.type, 'string');
    assert.equal(properties.task_description.maxLength, 120);
    assert.equal('task_description' in (factory.find(definition.name)!.definition.input_schema.properties as object), false);
  }
});
