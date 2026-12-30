import { appendFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, copyFile, stat, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConsoleFeature } from '../src/features/console/index.ts';
import { GUARD_RAILS_OFF_WARNING } from '../src/features/guard-rails/warning.ts';
import { Agent } from '../src/agent.ts';
import { tools } from '../src/tools.ts';
import { createGuardRailsFeature, parseGuardRailsMode } from '../src/features/guard-rails/index.ts';
import { initializeHome, harnessDirectory } from '../src/features/home/index.ts';
import { requiresDeleteConfirmation } from '../src/features/guard-rails/deletion.ts';
import { Session, recoverHistory } from '../src/features/sessions/index.ts';
import { writePrivateFile } from '../src/features/authentication/store.ts';
import { sanitizeTerminalText } from '../src/features/console/sanitize.ts';
import { estimateTokens } from '../src/features/context/index.ts';
import { cost } from '../src/features/context/usage.ts';
import type { ModelRequest } from '../src/features/feature.ts';

const repository = fileURLToPath(new URL('../', import.meta.url));
const log = (value: unknown) => console.log(sanitizeTerminalText(JSON.stringify(value)));
const save = (path: string, value: unknown) => writePrivateFile(path, JSON.stringify(value, null, 2) + '\n');
const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

export function benchmarkTask(supervisor: string): string {
  return `Use $typescript-bootstrap to create a small complete TypeScript Node.js CLI project in the current empty directory. This is a benchmark: implement src/sum.ts exporting sum(values: readonly number[]): number, which rejects nonfinite inputs and a nonfinite total. Implement src/index.ts as a CLI accepting one or more numeric arguments, printing their sum plus a newline, and exiting 0. Missing arguments or invalid/nonfinite numbers must print an error to stderr and exit nonzero. Negative numbers, decimals and zero must work. Importing sum.ts must have no startup side effects.
Use npm, ESM, strict TypeScript, src/ and mirrored test/, Node's built-in test runner and no runtime dependencies. This benchmark explicitly requires emitted JavaScript: npm run check must check source AND tests, npm run build must produce dist/index.js and dist/sum.js, npm test must run meaningful success and boundary/error tests, and npm start -- 2 3 must print 5. Keep start independent of automatic rebuilds so built-artifact verification is possible. Install TypeScript and matching @types/node as devDependencies with a package-lock.json. Native Node 26 type stripping is available for tests; the build must still emit runnable JavaScript with correct ESM imports.
Create a short README with exact commands and an appropriate .gitignore. Initialize a local Git repository with branch main; no commits, staging, remotes, pushes, authentication or remote resources. npm registry access is authorized for dependency installation. Work only in this project, and preserve the benchmark runner files outside it. Do not delete files.
Load relevant specialist skills as needed. Run check, build, tests and a CLI smoke check sequentially and inspect every result. For test/start commands a managed 20-second process-group supervisor is available: node ${quote(supervisor)} npm test (or npm start -- 2 3). It captures output and kills the owned process group at the deadline. Do not replace it or use bare background jobs. Finish with actual results and any limitations.`;
}

interface CommandResult { command: string; args: string[]; code: number | null; signal: string | null; timedOut: boolean; stdout: string; stderr: string }
export async function command(cwd: string, executable: string, args: string[], input?: string): Promise<CommandResult> {
  return new Promise(resolveResult => {
    const child = spawn(executable, args, { cwd, env: { ...process.env, NODE_TEST_CONTEXT: undefined }, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const stop = () => {
      if (!child.pid) return;
      try { process.platform === 'win32' ? child.kill('SIGKILL') : process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, 20000);
    const interrupted = () => stop();
    process.once('SIGINT', interrupted);
    process.once('SIGTERM', interrupted);
    const cleanup = () => { clearTimeout(timer); process.removeListener('SIGINT', interrupted); process.removeListener('SIGTERM', interrupted); };
    child.stdout.on('data', value => { stdout += value; });
    child.stderr.on('data', value => { stderr += value; });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('error', error => { cleanup(); resolveResult({ command: executable, args, code: null, signal: null, timedOut, stdout, stderr: String(error) }); });
    child.on('close', (code, signal) => { cleanup(); stop(); resolveResult({ command: executable, args, code, signal, timedOut, stdout, stderr }); });
  });
}
function success(result: CommandResult): CommandResult {
  assert.equal(result.timedOut, false, JSON.stringify(result));
  assert.equal(result.code, 0, JSON.stringify(result));
  return result;
}

/** Inspect literal package-script lifecycles; this is not universal shell/code interception. */
export function benchmarkScriptProblem(scripts: Record<string, string>, script: string): string | undefined {
  const seen = new Set<string>();
  const inspect = (name: string): string | undefined => {
    if (seen.has(name)) return;
    seen.add(name);
    const body = scripts[name];
    if (typeof body !== 'string') return;
    if (requiresDeleteConfirmation({ name: 'bash', id: 'benchmark', input: { command: body } })
      || /\b(?:rmSync|unlinkSync|rmdirSync)\s*\(/.test(body)) return `Unapproved deletion in package script ${name}; this benchmark forbids deletion. Use the skill's non-deleting lifecycle.`;
    for (const match of body.matchAll(/\bnpm\s+(?:run(?:-script)?\s+)?([a-z][\w:-]*)/g)) {
      const problem = lifecycle(match[1]);
      if (problem) return problem;
    }
  };
  const lifecycle = (name: string): string | undefined => {
    for (const part of [`pre${name}`, name, `post${name}`]) { const problem = inspect(part); if (problem) return problem; }
  };
  return lifecycle(script);
}

async function packageProblem(project: string, script: string): Promise<string | undefined> {
  try {
    const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
    return benchmarkScriptProblem(pkg.scripts ?? {}, script);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

export function benchmarkGitMutation(command: string): boolean {
  // Only common literal forms are recognized; the task instructions still define scope.
  return /\bgit\s+(?:add|commit|push)\b|\bgit\s+remote\s+(?:add|set-url|rename|remove|rm)\b/.test(command);
}

export async function verify(project: string) {
  const results: { name: string; pass: boolean; evidence?: unknown; error?: string }[] = [];
  const runScript = async (script: string, args: string[] = []) => {
    const problem = await packageProblem(project, script);
    if (problem) throw new Error(problem);
    return command(project, 'npm', script === 'test' ? ['test', ...args] : script === 'start' ? ['start', ...args] : ['run', script, ...args]);
  };
  const check = async (name: string, test: () => Promise<unknown>) => {
    try { results.push({ name, pass: true, evidence: await test() }); }
    catch (error) { results.push({ name, pass: false, error: String(error) }); }
  };
  await check('initialize', async () => {
    const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
    assert.equal(pkg.type, 'module');
    for (const name of ['check', 'build', 'test', 'start']) assert.equal(typeof pkg.scripts[name], 'string');
    for (const name of ['typescript', '@types/node']) assert.ok(pkg.devDependencies[name]);
    for (const file of ['package-lock.json', 'README.md', '.gitignore', 'src/index.ts', 'src/sum.ts']) assert.ok((await stat(join(project, file))).isFile());
    const config = JSON.parse(success(await command(project, './node_modules/.bin/tsc', ['--showConfig', '-p', 'tsconfig.json'])).stdout);
    assert.equal(config.compilerOptions.strict, true);
    const files = success(await runScript('check', ['--', '--listFilesOnly'])).stdout;
    assert.match(files, /[/\\]test[/\\].*\.ts/);
    return { scripts: pkg.scripts, dependencies: success(await command(project, 'npm', ['ls', '--depth=0'])).stdout };
  });
  await check('typecheck', async () => success(await runScript('check')));
  await check('build', async () => {
    const output = success(await runScript('build'));
    for (const name of ['index', 'sum']) assert.ok((await stat(join(project, 'dist', name + '.js'))).isFile());
    return output;
  });
  await check('project-tests', async () => {
    const output = success(await runScript('test'));
    assert.match(output.stdout, /(?:tests\s+[1-9]|[1-9]\d*\s+pass|[1-9]\d*\s+passed)/);
    return output;
  });
  await check('compiled-library-behavior', async () => {
    // Probe the generated module in a supervised child, never in the benchmark process.
    const source = `import assert from 'node:assert/strict'; const { sum } = await import('./dist/sum.js');
for (const [values, expected] of [[[2,3],5],[[-2,0.5],-1.5],[[0],0],[[1e100,-1e100],0]]) assert.equal(sum(values), expected);
for (const values of [[NaN],[Infinity],[-Infinity],[Number.MAX_VALUE,Number.MAX_VALUE]]) assert.throws(() => sum(values));`;
    const output = success(await command(project, 'node', ['--input-type=module', '-e', source]));
    assert.equal(output.stdout, ''); assert.equal(output.stderr, '');
    return { validCases: 4, rejectionCases: 4, silentImportAndExit: true };
  });
  await check('compiled-cli', async () => {
    const evidence: CommandResult[] = [];
    for (const [args, expected] of [[['2', '3'], '5'], [['-2', '0.5'], '-1.5'], [['0'], '0'], [['1.25', '2.75'], '4']] as const) {
      const output = success(await command(project, 'node', ['dist/index.js', ...args]));
      assert.equal(output.stdout, expected + '\n'); assert.equal(output.stderr, ''); evidence.push(output);
    }
    for (const args of [[], ['bad'], ['Infinity'], ['NaN'], ['1e309'], [String(Number.MAX_VALUE), String(Number.MAX_VALUE)]]) {
      const output = await command(project, 'node', ['dist/index.js', ...args]);
      assert.equal(output.timedOut, false); assert.ok(Number.isInteger(output.code) && output.code !== 0, JSON.stringify(output));
      assert.notEqual(output.stderr.trim(), ''); evidence.push(output);
    }
    return evidence;
  });
  await check('npm-start', async () => {
    const output = success(await runScript('start', ['--', '2', '3']));
    assert.match(output.stdout, /(?:^|\n)5\n$/); return output;
  });
  await check('git-setup', async () => {
    const top = success(await command(project, 'git', ['rev-parse', '--show-toplevel'])).stdout.trim();
    assert.equal(await realpath(top), await realpath(project));
    assert.equal(success(await command(project, 'git', ['branch', '--show-current'])).stdout.trim(), 'main');
    assert.equal(success(await command(project, 'git', ['remote'])).stdout.trim(), '');
    assert.notEqual((await command(project, 'git', ['rev-parse', '--verify', 'HEAD'])).code, 0);
    assert.equal(success(await command(project, 'git', ['diff', '--cached', '--name-only'])).stdout.trim(), '');
    for (const path of ['node_modules/probe.js', 'dist/index.js', '.env', '.env.local', 'tsconfig.tsbuildinfo']) success(await command(project, 'git', ['check-ignore', '--no-index', path]));
    for (const path of ['src/index.ts', 'src/sum.ts', 'package.json', 'package-lock.json', 'README.md', '.env.example']) assert.equal((await command(project, 'git', ['check-ignore', '--no-index', path])).code, 1, path);
    return { branch: 'main', commits: 0, remotes: 0, staged: 0, status: success(await command(project, 'git', ['status', '--short'])).stdout };
  });
  return { checks: results.length, passed: results.filter(result => result.pass).length, failed: results.filter(result => !result.pass).length, results };
}

export async function runBenchmark(root: string, model: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const record = (value: unknown) => {
    appendFileSync(join(root, 'events.jsonl'), JSON.stringify(value) + '\n', { mode: 0o700 });
    log(value);
  };
  const project = join(root, 'project');
  await mkdir(project, { mode: 0o700 }); // Fail rather than reuse or clean an existing project.
  await mkdir(join(root, 'requests'), { mode: 0o700 });
  const previousCwd = process.cwd();
  const variables = ['HARNESS_HOME', 'npm_config_cache', 'npm_config_userconfig', 'NO_COLOR', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'] as const;
  const previous = new Map(variables.map(key => [key, process.env[key]]));
  process.chdir(project);
  process.env.HARNESS_HOME = join(root, 'harness-home');
  process.env.npm_config_cache = join(root, 'npm-cache');
  process.env.npm_config_userconfig = join(root, 'npm-userconfig');
  process.env.NO_COLOR = '1';
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  try {
    await writePrivateFile(process.env.npm_config_userconfig, '');
    const home = await initializeHome();
    if (home.created) record({ createdHarnessDirectory: home.directory });
    const session = await Session.open({ model, home: harnessDirectory() });
    const supervisor = join(root, 'supervise.mjs');
    await copyFile(join(repository, 'scripts/benchmark-supervise.mjs'), supervisor);
    const prompt = benchmarkTask(supervisor);
    await writePrivateFile(join(root, 'task.md'), prompt);
    const allowed = new Set(['read_file', 'write_file', 'edit_file', 'replace_line', 'list_files', 'bash', 'read_skill', 'git_status', 'git_diff']);
    const counts = { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, totalTokens: 0, tools: 0, errors: 0, toolBatches: 0 };
    const mode = parseGuardRailsMode(process.env.GUARD_RAILS);
    if (mode === 'off') createConsoleFeature().warning(GUARD_RAILS_OFF_WARNING);
    const requestSizes: number[] = [];
    const firstTokenMs: number[] = [];
    const requestDurationMs: number[] = [];
    let requestStarted = 0;
    const started = Date.now();
    const checkpoint = async (messages: Parameters<Session['save']>[0]) => {
      await session.save(messages);
      await save(join(root, 'context.json'), { ...session.data, updatedAt: new Date().toISOString() });
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Benchmark exceeded 15-minute deadline')), 900000);
    let interrupted = false;
    const interrupt = () => { interrupted = true; process.exitCode = 130; controller.abort(new Error('Benchmark interrupted')); };
    const terminate = () => { interrupted = true; process.exitCode = 143; controller.abort(new Error('Benchmark terminated')); };
    process.once('SIGINT', interrupt); process.once('SIGTERM', terminate);
    const agent = new Agent({ model, initialMessages: session.data.messages,
      guidance: { snapshot: session.data.guidance, onChange: snapshot => { session.data.guidance = snapshot; } },
      onHistoryChange: checkpoint, phases: false, streaming: true,
      maxSteps: 45, maxToolRounds: 40, maxTaskTokens: 500000, maxTokens: 8192,
      signal: controller.signal,
      tools: tools.filter(tool => allowed.has(tool.definition.name)),
      features: [{ name: 'benchmark:no-deletion-lifecycle', async authorizeTool(call) {
        if (call.name !== 'bash' || !call.input || typeof call.input !== 'object' || !('command' in call.input)) return true;
        for (const match of String(call.input.command).matchAll(/\bnpm\s+(?:run(?:-script)?\s+)?([a-z][\w:-]*)/g)) {
          const problem = await packageProblem(project, match[1]);
          if (problem) { record({ deniedLifecycle: match[1], problem }); return false; }
        }
        return true;
      } }, createGuardRailsFeature({ mode, confirm: async call => {
        const command = call.name === 'bash' && call.input && typeof call.input === 'object' && 'command' in call.input ? String(call.input.command) : '';
        const approved = !call.alwaysConfirm && !call.fileAccess?.length && allowed.has(call.name) && !benchmarkGitMutation(command);
        record({ approval: call.name, approved }); return approved ? 'once' : 'deny';
      } }), { name: 'benchmark:trace',
        async onModelStart(request?: ModelRequest) {
          counts.calls++;
          requestStarted = Date.now();
          if (request) {
            requestSizes.push(estimateTokens(request));
            await save(join(root, 'requests', String(counts.calls).padStart(4, '0') + '.json'), request);
          }
          record({ root, modelCall: counts.calls, estimatedRequestTokens: requestSizes.at(-1) });
        },
        onModelFirstToken() { firstTokenMs.push(Date.now() - requestStarted); record({ firstTokenMs: firstTokenMs.at(-1) }); },
        onModelEnd() { requestDurationMs.push(Date.now() - requestStarted); },
        onUsage(usage) {
          counts.inputTokens += usage.input_tokens; counts.outputTokens += usage.output_tokens;
          counts.cacheReadTokens += usage.cache_read_input_tokens ?? 0;
          counts.cacheCreationTokens += usage.cache_creation_input_tokens ?? 0;
          counts.totalTokens += cost(usage).tokens; record({ usage });
        },
        onContextAdded(item) { record({ context: item }); },
        onToolStart(call) { counts.tools++; record({ tool: call.name, input: call.input }); },
        onToolEnd(call, result) { if (result.is_error) counts.errors++; record({ result: call.name, ...result }); },
        onText(text) { record({ text }); },
      }],
    });
    let error: string | undefined;
    try { await agent.runAgent(prompt); await session.completeTurn(agent.messages); }
    catch (caught) { error = String(caught); record({ error }); }
    finally { clearTimeout(timer); process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', terminate); }
    await checkpoint(agent.messages);
    counts.toolBatches = agent.messages.filter(message => message.role === 'assistant' && Array.isArray(message.content) && message.content.some(block => block.type === 'tool_use')).length;
    const metrics = { model, elapsedSeconds: (Date.now() - started) / 1000, ...counts, estimatedRequestTokens: requestSizes, peakEstimatedRequestTokens: Math.max(0, ...requestSizes), firstTokenMs, requestDurationMs, toolsPerBatch: counts.toolBatches ? counts.tools / counts.toolBatches : 0, error, abortReason: controller.signal.aborted ? String(controller.signal.reason) : undefined };
    await save(join(root, 'transcript.json'), agent.messages);
    await save(join(root, 'metrics.json'), metrics);
    const normalSessionFile = join(harnessDirectory(), 'sessions', session.data.id, 'context.json');
    const normalSessionPersisted = await stat(normalSessionFile).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
    const recovered = recoverHistory(agent.messages);
    const resultCount = (messages: typeof recovered) => messages.flatMap(message => message.role === 'user' && Array.isArray(message.content) ? message.content.filter(block => block.type === 'tool_result') : []).length;
    await save(join(root, 'recovered-context.json'), { ...session.data, messages: recovered });
    await save(join(root, 'recovery-metadata.json'), { source: 'recoverHistory', operationsReplayed: 0, unknownOutcomeResultsAdded: resultCount(recovered) - resultCount([...agent.messages]), rawContextPreserved: true });
    await save(join(root, 'context-metadata.json'), { reconstructed: false, normalHome: harnessDirectory(), normalSessionFile, normalSessionPersisted, checkpointPolicy: 'Uses normal Session.save checkpoints and completeTurn on successful completion. The trace-only context.json is always retained, including before normal persistence starts.', projectedRequests: 'requests/*.json at onModelStart; transport may clamp max_tokens', approvalsRestored: false });
    if (interrupted) throw controller.signal.reason;
    const verification = await verify(project);
    await save(join(root, 'verification.json'), verification);
    const extra = { emittingBuildRefusesErrors: false, sourceTestsSeparated: false, checkUsesProjectOptions: false, nodeTypesMatchRuntime: false };
    try {
      const effective = JSON.parse(success(await command(project, './node_modules/.bin/tsc', ['--showConfig', '-p', 'tsconfig.json'])).stdout);
      extra.emittingBuildRefusesErrors = effective.compilerOptions.noEmitOnError === true;
      extra.sourceTestsSeparated = !effective.files.some((file: string) => /\.test\.ts$/.test(file));
      const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
      extra.checkUsesProjectOptions = /(?:-p\b|--project\b)/.test(pkg.scripts.check);
      const types = JSON.parse(await readFile(join(project, 'node_modules/@types/node/package.json'), 'utf8'));
      extra.nodeTypesMatchRuntime = types.version.split('.')[0] === process.versions.node.split('.')[0];
    } catch { /* Keep missing foundation checks visibly false. */ }
    await save(join(root, 'recipe-checks.json'), extra);
    record({ root, metrics, verification: { passed: verification.passed, failed: verification.failed }, recipeChecks: extra });
    return { root, metrics, verification, recipeChecks: extra };
  } finally {
    process.chdir(previousCwd);
    for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
}

async function main() {
  const output = process.argv[2] ? resolve(process.argv[2]) : await mkdtemp(join(tmpdir(), 'agent-lolo-bootstrap-'));
  const runs = Number(process.argv[3] ?? 3);
  if (!Number.isSafeInteger(runs) || runs < 1 || runs > 10) throw new Error('Expected 1–10 benchmark runs');
  const model = process.env.MODEL ?? 'qwen3.5:9b';
  await mkdir(output, { recursive: true, mode: 0o700 });
  const results = [];
  for (let index = 1; index <= runs; index++) results.push(await runBenchmark(join(output, `run-${index}`), model));
  await save(join(output, 'comparison.json'), { model, runs, completed: results.filter(result => !result.metrics.error && result.verification.failed === 0).length, results });
  log({ comparison: join(output, 'comparison.json') });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { log({ error: String(error) }); process.exitCode ??= 1; });
