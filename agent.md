# agent-lolo architecture and design

The repository is `https://github.com/lolo8304/agent-lolo.git`. The npm package and installed CLI are named `agent-lolo`; the executable entry point is `bin/agent-lolo.js`.

## Runtime and configuration

The application runs TypeScript directly on Node.js 26 using native type stripping. TypeScript syntax must remain compatible with `erasableSyntaxOnly`; `tsc --noEmit` checks types without a build step. The project uses ES modules.

`src/index.ts` is the terminal entry point. It creates a promise-based readline interface and an `Agent` from `src/agent.ts`, which configures the Anthropic SDK for Ollama's local Anthropic-compatible endpoint. `MODEL` reads `process.env.MODEL` and defaults to `qwen3.5:9b`. `OLLAMA_BASE_URL` defaults to `http://localhost:11434`. Ollama owns loading model weights from its model directory. The SDK uses a placeholder key, a ten-minute request timeout (configurable with `MODEL_TIMEOUT_MS`), and no SDK-level automatic retries; the harness has narrowly scoped recovery for malformed tool output.

## Components

| Module | Responsibility |
| --- | --- |
| `src/index.ts` | Environment configuration, interactive terminal loop, confirmation prompts, feature wiring |
| `src/agent.ts` | Agent model configuration, SDK transport, tools and features composed around the harness |
| `src/harness.ts` | Conversation memory, model requests, tool rounds, execution order, failure recovery |
| `src/tools.ts` | Startup discovery, exported tool collection, generic tool dispatch and result formatting |
| `src/tools/command.ts` | `ToolCommand` interface and validated `defineTool` helper |
| `src/tools/factory.ts` | Discover command modules, register names, reject duplicates, find commands |
| `src/tools/*.command.ts` | One concrete tool command per module |
| `test/` | Tests mirroring the source directory structure |

## Request flow and memory

1. The terminal reads a user prompt and calls `AgentHarness.run`.
2. The harness appends a user message to its in-memory `messages` array.
3. It sends the entire conversation, system prompt, and tool definitions to the model.
4. It stores the full assistant response and emits text blocks through `onText`.
5. When tool calls are present, it executes every call sequentially through `runTool`.
6. It appends one user message containing all `tool_result` blocks, each matching the original `tool_use_id`, then requests the next response.
7. A response without tool calls completes the turn. The history remains available for subsequent prompts.

The model does not retain conversation state between requests. The harness owns memory; it is not persisted; the context feature can compact the request projection while retaining the full transcript. Concurrent turns on the same harness are rejected. Dependencies are injected through `createMessage`, allowing tests to control model responses without accessing Ollama.

## Failure diagnosis and tool batching

Transport states batch caps and collapses identical reads. Long tool turns compact using usage-calibrated thresholds. Failure tracking ignores display descriptions. See docs/readme-detailed.md.

The default system prompt encourages multiple known tool calls per response while the existing runner authorizes and executes each sequentially. Once observed results satisfy the requested work, it directs the model to answer in assistant text, avoiding redundant calculations and Bash calls used only to emit the answer; remaining requested work and verification can still use tools. Dependent decisions still wait for results. `src/features/progress/index.ts` adds a fixed diagnosis advisory after a repeated failing operation, including when edits occurred between failed checks. A successful retry clears that operation; a new manual turn or phase fork starts fresh. The bounded task-local tracker never promotes diagnostic contents into instructions, changes approvals/budgets, retries a tool, or mutates the retained transcript. Denials, exhausted budgets and uncertain execution outcomes do not generate retry advice.

## Runtime skill selection

`skills/skill-bash-task.md` coordinates sequential Bash orchestration, ripgrep searches and inline Python/JavaScript processing. Use `run_python`/`run_javascript` with stdin source, literal args, syntax validation and one supervised deadline instead of nested shell quoting. These execute tools retain approvals and host-account permissions; deletion-pattern checks are not universal interception. See [the script contracts](docs/script-runners.md).

`skills/skill-typescript-bootstrap.md` coordinates the specialist workflows for end-to-end Node.js/TypeScript setup, dependency installation, verification and authorized local Git initialization.

`src/features/skills/index.ts` supplies `createSkillsFeature`, installed by `Agent` unless `skills: false`, `SKILLS=0`, or an explicitly supplied `skills:markdown` feature replaces it. The seven bundled `skills/skill-typescript-*.md` workflows cover initialization, implementation, build/type checks, sequential CLI testing, running, testable design and Node.js/TypeScript .gitignore rules. The testable-design skill documents class separation, injected dependencies, deterministic tests and avoiding sleeps/intervals. `skills/skill-systematic-debugging.md` adds a self-contained root-cause workflow adapted from Codex's installed `superpowers:systematic-debugging` skill; no Codex calls or installation are required at runtime. `skills/skill-readme.md`, `skills/skill-git-workflow.md` and `skills/skill-github-pull-requests.md` add documentation, local Git/commit/push and GitHub PR/check/merge guidance. These are workflow documents, not new command implementations; GitHub operations must retain the existing isolated authentication, and missing authenticated capabilities must be reported. Global npm packaging includes this directory. Project `skills/skill-*.md` files override bundled files by case-insensitive name.

At each new manual user turn, the feature safely reads and validates the catalog. A compact catalog of names, descriptions, per-turn loaded status and optional trigger hints is projected into the latest manual user message. Successful loader calls mark that workflow loaded; explicit mentions start loaded, and new manual turns or phase forks start fresh. The model selects relevant workflows by calling the runtime-bound `read_skill({ name })` tool through normal sequential authorization, validation and result batching. Explicit `$<name>` or filename mentions automatically project full guidance. Trigger matches alone never load bodies; no separate classifier call is made.

Metadata requires `description:` and optionally comma-separated `triggers:` between `---` lines, followed by nonempty Markdown. Bounds remain 32 files, 32 KiB per UTF-8 file and 128 KiB total before overrides. Safe directory resolution and `openSafeFile` retain protected-target, symlink, Linux descriptor and hard-link checks. Invalid, oversized or denied files fail the turn clearly. Catalog discovery currently reads whole files locally to validate them, but only metadata and selected bodies enter model input.

The catalog and selected guidance are request projections before compaction; retained messages and checkpoints are untouched by projection. Normal `read_skill` calls and results remain in the complete transcript. The validated catalog is a per-turn snapshot; edits take effect on the next manual turn. Phase forks have independent catalogs, selections and loader tools. Skills grant no permissions and create no sessions. Disabling skills removes both the catalog and loader. See [skills.md](docs/skills.md#runtime-markdown-skills).

## Command pattern and factory

A `ToolCommand` contains an Anthropic tool `definition` and an asynchronous `run(input)` method. `defineTool` constructs a command from a name, description, Zod object schema, and handler. It converts the schema to JSON Schema for the model and validates unknown inputs before invoking the handler.

`ToolFactory.discover` scans its tools directory for `*.command.ts` files, imports their default exports in sorted order, checks the command shape, and registers commands in a map keyed by tool name. Discovery is local and recursive across domain subfolders. Duplicate names or invalid command modules fail startup. `find(name)` performs command lookup. The harness builds its own factory from the supplied commands for dispatch.

To add a tool, create `src/tools/example.command.ts`, default-export a command constructed with `defineTool`, and add tests at `test/tools/example.command.test.ts`. Discovery requires no edit to a central registration list. Command modules should avoid side effects at import time.

## Concrete tools

| Tool | Behavior |
| --- | --- |
| `calculate` | Add, subtract, multiply, or divide; reject division by zero and nonfinite results |
| `read_file` | Read whole files or byte pages up to 1 MiB, or bounded numbered line ranges; close the safe handle on every outcome |
| `write_file` | Create missing parent directories and replace file content with UTF-8 text |
| `replace_line` | Replace a 1-based line only when expected text matches; preserve separators/BOM and enforce 1 MiB UTF-8 limits |
| `bash` | Check shell syntax, then execute `/bin/bash` with pipefail; capture status, output, duration and signal |
| `run_check` | Execute a verification binary with literal args; supervised maximum 20-second timeout and structured outcome |

Relative file paths and shell working directories resolve from the Node process's working directory. Shell execution defaults to 30 seconds and accepts up to 120 seconds. Each output stream is limited to 1 MiB. Nonzero exits and execution failures become tool errors containing captured output and execution details.

## Failure handling and execution limits

`runTool` converts unknown tools, invalid inputs, handler failures, and serialization failures into `tool_result` blocks with `is_error: true`. String outputs remain strings; other outputs are JSON serialized, with `undefined` represented as `null`. Errors are returned to the model so it can recover.

Tool calls execute sequentially to preserve ordering for file and shell side effects. After `maxToolRounds` tool batches (default 10), the harness throws `BudgetPausedError` immediately after storing the complete batch results. It retains conversation history and checkpoints, releases the running guard, and makes no extra final-answer request. A new user prompt gets a fresh round counter. Empty tool-use responses and truncated responses without tool calls are treated as failed turns.

Before any complete nonempty assistant response, an ordinary failed turn rolls back its prompt. Once a response has been received, completed steps remain checkpointed even if a later request fails; the concurrency guard is always released. A task-budget pause is handled separately: it preserves the conversation and returns control to the user. Previously executed file writes and shell side effects are not undone. These tools run with the Node process's permissions; there is no filesystem sandbox or shell isolation; the guard-rails feature provides per-call confirmation. A shell timeout terminates the direct shell process and does not guarantee cleanup of all descendant processes.

## Verification

```sh
npm run check
npm test
npm run test:coverage
```

Coverage uses Node's built-in test coverage support, includes all `src/**/*.ts` files (including files never loaded), and enforces global minimums of 86% for lines, branches, and functions. Test files are excluded from coverage measurements. The threshold exceeds the required 85% and causes a nonzero exit when any metric falls below it.

Unit tests cover dispatch, validation, serialization, discovery, calculator behavior, file operations, shell failures and timeout, history, concurrency, and tool-round limits. The CLI test runs the actual entry point against a local mock HTTP endpoint, so the suite requires no running model or external network service.

`npm test` and `npm run test:coverage` preload `test/support/unit-test-guard.ts` before test imports. In unit files it intercepts real `setInterval`/`setTimeout`, promise-timer delays, scheduler waits, known network/DNS entry points, real stdin/readline input, subprocess/worker creation and Atomics waits. Built-in ESM exports are synchronized so imported aliases and nested production methods are covered on executed paths. Calls throw immediately and are recorded; a final hook fails the file even if application code swallowed the error. Injected fixed results, controlled promises/events, synthetic streams, immediate event-loop yields and Node mocked timers remain usable. Deadline signals alone are not treated as sleeps. This is a test-determinism check over supported APIs, not a static proof or a sandbox for every possible native/blocking operation. Focused commands must include `node --import ./test/support/unit-test-guard.ts --test ...` to enable the same checks.

Real adapter fixtures use `*.integration.test.ts`, which the unit guard deliberately excludes. Existing subprocess, shell, exec-plugin, CLI and loopback SDK tests are classified there; they retain synthetic inputs and bounded completion. `npm run test:integration` discovers these files recursively. Keep domain behavior in unit tests and isolate the effect behind a small port or method whose test double returns a fixed result; do not relabel ordinary unit tests merely to bypass a guard failure.

## Pluggable harness features and terminal rendering

`src/features/feature.ts` defines `HarnessFeature`, with a feature name and optional asynchronous `onText` hook. Supply features through `AgentHarness`'s `features` option. The harness awaits each hook in registration order for every assistant text block. Hooks affect presentation only; original Markdown stays in conversation history. The earlier `onText` callback remains supported. Text-hook failures follow normal failed-turn handling; tool-hook failures are returned as per-call error results.

The console feature lives in `src/features/console/`. `markdown.ts` uses `marked` and `marked-terminal` to render headings, lists, links, tables, and highlighted code as terminal output. `index.ts` creates the feature and uses Chalk for agent/error labels, with injectable writers for tests. Terminal colors are disabled for redirected output and when `NO_COLOR` is set. Incoming terminal control sequences are stripped before rendering; library-generated sequences provide formatting.

The CLI plugs this feature into the harness and uses its `write` and `error` methods for status and errors. Image loading and clickable terminal hyperlinks are disabled explicitly. Rendering performs no network requests and never fetches linked content. Development may install dependencies from npm; runtime rendering uses installed packages only. Shell tool permissions are unchanged.

The feature contract also provides `onToolStart(call)` and `onToolEnd(call, result)` hooks, awaited around each actual tool dispatch, including errors returned by `runTool`. The CLI parses numeric `VERBOSE`: every tool definition requests a short `task_description` argument, displayed as a dim plain-text task line before execution at every verbosity (including 0). Dispatch strips this console metadata before validating tool arguments. Older calls without a description remain executable. Level 0 hides detailed tool logs, level 1 shows yellow tool names, IDs, and inputs, and level 2 additionally shows blue results and errors using Chalk. Budget-rejected calls are not executed and do not emit execution hooks. `.env` is ignored by Git; `.env.example` documents the setting.

## Guard rails

`src/features/guard-rails/index.ts` implements the `authorizeTool` feature hook. The CLI reads `GUARD_RAILS=off|simple|strict`, defaulting to `simple`; invalid values fail startup. Both `.env` and `.env.example` set `simple`.

- `off`: bypass normal approvals and protected-file restrictions; deletion still needs one-time approval.
- `simple`: allow tools explicitly marked `permission: 'read'`; ask before write, delete, execute, unknown, or unclassified tools.
- `strict`: ask before every tool, including reads and calculations, unless approved for the session.

Tool commands declare their permission through the `permission` property of the `defineTool` configuration, which defaults to `execute`. The file reader and calculator declare `read`; the file writer declares `write`; the shell command uses `execute`. Shell commands always require approval in simple mode, even when the command text appears to only read files. No shell text heuristic grants approval.

The harness checks authorization immediately before execution, in feature registration order. Any denial prevents dispatch and produces a matching error `tool_result`. Denied calls emit an end event for verbose logging, but no execution-start event. Each call needs approval unless the user has selected always for the identical hashed call in the current process. The terminal shows the tool name, ID, and JSON arguments and accepts once, always for this exact call in the session, or deny (remembered for this exact call). Blank or invalid answers, prompt failures, and noninteractive input deny permission. Confirmation is an application policy, not an OS sandbox.

Each command now uses an object configuration: `defineTool({ name, description, schema, permission, run })`. Zod schemas generate Anthropic's `input_schema`, including parameter descriptions, and validate arguments before `run` executes. `ToolFactory.definitions` and the exported `toolDefinitions` contain only `Anthropic.Tool` metadata; the model never receives handler code or permission policy. Factory lookup resolves a requested name to the local validated `run` method. The harness authorizes the call before dispatch and packages its output as a matching `tool_result`.


## Agent module

`Agent` is the reusable application layer around `AgentHarness`. Construct it once and call `agent.runAgent(prompt)` for each user turn. It retains the same harness across calls, exposes conversation history through a read-only typed `messages` getter, and returns the final Anthropic message. The existing harness remains the single implementation of the model/tool loop.

`AgentOptions` accepts a model name, Ollama base URL, tools, features, token and tool-round budgets, and an optional injected `createMessage` transport. Defaults use `MODEL`, `OLLAMA_BASE_URL`, discovered commands, and the existing local model. Constructing an agent does not send a request. Features are explicitly supplied by callers; the CLI wires guard rails and console rendering. Programmatic callers must supply their desired authorization feature as well.

The CLI owns user input and permission prompts; the agent owns model composition; the harness owns conversation and execution; commands own validated operations. This keeps terminal dependencies out of reusable agent code and allows tests to exercise agent behavior with an injected model transport.


## Batch tool runner

`src/run-tools.ts` exports `runTools(content, options)`. It extracts tool-use blocks from an assistant response, ignores other blocks, and executes calls sequentially. It returns exactly one `tool_result` per tool-use block in original order. The harness appends that array as one user message and owns the next model request.

The runner receives a tool factory or command list, optional features, and an `executionAllowed` budget flag. It owns authorization scopes, protected-file approval metadata, start/end events, denied-call errors, and budget-rejection results; `runTool` still owns individual command lookup, validation, execution, and serialization. Per-call failures do not stop subsequent calls. If a completion hook fails after execution, the error explicitly notes that the tool may already have run; the runner never retries it.

## Tool domains

Commands live in domain subfolders: `filesystem` contains `read_file`, `write_file`, `list_files`, `edit_file`, `replace_line`, and `delete_file`; `shell` contains `bash`; `math` contains `calculate`. The factory recursively scans actual directories in sorted order and does not traverse directory symlinks. Tool names remain globally unique. Tests mirror each domain folder.

`list_files` is read-only and lists one directory level with sorted entry names and types. `edit_file` has write permission and performs literal text replacement: no match or multiple matches without `replaceAll` fails before writing. Replacement strings are literal, and empty replacements delete matched text. The shell tool is now named `bash` and invokes `/bin/bash`; it retains timeout, output limits, and execution permission.

`replace_line` is a write command with a strict Zod schema: path, positive safe 1-based line, required expectedText and literal newText, both without CR/LF. It reads at most 1 MiB plus a growth-detection byte through openSafeFile, rejects invalid UTF-8, and checks the exact current line before writing. Line scanning preserves mixed LF/CRLF/CR endings, the final newline and BOM. Empty input has no lines; a trailing separator is not an extra line. Empty replacement clears content without removing separators (and may leave an empty file when clearing its only line), while identical text skips the write. Both original and resulting sizes are bounded to 1 MiB. It reuses replaceFileContents on the checked descriptor, so existing link/protected-target checks remain intact; expected text is a stale-read safeguard, not a lock or atomic transaction. Results contain only path, line and changed. ASK_FIRST includes replace_line as a source-level write check; existing simple-mode user lists are not broadened.


## Per-task budgets and approval gate

`src/features/guard-rails/budget.ts` exports cumulative per-task model/usage limits. Context compaction changes only request projections and never refunds steps, tokens or tool rounds. Summary calls, malformed-tool retries and phase model requests consume the applicable root and phase budgets. Exhaustion blocks further execution and retains complete tool results; no recovery inference runs past the limit. `onContextCompacted` reports estimated active context tokens alongside cumulative model-call/tool-round counts, without resetting them. Cached projections do not emit another compaction notice.

The CLI configures limits through `MAX_STEPS`, `MAX_TOOL_ROUNDS` (default 10), and `MAX_TOKENS`; programmatic callers use `maxSteps`, `maxToolRounds`, and `maxTaskTokens`. The tool-round limit counts assistant responses with tool calls, not individual calls. All calls in the last permitted batch are processed sequentially before pausing. Phase workers inherit this limit with independent counters; shared root step/token budgets remain in force. `maxTokens` remains the separate per-response output cap. Requests use the smaller of that cap and the remaining task token allowance. Token totals are checked after responses; they are not a hard preflight cap on input tokens, and one response can cross the threshold. Limits must be positive safe integers. Injected transports may omit usage; those calls still consume model steps, but their token usage is unavailable rather than a measured zero. Real SDK responses provide usage.

When a task cannot continue, the harness throws `BudgetPausedError` with steps, tokens, and a human-readable reason. It preserves assistant messages, appends one error result per pending tool call, performs no pending side effects, and releases the running guard. The CLI displays the pause and accepts a new prompt. A completed answer on the last permitted model step is accepted if tokens remain. Other transport or protocol errors preserve completed response/tool checkpoints; only an unanswered prompt without any completed nonempty assistant response can roll back. Tool-round pauses use the same error type and retain all completed tool results; they do not roll back the turn. New-session disk persistence starts at the first complete assistant response with nonempty visible text, including text accompanying tool calls.

`gate` implements the confirmation policy and is used by the guard-rails feature. `ASK_FIRST` includes `write_file`, `edit_file`, and `bash`, so these names ask in metadata-based simple mode even if incorrectly classified as read-only; explicit project and session allow lists override that default. Permission metadata extends the gate to future write/delete/execute tools. Off disables normal approvals except deletion; simple and strict keep their existing behavior. Task budgets apply in every approval mode. A denied call returns an error result to the model; approval happens before any command handler runs.


## Session approvals and policy files

`parseGateDecision` converts prompt answers to `once`, `always`, or `deny`. Boolean callbacks remain supported (`true` means once; `false` means deny). `gate` first enforces fresh deletion approval, then off mode, remembered decisions and the simple-mode allow list. Protected-file prompts bypass simple-mode automatic grants. `permissionHash` uses SHA-256 over canonical JSON containing tool name, all arguments, process working directory and informed protected-file details; call IDs and object-key order do not affect it. Shell command text is preserved exactly. Always and deny decisions are recorded before entering the in-memory decision map; persistence failures deny the call. Once decisions and prompt exceptions are not remembered.

`ToolPolicy.open()` in `src/features/guard-rails/tool-policy.ts` initializes `.harness` in the CLI working directory. `allow-simple-tools.txt` contains the persistent simple-mode configuration, with exact names and full-line `#` comments. Missing configuration is created with read-only file, math, Git, GitHub and Kubernetes tools; existing configuration is preserved, and an empty list means always ask. Invalid names fail startup. The list is read once at startup and may explicitly allow mutating tools. Strict mode ignores it.

`manual-tools.txt` records `<sha256> <always|deny>` lines for the current process, without raw command arguments. It is cleared at process startup and is never loaded as authorization. The authoritative decision map lives in memory, so file edits cannot grant permission. Identical calls reuse always/deny decisions across tasks in the process, including strict mode; changed arguments, directories, tools or protected-file details ask afresh. Ordinary grants cannot authorize protected reads. Deletion always asks again, even after a denial. Programmatic features without a ToolPolicy retain decisions only in memory. Tests use isolated temporary policy directories.


## Context strategies

The CLI and programmatic Agent read `CONTEXT_STRATEGY=none|own`, defaulting to `own`. The context feature lives under `src/features/context`; tests mirror it under `test/features/context`. Programmatic overrides are `contextStrategy`, `compactAt`, `summaryTokens`, and `maxResult`; an explicitly supplied `context:*` feature takes precedence.

- `none`: no local request compaction or result clipping; send the complete history.
- `own`: clip string tool results to `MAX_RESULT` characters (default 12,000 including the recovery note), and summarize older turns when the estimated request exceeds `COMPACT_AT` (default 90,000 tokens). Token estimation uses serialized UTF-8 bytes divided by four and is approximate. The two newest user turns and their entire tool sequences are kept intact. With fewer than three user turns, automatic summarization is skipped. Lower COMPACT_AT to match the local model's actual context window; the default does not guarantee fit for every model.

Own compaction sends older history as JSON data to the same model with a summary instruction and no tools. Its extra calls and usage share the task budget. Summary calls must fit within the remaining cumulative model/token allowance; compaction never resets effort counters. Forced compaction can summarize a single long turn and preserves the latest tool exchange outside the summary. Complete summaries are cached as exact prefix projection transitions and reapplied before estimating the active request size. Forced recovery does not enable continual summarization: subsequent requests reuse the saved summary until the active projection reaches COMPACT_AT or the request window requires another reduction. Later summaries consume the previous summary plus newly retired history rather than rereading the already summarized raw prefix. Reusing a projection never renews budgets or repeats a compaction notice. SUMMARY_TOKENS (programmatic summaryTokens) caps summary output at 1024 tokens by default; terse factual bullets are instructed to aim at 60% of the cap, with no guaranteed tokenizer-exact target. A smaller cap leaves less room for detail. Transitions are accepted only when they reduce the active request size. Empty or truncated summaries fail without replacing history. Stable tool definitions and the exported `CONTEXT.system` are reused in normal requests. The full raw transcript remains accessible through `agent.messages`; compaction is a request projection, not a history mutation. The initial summary request itself must fit the model window, so set the threshold conservatively.

`beforeModelRequest` features may build a request through the budgeted `callModel` callback. `transformToolResult` runs before result storage and console output. `onUsage` reports every main or summary call. Source result clipping is lossy and may cut serialized JSON; the result is a text block with an explicit note. The file reader prefers inclusive 1-based `startLine`/`endLine` with numbered `{ line, text }` entries and `nextLine` paging. Its injected chunk-reader helper in `filesystem/read-lines.ts` streams UTF-8 through the already-approved descriptor, handles split multibyte characters/CRLF, strips the initial BOM from line text, and preserves indentation without line endings. Defaults are 200 lines, at most 1000 per explicit range, 1 MiB selected text and 64 MiB scanned bytes. Cancellation is checked between chunks. EOF has no phantom trailing line; ranges beyond EOF return an empty list with null end/next markers. Byte `offset`/`length` with `nextOffset` remains supported but cannot be mixed with line arguments; unpaged/byte response contracts are unchanged. Protected-target, descriptor and Linux hard-link checks still occur in openSafeFile before reading.

Usage calculations share one implementation between task budgets and console reporting. They count input, output, cache-read input, and cache-created input without inventing cache hits. Local API cost defaults to zero and excludes hardware/electricity. The exported `cost` helper supports explicit per-million input/output/cache rates; no cloud price table or long-context surcharge is assumed. VERBOSE >= 1 reports usage; blue tool content remains restricted to VERBOSE=2.

The Ollama request path sends no unsupported Anthropic beta compaction or prompt-cache fields, makes no cloud calls, and does not claim provider billing discounts. Context-window exhaustion reported by Ollama pauses the agent, preserves partial assistant history, and rejects pending tool calls. Increasing Ollama's model context setting is separate from configuring this application.

## Phases and scoped agents

The phased-agent implementation is split into `src/features/phases/index.ts` (lead/worker instructions, note bounds, feature scoping) and `src/tools/orchestration/run-phase.ts` (runtime-bound command factory). `Agent` composes the dynamic command when `phases` is enabled. It is deliberately not a statically discovered `.command.ts` module: its factory requires the owning agent's model transport, features, and budgets. The resulting command is registered with the same harness tool factory as ordinary commands.

`LEAD` explains when delegation is appropriate, how to write self-contained briefs, how to review evidence, and how to pass only necessary findings to dependent phases. `PHASE` instructs the worker to execute one brief, verify its result, and end with at most five lines covering what it did, what it found, and what remains. Tool metadata explains these contracts and the `name`/`brief` arguments directly to the model. These are orchestration instructions, not a claimed empirical reliability guarantee.

Each `run_phase` creates a new Agent and harness with no lead or sibling history. The worker receives only its brief, base system instructions, base tools, and PHASE instructions. It cannot access `run_phase`, so delegation depth is one. Its final text is trimmed to at most five lines and roughly 2,000 characters; missing or overlong notes are marked unverified/truncated. Only that note or an error enters the lead's tool results; worker transcripts are discarded after the call. Workers share the process working directory and filesystem, so later phases can inspect actual artifacts.

Features can implement `fork(phaseName)` for isolated worker state. The context feature creates fresh compaction state; the console feature creates indented writers. Guard rails retain shared session authorization state and use the same confirmation callback. Other features are shared unless they opt into forking. `onPhaseStart` and `onPhaseEnd` expose phase lifecycle events; console output labels each phase and indents worker messages, tools, and usage. Completion logs respect verbosity.

Tool handlers receive an optional `ToolExecutionContext` with the active root task budget. Workers have their own step/token caps and also charge every model/summary call to that root budget. The batch runner checks the live shared budget before every call, so exhausting a budget in one worker prevents subsequent sibling execution. Root budget exhaustion pauses the lead after recording results; compaction cannot renew that allowance. A worker-specific failure returns a tool error for the lead to inspect. Per-task phase counts use a WeakMap keyed by the root budget, and reset for a new user task.

CLI defaults are PHASES=1, MAX_PHASES=10, PHASE_MAX_STEPS=12, PHASE_MAX_TOKENS=300000. Overall task defaults remain 25 steps and 300000 tokens; users must raise overall budgets for longer workflows. Programmatic callers can configure `phases`, `maxPhases`, `phaseMaxSteps`, `phaseMaxTokens`, and a custom `system`. The approval gate still applies to `run_phase` itself and all tools the worker invokes. Always-allowing run_phase never bypasses approval of leaf tools.


## Malformed model tool output and optional XML validation

Local Ollama logs identified the reported HTTP 500 as `qwen3.5 tool call parsing failed`, with malformed model-generated XML (`function` closed by `parameter`). The client uses JSON, so validating its outgoing request cannot repair that server-side generation failure.

`src/features/model-recovery/index.ts` recognizes HTTP 500 errors carrying an XML syntax failure mentioning tool/function/parameter markup. Ollama currently supplies no stable error code for this case, so classification narrowly checks that diagnostic on the SDK error. Requests without tools and all unrelated errors bypass recovery. At most two additional attempts regenerate only the failed model response, using a corrective system suffix and temperature zero; the original request, history, and tool results are not mutated. Retry attempts go through the budgeted model callback and share root/phase limits. Console retry warnings are visible even when verbose tool logs are disabled.

`ModelToolCallError` retains the SDK error as its cause after recovery is exhausted. The harness preserves the transcript and completed tool results instead of rolling back the turn. The retry mechanism never directly re-executes tools or reconstructs malformed calls; only a successfully parsed model response can request further execution, which still passes through guard rails. Usage is unavailable for rejected generations, so steps count but unreported token usage is not fabricated. Phase workers inherit recovery and validation settings.

`src/features/xml-validation/index.ts` supports `VALIDATE_XML=true|false`, with false as the default. When enabled, it walks the actual outgoing request and validates standalone XML-looking strings and explicit XML fenced snippets using fast-xml-parser's XMLValidator before the model call is sent or a model step is counted. It does not validate ordinary prose as XML, fetch schemas, resolve external resources, or claim to inspect Ollama's hidden output. Parser import is lazy and skipped when disabled or when no XML candidates are present. Invalid content fails with a request path and parser line/column. Keep validation off when asking the model to repair intentionally malformed XML documents.

## Remote command domains and authentication

`src/tools/git`, `src/tools/github`, and `src/tools/kubernetes` contain separately discoverable commands. Each exports its default command plus an executor-injectable factory for deterministic testing. `src/tools/shared/process.ts` runs fixed binaries with argument vectors and shell=false, enforces output/time limits, and supports literal stdin. `cli.ts` applies service authentication and working-directory checks. Tool schemas accept typed operations and values rather than arbitrary CLI flags. Writes/deletes keep separate permission classifications and known mutating names are included in ASK_FIRST. Default simple-mode policy includes the new read-only tools; a user's existing list is not overwritten.

Git status/log are local reads. Diff uses one explicit checked path with literal pathspecs and --no-ext-diff/--no-textconv. Add requires explicit regular safe files, and commit checks every staged path before running. Commit hooks remain enabled and may execute code under an approved commit. Push accepts a named branch without +force or colon deletion/refspec syntax, normalizes GitHub remotes to HTTPS, and uses gh's credential helper without putting a token in arguments or URLs. GH create operations pass text bodies through stdin. Kubernetes get/describe use a fixed resource allow list excluding Secrets, logs are bounded, and apply reads a checked local manifest through stdin. Cluster mutations and deletes require approval unless the user explicitly overrides policy.

Authentication lives under `src/features/authentication`. GitHub uses an isolated GH_CONFIG_DIR under `.harness/tokens/github` and gh's web/device browser flow with explicit insecure-storage, because the requested store is a local credential folder rather than the OS keychain. Tokens are written by gh, never copied into a tool result. Ambient GH_TOKEN/GITHUB_TOKEN values are removed. Each remote action checks authentication; successful stored login is reused.

For Kubernetes, kubectl reads the selected local context as JSON, and a private derived kubeconfig replaces its exec entry with the Node credential helper. The original command, arguments, and environment are stored privately. The helper invokes that existing browser-login plugin, validates its ExecCredential response, forwards browser diagnostics on stderr, caches credentials with expiry, and writes only credential-protocol JSON to kubectl on stdout. That stdout is consumed by kubectl, not exposed to the agent. Plugin failures produce a generic message rather than provider output that might contain secrets. Clusters without an exec plugin fail with an actionable error rather than silently falling back to a static token. Browser credentials may be refreshed by the provider plugin without opening a new browser every time.

Credential directories refuse symlinks and are private (0700) on Unix; atomically written credential files use 0700. Windows ACL enforcement is inherited from the local account/filesystem rather than implemented as an encrypted vault. Existing provider-side refresh caches are not relocated by this wrapper. Tokens persist between sessions and are excluded from Git. Integration tests use synthetic credentials and local fake plugins; they do not authenticate a real GitHub account or mutate a real Kubernetes cluster.

## Sensitive-file access

`src/features/file-access/index.ts` integrates structured file-operation checks with the approval gate. Off bypasses protected-file restrictions; simple/strict require informed approval before protected contents are read. The pure classifier handles common credential directories, harness tokens, environment secret files, private-key extensions, Linux process/device/system credential paths, macOS keychains and private path aliases, and Windows registry/credential/UNC/device/alternate-stream paths. Example/sample/template env files remain readable. Windows paths are case-insensitive, and macOS classification handles case-insensitive aliases.

Both lexical and realpath-resolved paths are checked, including parent directory links and Windows junctions. Regular files are opened without following a final symlink on Unix, compared against the checked inode/device, and only then read. On Linux, the target of the actual opened /proc/self/fd descriptor is also checked every time; hard-linked files require approval in guarded modes. Missing files and broken links fail closed. Edits operate on the checked open handle; writes use exclusive creation or a checked existing-file handle. Listings check their canonical directory, while Git paths and Kubernetes manifests reuse the same policy. File tools return canonical paths.

This is not a universal process sandbox: explicitly approved Bash, Git hooks, trusted kubeconfig plugins, and other user-provided executables retain the account's permissions. Local authentication components access their private credential files internally. Model-facing file tools require protected-file approval, except when the user explicitly selects off mode. Linux-specific descriptor/hard-link enforcement is platform-gated; cross-platform path classification and symlink behavior are covered with synthetic fixtures without reading real system secrets.

## Ollama preflight and disabled-approval warning

`src/features/ollama/index.ts` checks a loopback HTTP(S) /api/tags endpoint with a five-second timeout and no redirects. Startup exits before prompting if Ollama is unavailable, its model list is invalid, or MODEL is not installed; no model is pulled automatically. Programmatic Agents validate on their first default transport call and reuse that successful check across phase calls. Injected transports bypass real-server checks for deterministic tests. The CLI emits a red warning at startup when GUARD_RAILS=off, using the console feature's warning method; NO_COLOR and non-TTY behavior remain respected.


## Updated approval and terminal security contract

`runTools` inspects lexical/canonical path metadata before authorization and passes `fileAccess` details to the confirmation UI. AsyncLocalStorage binds actual file operations to that individual tool invocation. Source-level checks reuse approved targets, and a changed protected link/descriptor target requests additional approval before reading. Normal session approvals are separate from sensitive-tool approvals. The latter require an explicit protected-file confirmation; neither category bypasses mandatory deletion approval.

`delete_file` uses a one-time execution authorization scope and cannot be invoked directly without that scope. Directory recursion is opt-in; symlink deletion removes the link, not its target. Delete-permission tools and recognized shell delete patterns ask in every mode. The UI offers allow once or deny for deletion; always does not approve. Recognition is not universal interception of arbitrary executables, so this is not an OS sandbox. The off-mode banner is bold red, begins on the line after warning>, lists the consequences, and states the deletion exception.

`src/features/console/sanitize.ts` strips terminal protocols with a bounded-state parser, including sequences crossing chunks. Incoming Markdown and model-derived labels are plain-sanitized. Rendered output passes through an allow list of supported SGR styles; screen/cursor/query, clipboard, title, hyperlink, graphics/string, conceal/blink and bidi/control effects cannot pass that display boundary. Recognized control-character entities are decoded before filtering. Style placeholders are per-call random identifiers, and ansi-styles supplies the final reset. Raw subprocess stdout remains available internally for protocols such as Kubernetes ExecCredential; interactive/browser diagnostics are filtered before display. This filtering never grants a tool approval.

Security hardening also replaces the entire GitHub subprocess environment after sanitizing token variables, validates credential descriptors before reads/chmod, rejects credential/policy symlinks and hard links, resets session logs atomically, and force-terminates an owned timed-out process group on Unix. Programmatic Agent composition supplies a deny-on-confirm default if no authorization feature is provided. User-requested off mode remains an explicit override. See the security report for evidence and platform/process boundaries.

## Global entry, home state and sessions

`bin/agent-lolo.js` is the npm bin entry and enforces Node 26. `npm run install:global` uses `npm install --global .`. Tools retain the invocation working directory; package code and default templates are located relative to module URLs.

`features/home` initializes `$HOME/.harness` (or `HARNESS_HOME`), seeds only missing packaged defaults, rejects linked/foreign-owned state, and applies Unix 0700 to directories and files as explicitly requested. Startup reports a newly created root. Environment variables override the global `.env`; npm start may additionally preload a checkout `.env`. Credentials and policy files now resolve through the same home helper. Windows ACL enforcement remains a platform limitation.

`features/sessions` assigns UUIDs and stores versioned conversation snapshots at `sessions/<uuid>/context.json`. Agent accepts `initialMessages` and an asynchronous `onHistoryChange` checkpoint callback. The harness checkpoints user input, complete assistant blocks, grouped tool results, and final/paused history. Phase agents explicitly clear both options so worker transcripts cannot overwrite the lead session. Snapshot writes use atomic private-file replacement. Resume inserts error results for unfinished calls, recording unknown outcomes without replaying effects. Session restore validates UUIDs and record envelopes, refuses linked credentials, and limits reads to 64 MiB. No cross-process locking is provided; use one process per session.

CLI parsing supports --help/-h, --list, --session/-s. Help does not initialize state or require Ollama; listing requires no model connection. Resume uses current configuration and cwd, warning on a changed project. Fresh processes still start with fresh approvals and budgets.

`features/sessions/picker` intercepts Option+L only at the idle question, aborts that question, and temporarily isolates readline key listeners. It renders a centered scrolling box on an alternate screen using ansi-escapes. Session metadata is sanitized and reduced to printable cells; only fixed library screen controls and trusted Chalk styles bypass the text filter. Enter switches the lead Agent/history; Escape cancels. Raw mode, cursor, screen and listeners are restored in finally. The picker redraws on resize.

### Session presentation, deferred persistence and prompt input

New UUIDs and checkpoints remain in memory until a complete lead assistant response contains nonempty visible text, including text alongside tool calls. That checkpoint starts persistence and assigns a stable, sanitized first-question title without a model call. No session directory is created before such text; new UUIDs are not announced. Every subsequent model response and each sequential tool result is atomically saved to context.json before the next tool starts. Results remain grouped in one user message, updated after each result; the model is called only after the full batch completes. Interrupted partial batches preserve recorded results and receive unknown-outcome errors only for missing tool IDs on resume. Session.completeTurn remains the final checkpoint, rather than the trigger for initial persistence. The optional title field keeps old snapshots readable. Empty legacy histories are hidden from lists. Presentation formats local activity dates as DD.MM.YYYY, then title, UUID, model and cwd. Picker cells preserve Unicode graphemes and use string-width for terminal alignment.

--clean requests a fresh explicit DELETE confirmation even in off mode and removes only UUID entries under the sessions directory. It runs without a model connection and preserves tokens and configuration. Automated tests never clean real home state.

At the idle prompt, the terminal-input adapter uses @earendil-works/pi-tui to negotiate extended keyboard reporting and buffer complete key packets before delegating ordinary editing to readline and consumes soft-newline and picker keys before readline can submit. LF, Meta+Return and distinct Shift+Return/CSI sequences insert newlines; CR submits the accumulated lines. Continuations display no prefix. Identical CR encodings for shifted/unshifted Enter require a terminal key binding. Tool approvals retain their own ordinary readline prompt.

### Model lifecycle and thinking indicator

CreateMessage accepts an optional first-token callback. The local Anthropic transport defaults to messages.create(). With --streaming (AgentOptions.streaming), it uses messages.stream(), observes the first text/thinking/inputJson delta, and returns finalMessage() so history and tool execution still use complete blocks. The harness fires onModelStart, onModelFirstToken (once) and onModelEnd (finally) for each budgeted request, including context calls and retries. features/thinking is a TTY-only timer with fixed text, ansi-escapes cursor controls, and per-phase forked state. It clears on the first token or failure/end and never animates non-TTY output.

Ctrl+D is an explicit prompt action for legacy, Kitty and modifyOtherKeys packets. It aborts the pending question, returns an exit result after keyboard cleanup, and leaves the CLI through its normal finally block. It never submits pending single-line or multiline text; existing saved history remains intact.

### Cancellation, flags and configuration precedence

Ctrl+C and forwarded Super+C are explicit interrupt packets rather than recoverable prompt failures. The CLI shares an AbortController with prompt questions, SDK transport, phase agents and tool execution. SIGINT/SIGTERM follow the same shutdown path, without error logging/re-prompting; stdin is closed after interrupt cleanup so a stale pipe cannot keep the process alive. Keyboard teardown drains late replies before restoring modes. Ctrl+C exits 130; SIGTERM exits 143. Saved checkpoints from the first complete assistant text response onward are retained, including interrupted tool turns; requests interrupted before any such text remain memory-only.

features/cancellation carries the signal through asynchronous execution into shared subprocess and bash helpers. Abort kills the owned Unix process group (direct child on Windows); runTools checks cancellation before authorization completion and execution, and blocks remaining calls with error results. Cancellation cannot undo completed side effects or guarantee termination of unrelated/detached descendants.

features/home/config reads base .env files from home, the working directory, then project .harness. It selects --profile over process EXECUTION_PROFILE over merged shared EXECUTION_PROFILE (default standard), then overlays matching .env.<profile> files in the same scope order. Pre-existing process variables win over file values; --profile forces the run-only selector. HARNESS_HOME is pinned before loading config. Configuration is bounded UTF-8 read through checked no-follow descriptors, with Linux descriptor-target and link checks. Startup shows paths, never values. CLI -v/-vv overrides the display verbosity for one invocation; --streaming enables streaming for one invocation. Neither flags nor loaded values are written back into .env or saved as verbosity/streaming session settings. Missing shared and profile config files are copied from defaults/config.env, defaults/config.env.standard and defaults/config.env.local-small. They stay synchronized with .env.example and the two repository profile files; existing home files are preserved.

### Per-invocation model and guard overrides

CLI --profile, --model and --guard-rails are validated before startup and override the loaded environment for this process only. The effective MODEL drives local preflight and all lead/phase requests; the effective GUARD_RAILS drives the warning, common gate and file helpers. Process-memory environment values are updated so nested helpers inherit the effective run configuration; env files are never rewritten. Session metadata retains the configured model captured before overrides, and no CLI guard mode is serialized. Resume/picker agents keep the current run's flags without changing future runs.

### Retained project guidance

features/guidance loads the working repository's agent.md through protected-file helpers and adds one system-context block. A SHA-256 snapshot (path/hash/content) belongs to the session, is restored on resume, and is updated only after changed file contents are detected at a new user turn. Model/tool rounds reuse it; phase feature forks share snapshot state but keep their own turn tracking. Raw conversation messages and titles are untouched. Missing/removed guidance clears that system-context block; guidance is capped at 64 KiB and decoded as strict UTF-8. Session snapshots wait for the first complete assistant text response. API requests resend retained context because the local Messages API is stateless.

### Shared pickers, deletion and saved model choices

features/picker owns the centered scrollable modal used by session and model wrappers. It sanitizes labels/errors, reserves space for an active-item dot after the row text, and distinguishes that dot from the selection highlight. Session Backspace/Delete opens a fresh confirmation; Enter performs one deletion, Escape cancels, and repeated keys during deletion are ignored. Closed modals cannot redraw after asynchronous deletion. Session IDs are UUID-validated and deletion is restricted to the session root. Deleting the active session replaces its Agent/history with a new memory-only session.

Option+M/extended Ctrl+M invokes the model picker through features/models. Model names come from listOllamaModels on the validated loopback tags endpoint. The selected model is rechecked before an explicit persistent save. saveDefaultModel updates only MODEL in the private home env file via atomic replacement, preserving other settings and line endings. The current session's model metadata and agent transport update while retaining history. CLI --model remains ephemeral; choosing a model in the modal is the deliberate exception. Project/environment overrides remain higher priority than the saved home default on later starts. Prompt drafts survive model selection/cancellation; bare CR always submits rather than opening the picker.

### Live verbosity shortcut

Option+V is available at the prompt and during active turns, suspended around approval questions. Active turns use the packet-aware terminal keyboard, consume unrelated input, report `verbosity> N`, and restore keyboard state on completion, failure or cancellation. The shortcut cycles one process-local level through 0/1/2 and restores pending draft text. sessionPrompt obtains a live level getter for its you>/you verbose>/you verbose2> label. Console features accept a verbosity getter; forks keep that getter so phase output follows the current level without rebuilding the Agent. Initial level comes from -v/-vv or VERBOSE, and no toggle is serialized to configuration or session data.

### First-request diagnostics

features/ollama/diagnostics observes onModelStart(request) and shared lifecycle hooks. For the first actual request to each model in a process, verbosity 1/2 reports approximate serialized prompt tokens and wall time. A concurrent, cancellable, 750 ms local /api/ps probe reports observed model residency; it never blocks or fails inference. Cold loading is identified as a possible cost only when Ollama reports that the model is not resident. Streaming first-token timing is measured separately; regular mode explicitly reports that it waits for the complete answer. Probe output is suppressed after completion/interruption and quiet mode makes no diagnostic requests.

### Background model preload

features/ollama/preload sends an empty local /api/generate request with keep_alive=-1 and stream=false. The CLI verifies service/model availability first, then shares one background preload promise with the Agent while immediately displaying the prompt. AgentOptions.ready prevents duplicate warmups; default library transport prepares lazily when that promise is absent. All URL paths remain loopback-validated even with injected readiness. First inference awaits the same promise, phase workers reuse the parent transport, and picker model changes cancel an obsolete pending load. Normal exit/interrupt cancels the load without saving an incomplete session; failed loads stop the CLI after restoring terminal state and report a single error. Verbose diagnostics can identify a question waiting on preload. This requests retention without altering the Ollama server's global environment or later request settings.

## Prompt-local pasted text

`features/terminal-input/index.ts` recognizes complete bracketed-paste packets before key-release and shortcut decoding; `ProcessTerminal` buffers fragmented markers. `features/terminal-input/paste.ts` owns `PasteStore`: single-line content is sanitized before visible insertion; LF/CR-containing content gets a numbered `{{insert-N}}` reference and remains only in memory. Paste content is inserted through readline's text API, never forwarded as keypresses, so pasted newlines do not submit and embedded shortcut characters cannot open pickers.

`sessionPrompt` owns one store across soft-newline and model/verbosity loops. It expands references once when returning a submitted prompt, marks whether any known reference was expanded, and clears the store on submit and in its outer `finally` for cancellation, exit, errors and session-picker returns. Numbering restarts at 1 for each command. Unknown/edited references stay literal, and reference-looking text inside inserted content is never expanded recursively. Expanded input reaches skills, guidance, the harness and ordinary session persistence; placeholder maps are not serialized. Readline history keeps the visible draft only. Bracketed-paste reporting is required to distinguish clipboard data from keystrokes; no OS clipboard API is used.

## Verbose context additions

The beforeModelRequest hook receives an optional third notifyContextAdded callback. Guidance and skill features use it to emit ContextAddition records (kind, path, added/updated), without file contents, when a nonempty context entry is first included or its projected contents change. AgentHarness dispatches records to onContextAdded observers on the active harness; phase forks therefore use their own indented console feature rather than the parent logger. Guidance reports restored snapshots on first inclusion without rewriting unchanged snapshots. Skills compare active file paths and projected description/body, so unchanged tool rounds and turns do not repeat notices; deselection followed by re-selection reports a new addition. Empty/missing guidance emits nothing and resets its inclusion state.

Console renders context> added/updated agent.md/skill: <path> in yellow at live verbosity 1 or 2. Level 0 is silent, and existing NO_COLOR/non-TTY behavior applies. Paths are sanitized and kept on one line; file contents are never logged. Notifications are presentation events, not conversation messages or session state, and do not grant permissions or add model calls.

When a submitted prompt expanded paste references, the CLI calls ConsoleFeature.echoPrompt with the same trimmed string it sends to Agent. The method writes a single input> record at every verbosity level, sanitizing terminal controls and flattening CR/LF, tabs and Unicode line separators to spaces without Markdown rendering. Only the console view is flattened: model input and retained session text preserve their original internal newlines. No raw multiline expansion is written back into readline's editable buffer or history. Unknown references and ordinary prompts do not produce this extra echo.

Bootstrap-specific diagnosis is enabled only for an explicit `$typescript-bootstrap` or skill filename mention. Successful file writes/reads are checked heuristically for the observed status-0 fallback, wrong emitted CLI paths, numeric casts/argv offsets and missing dotted environment-example exceptions. Only fixed corrective guidance enters the request; file contents never become system instructions. This is advisory pattern matching, not a type checker or enforcement of arbitrary code behavior.

## Small-model execution profile

`src/features/models/profile.ts` defines explicit `standard`/`local-small` presets, tool groups and the configured input allowance. `Agent` resolves options/environment without rewriting persistent configuration and filters base tools before creating lead/phase harnesses. Runtime feature tools remain explicit. `src/features/progress/loops.ts` uses bounded operation fingerprints and a feature pause reason; `evidence.ts` projects bounded observed tool outcomes and reconstructs them from retained history on manual turns. `onTurnStart` precedes projections; `pauseReason` blocks remaining batch execution and pauses after complete grouped results.

Guidance/skill/evidence projections precede context reduction. Window-aware compaction preserves the latest exact manual task and newest tool exchange, chunks oversized summary input and pauses if essentials still cannot fit. `AgentHarness` validates every final request against the configured input allowance, including retries and summaries. The real transport verifies the preloaded model's actual `/api/ps` allocation before first inference. The small profile uses structured head/tail command clipping and a one-call execution cap, returning errors for all skipped tool uses. Approvals, sequential execution, transcript/checkpoint behavior and local-only inference remain in the existing contracts. See [the optimization guide](docs/local-small-model-optimization.md).

## Skill verification

The exported `verifySkills(options?)` validates the production skill catalog through the same bounded safe reads and metadata parser, returning only names/paths. `scripts/verify-skills.ts` exposes the no-model `npm run verify:skills` check. The `skill-explicit` and `skill-select` evaluation cases use a temporary project skill with the actual `createSkillsFeature` loader and immutable execution adapters, recording projected guidance, successful loads and calculation evidence. `npm run evaluate:skills` selects these cases; `--local` uses the existing local transport. These tests verify catalog/loading/workflow execution boundaries, not every bundled workflow's semantic correctness.

## Trusted workflow completion contracts

`AgentOptions.workflow` accepts a trusted `WorkflowCompletionContract.verify({ prompt, messages, turnStart, signal })` callback over a cloned full transcript. Successful checks request a budgeted final answer without tools. Unexpected tool uses are blocked and checkpointed as errors; incomplete responses fail. State resets per turn and is not inherited by phase workers. No contract is inferred from model output or profile settings. See [the implementation guide](docs/standard-skill-completion-plan.md) for checks, cancellation, transcript scoring and limits.


## P0 coding-session containment

See [the implementation notes](docs/p0-coding-session-implementation.md) for cumulative limits, `MAX_TASK_MS`, `run_check`, repair caps and process supervision. [Script runners](docs/script-runners.md) document `run_python`/`run_javascript`: stdin source, syntax validation, explicit JS module modes and one shared timeout.


## Session telemetry

[AL-05 telemetry](docs/session-telemetry.md) instruments correlated turn/model/tool/approval/checkpoint/context/skills spans through metadata-only observers. CLI records private bounded JSONL after deferred session persistence; --telemetry reports usage and exclusive times without double-counting workers. Missing usage/provider timings stay unavailable. Source, retention, privacy and regression contracts are in the guide.

Task states and scope: [AL-06](docs/task-progress.md).
