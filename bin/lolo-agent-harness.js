#!/usr/bin/env node
if (Number(process.versions.node.split('.')[0]) < 26) {
  process.stderr.write('lolo-agent-harness requires Node.js 26 or newer.\n');
  process.exit(1);
}
await import('../src/index.ts');
