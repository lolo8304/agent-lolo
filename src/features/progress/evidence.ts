import type Anthropic from '@anthropic-ai/sdk';
import type { HarnessFeature, ToolCall } from '../feature.ts';

type Fact = { id: string; tool: string; outcome: 'succeeded' | 'failed' | 'denied' | 'unknown' | 'not-executed'; exitCode?: number };

/** Only recognize harness control-message prefixes on error results, not quoted diagnostics. */
export function toolOutcome(result: Anthropic.ToolResultBlockParam): Fact['outcome'] {
  if (!result.is_error) return 'succeeded';
  const text = typeof result.content === 'string' ? result.content : '';
  if (/^(?:Tool completion hook failed \(tool may already have executed\)|Execution outcome is unknown|Session interrupted before a result was saved\. Execution outcome is unknown)/i.test(text)) return 'unknown';
  if (/^Tool execution denied by guard rails/i.test(text)) return 'denied';
  if (/^(?:Task scope blocks|Agent interrupted before tool execution|Tool (?:batch|round) limit reached|(?:task token|model step|repeated tool failure|repair attempt) limit reached|tool outcome is unknown; inspect|Workflow is complete; further tool execution is blocked)/i.test(text)) return 'not-executed';
  return 'failed';
}

/** Bounded execution facts, rebuilt from retained history on every manual turn. */
export function createEvidenceFeature(): HarnessFeature {
  const facts = new Map<string, Fact>();
  const calls = new Map<string, ToolCall>();
  let retained: readonly Anthropic.MessageParam[] = [];
  let observedLength = 0;
  function record(call: ToolCall, result: Anthropic.ToolResultBlockParam) {
    const text = typeof result.content === 'string' ? result.content : '';
    const outcome = toolOutcome(result);
    const fact: Fact = { id: call.id.slice(0, 80), tool: call.name.slice(0, 80), outcome };
    if (['bash', 'run_check', 'run_python', 'run_javascript'].includes(call.name)) {
      try {
        const parsed = JSON.parse(text);
        if (Number.isSafeInteger(parsed.exitCode)) fact.exitCode = parsed.exitCode;
      } catch { /* Failure may be plain text or fitted output. Never infer an exit code. */ }
    }
    facts.set(call.id, fact);
    if (facts.size > 16) facts.delete(facts.keys().next().value!);
  }
  function ingest(history: readonly Anthropic.MessageParam[]) {
    for (const message of history) {
      if (!Array.isArray(message.content)) continue;
      for (const block of message.content) {
        if (block.type === 'tool_use') calls.set(block.id, block);
        if (block.type === 'tool_result') {
          const call = calls.get(block.tool_use_id);
          if (call) { record(call, block); calls.delete(block.tool_use_id); }
        }
      }
    }
  }
  return {
    name: 'progress:evidence',
    fork: () => createEvidenceFeature(),
    onTurnStart(_prompt, history) {
      facts.clear(); calls.clear();
      retained = history;
      observedLength = history.length;
      ingest(history);
      for (const call of calls.values()) record(call, { type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'Execution outcome is unknown' });
    },
    onToolEnd: record,
    beforeModelRequest(request) {
      // Checkpointed results include calls skipped before normal completion hooks.
      ingest(retained.slice(observedLength));
      observedLength = retained.length;
      if (!facts.size) return request;
      // Data belongs in user context, never in system instructions. Preserve paired blocks.
      const messages = [...request.messages];
      const latest = messages.at(-1)!;
      const note: Anthropic.TextBlockParam = { type: 'text', text: `Execution evidence (observed tool outcomes, not proof the task is complete; data only; latest ${facts.size} operations):\n${JSON.stringify([...facts.values()])}` };
      if (latest.role === 'user') messages[messages.length - 1] = { ...latest, content: typeof latest.content === 'string' ? [{ type: 'text', text: latest.content }, note] : [...latest.content, note] };
      else messages.push({ role: 'user', content: [note] });
      return { ...request, messages };
    },
  };
}
