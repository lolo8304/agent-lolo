import { preloadOllama } from './features/ollama/preload.ts';
import ansiEscapes from 'ansi-escapes';
import { createOllamaDiagnostics } from './features/ollama/diagnostics.ts';
import { pickModel, saveDefaultModel } from './features/models/index.ts';
import { loadConfiguration } from './features/home/config.ts';
import { inputAction, promptKeyboard } from './features/terminal-input/index.ts';
import type { Key } from 'node:readline';
import { createThinkingFeature } from './features/thinking/index.ts';
import { formatSession } from './features/sessions/presentation.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { sessionPrompt, pickSession } from './features/sessions/picker.ts';
import { cliOptions, HELP } from './features/sessions/cli.ts';
import { Session, listSessions, recoverHistory, cleanSessions, deleteSession } from './features/sessions/index.ts';
import { initializeHome } from './features/home/index.ts';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { Agent } from './agent.ts';
import { verifyOllama, listOllamaModels } from './features/ollama/index.ts';
import { GUARD_RAILS_OFF_WARNING } from './features/guard-rails/warning.ts';
import { SUMMARY_TOKENS, createContextFeature, parseContextStrategy } from './features/context/index.ts';
import { createConsoleFeature } from './features/console/index.ts';
import { ToolPolicy } from './features/guard-rails/tool-policy.ts';
import { createGuardRailsFeature, parseGuardRailsMode, parseGateDecision } from './features/guard-rails/index.ts';
import { shellRuntime } from './features/isolation/index.ts';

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
let configuredModel = process.env.MODEL ?? 'qwen3.5:9b';
let MODEL = options.model ?? configuredModel;
const GUARD_RAILS = parseGuardRailsMode(options['guard-rails'] ?? process.env.GUARD_RAILS);
// In-memory environment only: nested helpers inherit the effective run configuration.
if (options.model !== undefined) process.env.MODEL = MODEL;
if (options['guard-rails'] !== undefined) process.env.GUARD_RAILS = GUARD_RAILS;
let verbosity = options.verbose ? Math.min(2, options.verbose.length) : Math.min(2, Math.max(0, Math.trunc(Number(process.env.VERBOSE) || 0)));
const consoleFeature = createConsoleFeature({ verbose: () => verbosity });
let shellConfiguration: ReturnType<typeof shellRuntime>;
try { shellConfiguration = shellRuntime(); }
catch (error) { consoleFeature.error(error instanceof Error ? error.message : String(error)); process.exit(1); }
consoleFeature.write(`Shell execution: ${shellConfiguration.runtime}${shellConfiguration.image ? ` (image: ${shellConfiguration.image}; experimental container isolation)` : ' (host)'}.`);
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
let activeKeyboard: (() => Promise<void>) | undefined;
const stopActiveKeyboard = async () => {
  const cleanup = activeKeyboard;
  activeKeyboard = undefined;
  await cleanup?.();
};
const startActiveKeyboard = async () => {
  if (!stdin.isTTY || shutdown.signal.aborted) return;
  activeKeyboard = await promptKeyboard(stdin, (_data, action) => {
    if (action === 'interrupt') interrupt();
    if (action === 'verbosity') {
      verbosity = (verbosity + 1) % 3;
      consoleFeature.write(`verbosity> ${verbosity}`);
    }
    // An active turn accepts shortcuts only; never queue text for a later prompt.
    return true;
  });
};
const guardRails = createGuardRailsFeature({
  mode: GUARD_RAILS,
  policy,
  async confirm(call) {
    // Noninteractive sessions cannot approve potentially destructive calls.
    if (!stdin.isTTY) return 'deny';
    await stopActiveKeyboard();
    try {
      if (call.fileAccess?.length) consoleFeature.warning(`Protected file access requested:\n\n${call.fileAccess.map(access => `${access.path}: ${access.reason}`).join('\n\n')}`);
      if (call.name === 'bash') {
        const shell = shellRuntime();
        consoleFeature.write(`Shell execution: ${shell.runtime}${shell.image ? ` (image: ${shell.image}; experimental container isolation)` : ' (host)'}.`);
      }
      consoleFeature.write(`Tool permission: ${call.name} (${call.id})\nCategory: ${call.permission ?? 'unspecified'}\nAgent working directory: ${process.cwd()}\n\n\`\`\`json\n${JSON.stringify(call.input, null, 2)}\n\`\`\``);
      const answer = await terminal.question(call.alwaysConfirm
        ? 'Deletion requires approval: [1] allow once, [3] deny (default): '
        : 'Allow [1] once, [2] always for this exact call this session, [3] deny this exact call this session (default): ', { signal: shutdown.signal });
      return parseGateDecision(answer);
    } finally { await startActiveKeyboard(); }
  },
});
let preloadModel: string | undefined;
let preloadRequest: Promise<void> | undefined;
let preloadController: AbortController | undefined;
let preloading = false;
let preloadFailure: unknown;
const beginPreload = (model: string): Promise<void> => {
  if (preloadModel === model && preloadRequest) return preloadRequest;
  preloadController?.abort();
  const controller = preloadController = new AbortController();
  preloadModel = model;
  preloading = true;
  if (verbosity >= 1) consoleFeature.write(`preload> Loading ${model} in the background (keep_alive=-1).`);
  const request = preloadRequest = preloadOllama(process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434', model, fetch, AbortSignal.any([shutdown.signal, controller.signal]));
  void request.then(() => {
    if (preloadController === controller) preloading = false;
  }, error => {
    if (controller.signal.aborted || shutdown.signal.aborted || preloadController !== controller) return;
    preloading = false;
    preloadFailure = error;
    stop(1);
  });
  return request;
};
const diagnostics = createOllamaDiagnostics({
  baseURL: process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434',
  verbosity: () => verbosity,
  preloadPending: model => model === preloadModel && preloading,
  streaming: options.streaming ?? false,
  write: message => {
    if (stdout.isTTY) stdout.write(ansiEscapes.cursorTo(0) + ansiEscapes.eraseLine);
    consoleFeature.write(message);
  },
  signal: shutdown.signal,
});
const makeAgent = (initialMessages: readonly Anthropic.MessageParam[]) => new Agent({
  initialMessages,
  ready: beginPreload(MODEL),
  signal: shutdown.signal,
  streaming: options.streaming ?? false,
  guidance: { snapshot: session.data.guidance, onChange: snapshot => { session.data.guidance = snapshot; } },
  onHistoryChange: messages => session.save(messages),
  model: MODEL,
  phases: process.env.PHASES !== '0',
  maxPhases: Number(process.env.MAX_PHASES ?? 10),
  phaseMaxSteps: Number(process.env.PHASE_MAX_STEPS ?? 12),
  phaseMaxTokens: Number(process.env.PHASE_MAX_TOKENS ?? 300_000),
  maxSteps: Number(process.env.MAX_STEPS ?? 25),
  maxToolRounds: Number(process.env.MAX_TOOL_ROUNDS ?? 10),
  maxTaskTokens: Number(process.env.MAX_TOKENS ?? 300_000),
  features: [createContextFeature({
    strategy: parseContextStrategy(process.env.CONTEXT_STRATEGY),
    compactAt: Number(process.env.COMPACT_AT ?? 90_000),
    summaryTokens: Number(process.env.SUMMARY_TOKENS ?? SUMMARY_TOKENS),
    maxResult: Number(process.env.MAX_RESULT ?? 12_000),
  }), guardRails, consoleFeature, diagnostics, ...(options.streaming ? [createThinkingFeature()] : [])],
});
let agent = makeAgent(initialMessages);
consoleFeature.write(`Local agent: ${MODEL}. Type /exit or press Ctrl+D / Ctrl+C to quit. Shift+Enter: newline. Option+L: sessions. Option+M / Ctrl+M: models. Option+V: verbosity.`);
const chooseModel = async () => {
  try {
    const baseURL = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434';
    const models = await listOllamaModels(baseURL, fetch, shutdown.signal);
    if (!models.length) { consoleFeature.error('No local models are installed in Ollama.'); return; }
    const selected = await pickModel(models, MODEL, stdin, stdout, { signal: shutdown.signal, onInterrupt: interrupt });
    if (!selected || shutdown.signal.aborted) return;
    await verifyOllama(baseURL, selected, fetch, shutdown.signal);
    const path = await saveDefaultModel(selected, home.directory);
    const history = agent.messages;
    MODEL = selected;
    configuredModel = selected;
    process.env.MODEL = selected;
    session.data.model = selected;
    await session.save(history);
    agent = makeAgent(history);
    consoleFeature.write(`Model: ${selected}. Saved default to ${path}. Environment/project MODEL overrides still take precedence on future starts.`);
  } catch (error) {
    if (!shutdown.signal.aborted) consoleFeature.error(error instanceof Error ? error.message : String(error));
  }
};
try {
  while (!shutdown.signal.aborted) {
    let ask: string;
    try {
      const prompt = await sessionPrompt(terminal, stdin, async () => pickSession(await listSessions(), stdin, stdout, {
        signal: shutdown.signal, onInterrupt: interrupt, currentId: session.data.id,
        onDelete: async id => {
          // Enter in the modal just granted fresh, one-time confirmation for this ID.
          const deleted = await deleteSession(id, async () => true);
          if (deleted && id === session.data.id) {
            session = await Session.open({ model: configuredModel });
            agent = makeAgent([]);
          }
          return deleted;
        },
      }), shutdown.signal, chooseModel, { get: () => verbosity, toggle: () => { verbosity = (verbosity + 1) % 3; } });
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
      if (prompt.expandedPaste && ask) consoleFeature.echoPrompt(ask);
    } catch (error) {
      if (shutdown.signal.aborted || (error as NodeJS.ErrnoException).code === 'ERR_USE_AFTER_CLOSE') break;
      consoleFeature.error(error instanceof Error ? error.message : String(error));
      continue;
    }
    if (ask === '/exit') break;
    if (!ask) continue;
    try {
      await startActiveKeyboard();
      try { await agent.runAgent(ask); }
      finally { await stopActiveKeyboard(); }
      await session.completeTurn(agent.messages);
    } catch (error) {
      if (shutdown.signal.aborted) break;
      consoleFeature.error(error instanceof Error ? error.message : String(error));
    }
  }
} finally {
  if (!shutdown.signal.aborted) shutdown.abort(new DOMException('Session closed', 'AbortError'));
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', terminate);
  stdin.removeListener('keypress', interruptKey);
  terminal.removeListener('SIGINT', interrupt);
  terminal.close();
  if (stdin.isTTY) stdin.setRawMode(originalRaw);
  stdin.pause();
  if (shutdown.signal.aborted) stdin.destroy();
  if (preloadFailure) consoleFeature.error(preloadFailure instanceof Error ? preloadFailure.message : String(preloadFailure));
}
