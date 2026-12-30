import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseValidateXML, validateXMLRequest } from '../../../src/features/xml-validation/index.ts';
import type { ModelRequest } from '../../../src/features/feature.ts';

const request = (content: string): ModelRequest => ({ model: 'local', max_tokens: 10, messages: [{ role: 'user', content }] });

test('XML validation defaults off and rejects unknown configuration values', () => {
  assert.equal(parseValidateXML(), false);
  assert.equal(parseValidateXML('false'), false);
  assert.equal(parseValidateXML('true'), true);
  assert.throws(() => parseValidateXML('maybe'), /VALIDATE_XML/);
});

test('allows ordinary text and valid XML documents and fenced snippets', async () => {
  for (const text of ['Explain the <function> tag in prose.', '<?xml version="1.0"?><root><item id="1"/></root>', '<root/>', 'Example:\n```xml\n<root/>\n```']) {
    await validateXMLRequest(request(text));
  }
});

test('reports malformed XML with its request location before sending', async () => {
  for (const text of ['<function><parameter></function>', 'Example:\n```XML\n<function><parameter></function>\n```']) {
    await assert.rejects(validateXMLRequest(request(text)), /Invalid outgoing XML at request.messages.0.content, line/);
  }
});

test('handles shared objects without repeatedly visiting them', async () => {
  const input = request('plain');
  const shared = input.messages[0];
  input.messages.push(shared);
  await validateXMLRequest(input);
});
