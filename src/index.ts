import { loadConfiguration } from './features/home/config.ts';
import { inputAction } from './features/terminal-input/index.ts';
import type { Key } from 'node:readline';
import { createThinkingFeature } from './features/thinking/index.ts';
import { formatSession } from './features/sessions/presentation.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { sessionPrompt, pickSession } from './features/sessions/picker.ts';
import { cliOptions, HELP } from './features/sessions/cli.ts';
import { Session, listSessions, recoverHistory, cleanSessions } from './features/sessions/index.ts';
import { initializeHome } from './features/home/index.ts';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { Agent } from './agent.ts';
import { verifyOllama } from './features/ollama/index.ts';
import { GUARD_RAILS_OFF_WARNING } from './features/guard-rails/warning.ts';
import { createContextFeature, parseContextStrategy } from './features/context/index.ts';
import { createConsoleFeature } from './features/console/index.ts';
import { ToolPolicy } from './features/guard-rails/tool-policy.ts';
import { createGuardRailsFeature, parseGuardRailsMode, parseGateDecision } from './features/guard-rails/index.ts';

let options: ReturnType<typeof cliOptions>;
try { options = cliOptions(); }
catch (error) {
  createConsoleFeature().error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
if (options.help) { stdout.write(HELP); process.exit(0); }
const home = await initializeHome();
process.env.HARNESS_HOME = home.directory;
const configuration = await loadConfiguration(home.directory);
const configuredModel = process.env.MODEL ?? 'qwen3.5:9b';
const MODEL = options.model ?? configuredModel;
const GUARD_RAILS = parseGuardRailsMode(options['guard-rails'] ?? process.env.GUARD_RAILS);
// In-memory environment only: nested helpers inherit the effective run configuration.
if (options.model !== undefined) process.env.MODEL = MODEL;
if (options['guard-rails'] !== undefined) process.env.GUARD_RAILS = GUARD_RAILS;
const consoleFeature = createConsoleFeature({ verbose: options.verbose ? Math.min(2, options.verbose.length) : Number(process.env.VERBOSE ?? 0) });
for (const path of configuration.loaded) consoleFeature.write(`Loaded configuration: ${path}`);
consoleFeature.write(`Create or edit ${configuration.project} for your own project settings if needed.`);
if (home.created) consoleFeature.write(`Created harness directory: ${home.directory}`);
if (options.clean) {
  const count = await cleanSessions(async count => {
    if (!stdin.isTTY) { consoleFeature.error('Session deletion requires an interactive confirmation.'); return false; }
    const confirmation = createInterface({ input: stdin, output: stdout });
    try { return (await confirmation.question(`Delete all ${count} saved sessions? Type DELETE to confirm (anything else cancels): `)).trim() === 'DELETE'; }
    finally { confirmation.close(); }
  });
  consoleFeature.write(count ? `Deleted ${count} sessions.` : 'No sessions deleted.');
  process.exit(0);
}
if (options.list) {
  const sessions = await listSessions();
  consoleFeature.write(sessions.length ? sessions.map(session => `- ${formatSession(session)}`).join('\n\n') : 'No saved sessions.');
  process.exit(0);
}
if (GUARD_RAILS === 'off') consoleFeature.warning(GUARD_RAILS_OFF_WARNING);
try { await verifyOllama(process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434', MODEL); }
catch (error) { consoleFeature.error(error instanceof Error ? error.message : String(error)); process.exit(1); }
let session = await Session.open({ id: options.session, model: configuredModel });
const initialMessages = recoverHistory(session.data.messages);
await session.save(initialMessages);
if (options.session) consoleFeature.write(`Session: ${session.data.id} (resumed)`);
if (options.session && session.data.cwd !== process.cwd()) consoleFeature.warning(`Session originated in ${session.data.cwd}. Tools now operate in ${process.cwd()}.`);
const policy = await ToolPolicy.open();
const originalRaw = Boolean(stdin.isRaw);
const terminal = createInterface({ input: stdin, output: stdout });
const shutdown = new AbortController();
const stop = (code: number) => {
  if (shutdown.signal.aborted) return;
  process.exitCode = code;
  shutdown.abort(new DOMException('Interrupted', 'AbortError'));
  terminal.close();
};
const interrupt = () => stop(130);
const terminate = () => stop(143);
const interruptKey = (text: string, key: Key) => {
  if (inputAction(key?.sequence ?? text) === 'interrupt') interrupt();
};
stdin.prependListener('keypress', interruptKey);
terminal.on('SIGINT', interrupt);
process.on('SIGINT', interrupt);
process.on('SIGTERM', terminate);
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
      : 'Allow [1] once, [2] always for this session, [3] deny (default): ', { signal: shutdown.signal });
    return parseGateDecision(answer);
  },
});
const makeAgent = (initialMessages: readonly Anthropic.MessageParam[]) => new Agent({
  initialMessages,
  signal: shutdown.signal,
  streaming: options.streaming ?? false,
  onHistoryChange: messages => session.save(messages),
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
  }), guardRails, consoleFeature, ...(options.streaming ? [createThinkingFeature()] : [])],
});
let agent = makeAgent(initialMessages);
consoleFeature.write(`Local agent: ${MODEL}. Type /exit or press Ctrl+D / Ctrl+C to quit. Shift+Enter: newline. Option+L: sessions.`);
try {
  while (!shutdown.signal.aborted) {
    let ask: string;
    try {
      const prompt = await sessionPrompt(terminal, stdin, async () => pickSession(await listSessions(), stdin, stdout, { signal: shutdown.signal, onInterrupt: interrupt }), shutdown.signal);
      if (prompt.exit) { if (prompt.interrupted) interrupt(); break; }
      if (prompt.session) {
        session = await Session.open({ id: prompt.session, model: configuredModel });
        const history = recoverHistory(session.data.messages);
        await session.save(history);
        agent = makeAgent(history);
        consoleFeature.write(`Session: ${session.data.id} (resumed)`);
        if (session.data.cwd !== process.cwd()) consoleFeature.warning(`Session originated in ${session.data.cwd}. Tools now operate in ${process.cwd()}.`);
        continue;
      }
      ask = (prompt.line ?? '').trim();
    } catch (error) {
      if (shutdown.signal.aborted || (error as NodeJS.ErrnoException).code === 'ERR_USE_AFTER_CLOSE') break;
      consoleFeature.error(error instanceof Error ? error.message : String(error));
      continue;
    }
    if (ask === '/exit') break;
    if (!ask) continue;
    try {
      await agent.runAgent(ask);
      await session.completeTurn(agent.messages);
    } catch (error) {
      if (shutdown.signal.aborted) break;
      consoleFeature.error(error instanceof Error ? error.message : String(error));
    }
  }
} finally {
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', terminate);
  stdin.removeListener('keypress', interruptKey);
  terminal.removeListener('SIGINT', interrupt);
  terminal.close();
  if (stdin.isTTY) stdin.setRawMode(originalRaw);
  stdin.pause();
  if (shutdown.signal.aborted) stdin.destroy();
}
