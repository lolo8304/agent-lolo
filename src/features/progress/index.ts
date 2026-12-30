import type { HarnessFeature, ToolCall } from '../feature.ts';

const ADVICE = 'Repeated tool failure: the same operation has failed more than once. Before another repair, inspect the current files and first meaningful diagnostic, state one hypothesis and test the smallest supported change. Do not create another test/configuration variant or weaken checks to hide the failure. A successful edit is not evidence that the failed check passes. Respect authorization denials and unknown execution outcomes; this advisory grants no permission and changes no budget.';

function operation(call: ToolCall): string {
  // Execution deadlines and tool IDs do not distinguish a new diagnostic hypothesis.
  const input = call.input as Record<string, unknown> | null;
  return JSON.stringify([call.name, call.name === 'bash' && input
    ? [input.cwd, input.command] : input]);
}

function bootstrapHints(path: string, content: string): string[] {
  const hints: string[] = [];
  if (path.replaceAll('\\', '/').endsWith('.gitignore')) {
    const lines = content.split(/\r?\n/).map(line => line.trim());
    if (lines.includes('.env.*') && (!lines.includes('!.env.example') || !lines.includes('!.env.sample'))) {
      hints.push('Bootstrap Git check: keep !.env.example and !.env.sample after .env.*; the leading dots are required. Initialize only the requested local branch, never stage or commit when the task forbids it. git check-ignore --no-index .env.example should exit 1 (not ignored).');
    }
  }
  if (!path.endsWith('.ts')) return hints;
  if (/\.status\s*\|\|/.test(content)) hints.push('Bootstrap CLI test check: status 0 is success. Preserve result.status directly, or use result.status ?? -1; status || -1 turns success into failure. Check spawn error and signal separately.');
  if (/(?:^|[/\\])test[/\\]/.test(path) && (/['"]\.\.\/dist(?:\/|['"])/.test(content) || /pathToFileURL/.test(content))) hints.push("Bootstrap CLI path check: in the emitting recipe use fileURLToPath(new URL('../src/index.js', import.meta.url)) in test/index.test.ts. Pass that filesystem path to spawnSync(process.execPath, [cli, ...args]); do not pass a file:// URL or derive ../dist from .test-dist/test.");
  if (/as\s+unknown\s+as\s+(?:readonly\s+)?number\[\]|\[[^\]]*\.\.\.[^\]]*\]\s*=\s*process\.argv\b|process\.argv\.slice\(\s*[01]\s*\)/.test(content)) hints.push('Bootstrap numeric CLI check: process.argv.slice(2) skips both executable and script paths. Convert with args.map(Number), reject nonfinite values, then pass the converted array to the operation. A type assertion does not convert strings at runtime.');
  return hints;
}

/** Advisory request projection only: never retries, executes tools or changes retained messages. */
export function createProgressFeature(): HarnessFeature {
  const failures = new Map<string, number>();
  const pending = new Set<string>();
  let turn: object | undefined;
  let bootstrap = false;
  const hints = new Map<string, string[]>();
  return {
    name: 'progress:diagnosis',
    fork: () => createProgressFeature(),
    onToolEnd(call, result) {
      const key = operation(call);
      if (!result.is_error) {
        failures.delete(key); pending.delete(key);
        if (bootstrap && call.input && typeof call.input === 'object' && 'path' in call.input && typeof call.input.path === 'string') {
          let content: unknown;
          if (call.name === 'write_file' && 'content' in call.input) content = call.input.content;
          if (call.name === 'read_file' && typeof result.content === 'string') {
            try { content = JSON.parse(result.content).content; } catch { /* Not a file-content result. */ }
          }
          if (typeof content === 'string') hints.set(call.input.path, bootstrapHints(call.input.path, content));
        }
        return;
      }
      if (typeof result.content === 'string' && /denied|may already have executed|outcome is unknown|before tool execution|limit reached/i.test(result.content)) return;
      const count = (failures.get(key) ?? 0) + 1;
      failures.set(key, count);
      if (count >= 2) pending.add(key);
      // Bound task-local metadata; this is not a log of arbitrary tool inputs.
      if (failures.size > 32) {
        const oldest = failures.keys().next().value!;
        failures.delete(oldest);
        pending.delete(oldest);
      }
    },
    beforeModelRequest(request) {
      // Only a new manual message at the tip starts a turn. Skill/context projections
      // may replace older user objects on every round while the tip contains results.
      const latest = request.messages.at(-1);
      const manual = latest?.role === 'user' && (typeof latest.content === 'string'
        || !latest.content.some(block => block.type === 'tool_result'));
      if (manual && latest !== turn) {
        failures.clear(); pending.clear(); hints.clear(); turn = latest;
        const text = typeof latest.content === 'string' ? latest.content : latest.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n');
        bootstrap = /\$typescript-bootstrap\b|skill-typescript-bootstrap\.md/.test(text);
      }
      const guidance = [...(pending.size ? [ADVICE] : []), ...new Set([...hints.values()].flat())];
      pending.clear(); hints.clear();
      if (!guidance.length) return request;
      const advice = guidance.join('\n\n');
      return { ...request, system: Array.isArray(request.system)
        ? [...request.system, { type: 'text', text: advice }]
        : [request.system, advice].filter(Boolean).join('\n\n') };
    },
  };
}
