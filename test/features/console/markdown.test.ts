import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownToConsole } from '../../../src/features/console/markdown.ts';

test('converts Markdown blocks, inline styles, links, and code into readable console text', () => {
  const result = markdownToConsole('# Heading\n\n**bold** and *italic* with `code`.\n\n- item\n\n[Link](https://example.invalid)\n\n```ts\nconst n = 1;\n```', false);
  assert.match(result, /Heading/);
  assert.match(result, /bold and italic with code/);
  assert.match(result, /item/);
  assert.match(result, /example.invalid/);
  assert.match(result, /const n = 1/);
  assert.doesNotMatch(result, /\u001b|\*\*|```/);
});

test('strips input terminal controls and does not fetch Markdown images or links', () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('Rendering must not access the network'); };
  try {
    assert.match(markdownToConsole('![alt](https://example.invalid/image.png)\n\n[link](https://example.invalid)', true), /alt/);
    assert.equal(markdownToConsole('\u001b[2Jhello', false), 'hello');
    assert.match(markdownToConsole('**default color option**'), /default color option/);
  } finally {
    globalThis.fetch = original;
  }
});

test('removes backspace, carriage-return rewriting and encoded terminal controls', () => {
  const text = markdownToConsole('visible\b\rspoof\u0000\u202e\u2066\n&#27;[2Jsafe', true);
  assert.doesNotMatch(text, /[\u0000\u0008\u000d\u202e\u2066]|\u001b\[2J/);
});
