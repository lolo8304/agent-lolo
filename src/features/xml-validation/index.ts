import type { ModelRequest } from '../feature.ts';

export function parseValidateXML(value = 'false'): boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error('VALIDATE_XML must be true or false');
}

/** Validate standalone XML documents and explicitly fenced XML; the wire request is JSON. */
export async function validateXMLRequest(request: ModelRequest): Promise<void> {
  const seen = new WeakSet<object>();
  async function visit(value: unknown, path: string): Promise<void> {
    if (typeof value === 'string') {
      const snippets = [...value.matchAll(/```xml[^\S\r\n]*\r?\n([\s\S]*?)```/gi)].map(match => match[1]);
      if (/^\s*<(?:\?xml\b|[A-Za-z_]|!--)/.test(value)) snippets.push(value.trim());
      for (const snippet of snippets) {
        // Load the validator only when validation is enabled and XML is present.
        const { XMLValidator } = await import('fast-xml-parser');
        const result = XMLValidator.validate(snippet);
        if (result !== true) throw new Error(`Invalid outgoing XML at ${path}, line ${result.err.line}, column ${result.err.col}: ${result.err.msg}`);
      }
    } else if (value && typeof value === 'object' && !seen.has(value)) {
      seen.add(value);
      for (const [key, child] of Object.entries(value)) await visit(child, `${path}.${key}`);
    }
  }
  await visit(request, 'request');
}
