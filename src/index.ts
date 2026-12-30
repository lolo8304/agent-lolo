import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { Agent } from './agent.ts';
import { verifyOllama } from './features/ollama/index.ts';
import { GUARD_RAILS_OFF_WARNING } from './features/guard-rails/warning.ts';
import { createContextFeature, parseContextStrategy } from './features/context/index.ts';
import { createConsoleFeature } from './features/console/index.ts';
import { ToolPolicy } from './features/guard-rails/tool-policy.ts';
import { createGuardRailsFeature, parseGuardRailsMode, parseGateDecision } from './features/guard-rails/index.ts';

const GUARD_RAILS = parseGuardRailsMode(process.env.GUARD_RAILS);
const MODEL = process.env.MODEL ?? 'qwen3.5:4b';
const consoleFeature = createConsoleFeature({ verbose: Number(process.env.VERBOSE ?? 0) });
if (GUARD_RAILS === 'off') consoleFeature.warning(GUARD_RAILS_OFF_WARNING);
try { await verifyOllama(process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434', MODEL); }
catch (error) { consoleFeature.error(error instanceof Error ? error.message : String(error)); process.exit(1); }
const policy = await ToolPolicy.open();
const terminal = createInterface({ input: stdin, output: stdout });
const guardRails = createGuardRailsFeature({
  mode: GUARD_RAILS,
  policy,
  async confirm(call) {
    // Noninteractive sessions cannot approve potentially destructive calls.
    if (!stdin.isTTY) return 'deny';
    if (call.fileAccess?.length) consoleFeature.warning(`Protected file access requested:\n\n${call.fileAccess.map(access => `${access.path}: ${access.reason}`).join('\n\n')}`);
    consoleFeature.write(`Tool permission: ${call.name} (${call.id})\n\n\`\`\`json\n${JSON.stringify(call.input, null, 2)}\n\`\`\``);
    const answer = await terminal.question(call.alwaysConfirm
      ? 'Deletion requires approval: [1] allow once, [3] deny (default): '
      : 'Allow [1] once, [2] always for this session, [3] deny (default): ');
    return parseGateDecision(answer);
  },
});
const agent = new Agent({
  model: MODEL,
  phases: process.env.PHASES !== '0',
  maxPhases: Number(process.env.MAX_PHASES ?? 10),
  phaseMaxSteps: Number(process.env.PHASE_MAX_STEPS ?? 12),
  phaseMaxTokens: Number(process.env.PHASE_MAX_TOKENS ?? 300_000),
  maxSteps: Number(process.env.MAX_STEPS ?? 25),
  maxTaskTokens: Number(process.env.MAX_TOKENS ?? 300_000),
  features: [createContextFeature({
    strategy: parseContextStrategy(process.env.CONTEXT_STRATEGY),
    compactAt: Number(process.env.COMPACT_AT ?? 90_000),
    maxResult: Number(process.env.MAX_RESULT ?? 12_000),
  }), guardRails, consoleFeature],
});
consoleFeature.write(`Local agent: ${MODEL}. Type /exit to quit.`);
try {
  while (true) {
    let ask: string;
    try {
      ask = (await terminal.question('\nyou> ')).trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ERR_USE_AFTER_CLOSE') break;
      throw error;
    }
    if (ask === '/exit') break;
    if (!ask) continue;
    try {
      await agent.runAgent(ask);
    } catch (error) {
      consoleFeature.error(error instanceof Error ? error.message : String(error));
    }
  }
} finally {
  terminal.close();
}
