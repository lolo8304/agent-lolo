import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { literalFileReads } from '../../../src/features/context/file-result.ts';

function exchange(value: unknown, name = 'read_file', error = false): Anthropic.MessageParam[] {
  return [
    { role: 'assistant', content: [{ type: 'tool_use', id: 'read', name, input: { path: '/fixture/config.cjs' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'read', content: typeof value === 'string' ? value : JSON.stringify(value), ...(error ? { is_error: true } : {}) }] },
  ];
}
const isReadOnly = (name: string) => name === 'read_file';
const resultText = (messages: Anthropic.MessageParam[]) => {
  const content = messages[1].content as Anthropic.ToolResultBlockParam[];
  return content[0].content as string;
};

test('presents source backslashes, quotes, tabs, CRLF and Unicode literally without changing history', () => {
  const source = '\uFEFF' + String.raw`'\\.(css|less|scss)$': 'identity-obj-proxy',` + '\r\n\t"🦊" literal \\n\n';
  const history = exchange({ path: '/fixture/config.cjs', content: source, offset: 0, nextOffset: null });
  const original = structuredClone(history);
  const projected = literalFileReads(history, isReadOnly);
  const text = resultText(projected);
  assert.ok(text.includes('```\n' + source + '```'));
  assert.ok(text.includes('"offset":0,"nextOffset":null'));
  assert.equal(text.includes(JSON.stringify(source)), false);
  assert.deepEqual(history, original);
  assert.deepEqual(literalFileReads(projected, isReadOnly), projected);
});

test('renders numbered lines with literal indentation/backslashes and retains paging metadata', () => {
  const source = String.raw`  '\\\\.(css)$': 'proxy',`;
  const projected = literalFileReads(exchange({ path: '/fixture/config.cjs', startLine: 10, endLine: 10, nextLine: 11,
    lines: [{ line: 10, text: source }] }), isReadOnly);
  assert.ok(resultText(projected).includes(`10|${source}\n`));
  assert.match(resultText(projected), /"startLine":10,"endLine":10,"nextLine":11/);
  assert.match(resultText(projected), /omit the number and \|/);
});

test('uses a longer fence than any fence embedded in source, including an empty file', () => {
  for (const source of ['', '```\n````\nsource without newline']) {
    const text = resultText(literalFileReads(exchange({ path: '/fixture/config.cjs', content: source }), isReadOnly));
    const fence = source ? '`````' : '```';
    assert.ok(text.endsWith(`${fence}\n${source}${source.endsWith('\n') ? '' : '\n'}${fence}`));
  }
});

test('does not reinterpret errors, other commands, clipped JSON, malformed data or unpaired results', () => {
  for (const history of [
    exchange({ path: '/fixture/config.cjs', content: 'source' }, 'bash'),
    exchange({ path: '/fixture/config.cjs', content: 'source' }, 'read_file', true),
    exchange('{"path":"/fixture/config.cjs","content":"clipped'),
    exchange({ content: 'missing path' }),
    exchange({ path: '/fixture/config.cjs', lines: [{ line: 1, text: 123 }] }),
    exchange('null'),
    exchange('Identical file read omitted; use later result.'),
  ]) assert.deepEqual(literalFileReads(history, isReadOnly), history);
  const history = exchange({ path: '/fixture/config.cjs', content: 'source' });
  assert.deepEqual(literalFileReads(history, () => false), history);
  assert.deepEqual(literalFileReads(history.slice(1), isReadOnly), history.slice(1));
});
