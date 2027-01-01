import { join } from 'node:path';
import { z } from 'zod';
import { readCredential } from '../authentication/store.ts';
import { harnessDirectory } from '../home/index.ts';
import { eventSchema, type TelemetryEvent } from './schema.ts';
import { MAX_TELEMETRY_BYTES } from './store.ts';

export function parseTelemetry(text: string): { events: TelemetryEvent[]; invalidRecords: number } {
  const events: TelemetryEvent[] = []; let invalidRecords = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = eventSchema.safeParse(JSON.parse(line));
      if (parsed.success) events.push(parsed.data); else invalidRecords++;
    } catch { invalidRecords++; }
  }
  return { events, invalidRecords };
}
export async function readTelemetry(id: string, home = harnessDirectory()) {
  z.uuid().parse(id);
  try { return parseTelemetry(await readCredential(join(home, 'sessions', id, 'telemetry.jsonl'), MAX_TELEMETRY_BYTES)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { events: [], invalidRecords: 0 }; throw error; }
}

function unionLength(intervals: [number, number][]): number {
  let total = 0, end = -Infinity;
  for (const [start, stop] of intervals.sort((a, b) => a[0] - b[0])) {
    if (stop > end) total += stop - Math.max(start, end);
    end = Math.max(end, stop);
  }
  return total;
}
export function summarizeTelemetry(events: readonly TelemetryEvent[], invalidRecords = 0) {
  const starts = new Map<string, TelemetryEvent>(), ends = new Map<string, TelemetryEvent>();
  const firstTokens = new Map<string, number>();
  for (const event of events) {
    if (event.spanId && event.type === 'span.start') starts.set(event.spanId, event);
    if (event.spanId && event.type === 'span.end') ends.set(event.spanId, event);
    if (event.spanId && event.type === 'first_token' && typeof event.data.firstTokenMs === 'number') firstTokens.set(event.spanId, event.data.firstTokenMs);
  }
  const children = new Map<string, [string, TelemetryEvent][]>();
  for (const [id, start] of starts) {
    if (!start.parentSpanId) continue;
    const list = children.get(start.parentSpanId) ?? []; list.push([id, start]); children.set(start.parentSpanId, list);
  }
  const time = { model: 0, tool: 0, approval: 0, checkpoint: 0, context: 0, skills: 0, other: 0 };
  const promptIntervals = new Map<string, [number, number][]>();
  let wallMs = 0, inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, missingUsage = 0;
  for (const [id, end] of ends) {
    const start = starts.get(id); if (!start) continue;
    const duration = end.durationMs ?? 0;
    if (start.name === 'approval' && start.data.approvalKind === 'prompt') {
      const list = promptIntervals.get(start.runId) ?? []; list.push([start.offsetMs, start.offsetMs + duration]); promptIntervals.set(start.runId, list);
    }
    if (start.name === 'turn' && start.role === 'lead') wallMs += duration;
    const intervals: [number, number][] = [];
    for (const [childId, child] of children.get(id) ?? []) {
      const childEnd = ends.get(childId);
      if (child.parentSpanId !== id || !childEnd) continue;
      const a = Math.max(start.offsetMs, child.offsetMs), b = Math.min(start.offsetMs + duration, child.offsetMs + (childEnd.durationMs ?? 0));
      if (b > a) intervals.push([a, b]);
    }
    const key = start.name === 'turn' ? 'other' : start.name ?? 'other';
    time[key] += Math.max(0, duration - unionLength(intervals));
  }
  const promptWaitMs = [...promptIntervals.values()].reduce((sum, intervals) => sum + unionLength(intervals), 0);
  const requests = [...starts.entries()].filter(([, event]) => event.name === 'model').map(([id, start]) => {
    const end = ends.get(id), usage = end?.data.usage;
    if (usage) { inputTokens += usage.input; outputTokens += usage.output; cacheReadTokens += usage.cacheRead; cacheWriteTokens += usage.cacheWrite; }
    else missingUsage++;
    return { runId: start.runId, role: start.role, model: start.data.model, kind: start.data.requestKind ?? 'unknown', attempt: start.data.attempt ?? 0,
      estimatedInputTokens: start.data.estimatedInputTokens ?? null, promptTokens: usage ? usage.input + usage.cacheRead + usage.cacheWrite : null,
      outputTokens: usage?.output ?? null, durationMs: end?.durationMs ?? null, firstTokenMs: end?.data.firstTokenMs ?? firstTokens.get(id) ?? null,
      outcome: end?.outcome ?? 'unfinished' };
  });
  return { available: events.length > 0, invalidRecords, truncated: events.some(event => event.type === 'truncated'),
    unfinished: [...starts.keys()].filter(id => !ends.has(id)).length, wallMs, promptWaitMs, activeMs: Math.max(0, wallMs - promptWaitMs), time, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens,
    missingUsage, requests, skills: events.filter(event => event.type === 'skill').map(event => event.data),
    compactions: events.filter(event => event.type === 'compaction').map(event => event.data),
    retries: events.filter(event => event.type === 'retry').length,
    configuration: events.findLast(event => event.type === 'configuration' && event.role === 'lead')?.data.configuration ?? null,
  };
}
export function formatTelemetryReport(report: ReturnType<typeof summarizeTelemetry>): string {
  if (!report.available) return `Telemetry unavailable for this session. Older or disabled sessions have no recorded metrics.${report.invalidRecords ? ` ${report.invalidRecords} invalid/unsupported records ignored.` : ''}\n`;
  const seconds = (ms: number | null) => ms === null ? 'unavailable' : `${(ms / 1000).toFixed(3)}s`;
  const lines = [
    `Session telemetry (v1): ${report.requests.length} model requests; ${report.retries} retries; ${report.compactions.length} compactions.`,
    `Completed task wall time: ${seconds(report.wallMs)}; active estimate ${seconds(report.activeMs)}; confirmation waits ${seconds(report.promptWaitMs)} (included in approval).`,
    'Exclusive span times (workers counted once):',
    ...Object.entries(report.time).map(([name, ms]) => `  ${name}: ${seconds(ms)}`),
    `Reported tokens: input ${report.inputTokens}, output ${report.outputTokens}, cache read ${report.cacheReadTokens}, cache write ${report.cacheWriteTokens}.`,
    `Usage unavailable for ${report.missingUsage} requests; reported totals are incomplete when any usage is missing.`,
    'First-token timing is available only when the transport reports it. Provider prompt/decode timings are unavailable.',
  ];
  if (report.truncated || report.invalidRecords || report.unfinished) lines.push(`Partial trace: truncated=${report.truncated}, ignored records=${report.invalidRecords}, unfinished spans=${report.unfinished} (possibly interrupted).`);
  if (report.configuration) lines.push(`Effective configuration: ${JSON.stringify(report.configuration)}`);
  lines.push(`Model requests (last ${Math.min(50, report.requests.length)} of ${report.requests.length}): role kind/attempt duration prompt(actual/estimated) output first-token outcome`);
  for (const request of report.requests.slice(-50)) lines.push(`  ${request.role} ${request.kind}/${request.attempt} ${seconds(request.durationMs)} ${request.promptTokens ?? '?'}/${request.estimatedInputTokens ?? '?'} ${request.outputTokens ?? '?'} ${seconds(request.firstTokenMs)} ${request.outcome}`);
  lines.push('Selected skills: ' + (report.skills.length ? report.skills.map(skill => `${skill.skill} [${skill.selection}, ${skill.hash?.slice(0, 12)}]`).join(', ') : 'none recorded'));
  for (const compaction of report.compactions) lines.push(`Compaction: estimated input ${compaction.beforeTokens} -> ${compaction.afterTokens} tokens.`);
  return lines.join('\n') + '\n';
}
