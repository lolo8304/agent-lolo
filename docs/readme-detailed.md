# agent-lolo

A simple TypeScript agent loop running directly on Node.js 26, using the Anthropic SDK against Ollama's local Anthropic-compatible endpoint.

Repository: [lolo8304/agent-lolo](https://github.com/lolo8304/agent-lolo). The package and CLI command are both named `agent-lolo`.

Thanks to **Tejas Kumar** for the content and know-how shared in [How to Build a Coding Agent Harness From an Empty Loop](https://tej.as/blog/how-to-build-a-coding-agent-harness). His article inspired this project's agent loop, tools, guard rails, context management, and phases.

## Run

Start Ollama (`ollama serve` if it is not already running), then:

```sh
npm install
npm start
```

The `MODEL` variable in `src/index.ts` defaults to `qwen3.5:9b`, which must already be installed locally. Ollama loads model weights from its own model directory (`~/.ollama/models` by default); no cloud API key is needed.

Override the model with an installed tool-capable model:

```sh
MODEL=llama3.1:8b npm start
```

You can also copy `.env.example` to `.env` and configure `MODEL` and `OLLAMA_BASE_URL` there. Type `/exit` or press Ctrl-D to quit.

Try: `Use the calculate tool to multiply 17 by 23.`

## Install globally and use in any repository

With Node.js 26 or newer, run the standard npm installation from this checkout:

```sh
npm install
npm run install:global
cd /path/to/your/repository
agent-lolo
```

No sudo is needed with a user-managed Node installation. Keep this checkout available: npm's local global installation links to it. Run the installation again after moving the checkout.

The CLI creates `$HOME/.harness` on first startup and prints `Created harness directory: ...`. It copies packaged defaults to `.env` and `allow-simple-tools.txt` only when missing, preserving your edits. All later approvals, credentials and sessions live there. It never copies repository secrets. Unix state directories **and files** use owner-only `0700` (rwx), including the file execute bit explicitly requested for this project. Windows permissions depend on the account's filesystem ACLs; POSIX modes do not enforce Windows ACLs. Symlinks, hard-linked state files and foreign-owned state are rejected.

Edit `$HOME/.harness/.env` for global defaults. An existing project `.harness/.env` overrides home defaults; explicit environment variables take precedence over both, and CLI overrides take precedence over the environment. Startup identifies loaded files and suggests where to create project settings. `npm start` additionally preloads the checkout's root `.env` into the environment. The installed CLI does not load a repository root `.env` automatically. Set `HARNESS_HOME` in the process environment to override the state directory. New `.env` files use the exact values in `.env.example` (including `MODEL=qwen3.5:9b` and `VERBOSE=0`); existing configuration files are never replaced.

## Command-line overrides

```sh
agent-lolo --model qwen3.5:9b --guard-rails strict
npm run start -- --model qwen3.5:9b --guard-rails simple --streaming -vv
```

Use `--` after `npm run start` to forward arguments to the harness.

| Option | Overrides | Accepted values |
| --- | --- | --- |
| `--model <name>` | `MODEL` | A nonempty local Ollama model name, such as `qwen3.5:9b` |
| `--guard-rails <mode>` | `GUARD_RAILS` | `off`, `simple`, or `strict` |
| `-v` / `-vv` | `VERBOSE` | Verbosity 1 / 2 |
| `--streaming` | Regular response mode | Enable streaming and the thinking indicator |

Precedence is **CLI arguments → explicit process environment → project `.harness/.env` → `$HOME/.harness/.env` → built-in defaults**. Values preloaded by `npm start` from the checkout's root `.env` count as process environment.

Overrides apply only to the current invocation, including phase workers. They never rewrite either `.env` file or become saved session settings. A temporary `--model` selection does not replace the session's configured-model metadata; resuming without the flag uses the current environment/configuration. The same applies when selecting another session from the picker during this run.

The selected model is checked against local Ollama before prompting; a missing model fails startup without downloading it. `--guard-rails off` displays the red warning and bypasses normal tool/protected-file approvals, while deletion still requires fresh confirmation. Simple mode asks for protected reads and mutations; strict mode asks for every tool unless an applicable session approval was explicitly granted. Invalid modes or missing argument values are rejected.

## Project guidance

The agent reads `agent.md` from the repository where you launch it and keeps **one guidance snapshot per session**, including its content hash. Missing or empty files add no guidance. It checks for content changes at the start of a new user turn and replaces the snapshot only when the content changes; model/tool rounds reuse it. The snapshot is restored when resuming a session and shared with phase workers, without sharing their conversation histories.

Guidance is included in the system context alongside the harness instructions, rather than inserted repeatedly into conversation messages. Ollama's stateless API still receives retained context on every request. Guidance is persisted only after the first completed Q&A, following the normal session-saving rule. The installed package's own `agent.md` is not substituted for a missing project file.

Project guidance cannot grant permissions or bypass guard rails. Protected symlink/hard-link targets use the existing file-approval checks. Nonregular files, invalid UTF-8, and guidance larger than 64 KiB fail clearly instead of silently truncating instructions.

## Runtime TypeScript skills

The agent ships eleven Markdown skills under `skills/`: repository initialization (`src/` and mirrored `test/` defaults), writing code, build/type checks, sequential command-line testing, running code, testable design, Node.js/TypeScript .gitignore rules, systematic debugging, README maintenance, Git workflows and GitHub pull requests. Use `$readme`, `$git-workflow` or `$github-pull-requests` for documentation, staged/unstaged/untracked review, commit messages, branches, pushes and PR/merge workflows. Local Git operations use git; GitHub PR creation/checks/merging use gh through the supported authenticated tools. The skill files explain capability gaps rather than adding new Git or GitHub tools. Use `$typescript-gitignore` to review ignore patterns while preserving required source files, CLI launchers, lockfiles and existing exceptions. Select `$typescript-testable-design` for class separation, dependency injection and deterministic tests without sleeps or intervals; its complete guidance is in its own skill file. The debugging workflow is adapted from Codex's installed `superpowers:systematic-debugging` skill and requires root-cause investigation before fixes; select it explicitly with `$systematic-debugging` or let bug/failure triggers select it automatically. It runs locally without calling Codex. With `SKILLS=1` (default), the agent also discovers `skills/skill-*.md` in your current repository; matching filenames override bundled workflows.

Selection runs before inference at every new manual prompt, including after resuming a session. It matches each file's declared trigger words/phrases or an explicit name such as `$typescript-test` or `skill-typescript-test.md`, without an extra model call. Selected text is added to the outgoing request's latest user message; the retained transcript and session checkpoints stay unchanged. Tool rounds reuse the selection, while the next manual prompt reloads edited files and replaces the selection. Phase workers select using their own brief.

Set `SKILLS=0` to disable the default loader, or use `new Agent({ skills: false })` programmatically. Reads obey existing protected-file approvals, including resolved links. Skills cannot approve commands or override guard rails. Selection is keyword-based and may match incidental or negated mentions; file validation limits keep catalogs bounded. See [skills.md](skills.md#runtime-markdown-skills) for the metadata format, limits, examples and extension rules.

## Sessions and keyboard picker

Every interactive run allocates a UUID in memory. Only after the first Q&A completes successfully does it save the session in `$HOME/.harness/sessions/<uuid>/context.json`. The file contains the full conversation, tool calls/results, originating directory, model name, timestamps and an optional short title. Exiting, pausing or interrupting before a completed first answer leaves no saved session. New session IDs are not announced at startup. After the first successful Q&A, a local, sanitized excerpt of the first question becomes the permanent title (up to 64 graphemes); it requires no extra model call. After the first completed Q&A, checkpoints are saved around model/tool rounds and when later turns finish or pause. Session data is plaintext and can contain sensitive tool output; it receives the same private permissions and protected-read checks as other sensitive state. Phase workers keep their fresh histories; the lead session retains their returned notes.

```sh
agent-lolo --help
agent-lolo --list
agent-lolo --clean
agent-lolo -s <uuid>
```

Help, session listing and cleanup work without Ollama. `--clean` deletes saved sessions only after typing `DELETE` at an interactive confirmation, even with guard rails off; it preserves configuration and tokens. Session rows use the local activity date: `16.04.2027 - Short title (uuid) model folder`. Legacy sessions without a title show `Untitled session`. Resuming loads the complete saved conversation while using the current `MODEL` and working directory. The CLI warns when the originating directory differs. Approval grants do not survive a process restart. Interrupted calls without saved results are marked as having an unknown outcome; they are never automatically replayed. Inspect their effects before retrying. Use one process per session; simultaneous editing of the same session is unsupported.

At the idle prompt, **Ctrl+D** exits cleanly, discarding unsent input (including unfinished multiline input). Saved conversation history remains available. **Ctrl+C** exits with status 130, cancels active model requests and spawned commands, and does not reopen the prompt. Keyboard reporting is restored and late terminal replies are drained before exit. SIGTERM follows the same cleanup path with status 143.

Forwarded **Command+C** is also accepted. If iTerm2 consumes it as Copy, add a profile key mapping for Command+C with **Send Hex Code: `0x03`**, or **Copy or send ^C** to retain copying when text is selected ([iTerm2 key mappings](https://iterm2.com/documentation-preferences-profiles-keys.html)). No global terminal settings are changed by the harness.

At the idle prompt, **Shift+Enter** inserts a plain newline without a continuation prefix; ordinary **Enter** submits all lines as one question. The `@earendil-works/pi-tui` input adapter negotiates Kitty or iTerm2/xterm modifyOtherKeys reporting and parses complete packets, including fragmented sequences. LF, Escape+Enter and enhanced Shift+Enter sequences are accepted. If your terminal sends the same CR for both keys, configure its Shift+Enter binding to send LF or `Esc [13;2u`; the application cannot distinguish identical bytes. Restart an already running harness to load updated key handling.

Clipboard paste through the terminal's Ctrl+V or Command+V shortcut uses bracketed-paste reporting. Single-line text is inserted visibly at the cursor, with terminal controls removed. Pasted text containing LF or CR is kept in a prompt-local memory store and represented only by `{{insert-1}}`, `{{insert-2}}`, and so on. A paste never submits by itself. Enter expands known references in the assembled prompt, clears the store and resets numbering. Before sending, the CLI echoes the complete submitted prompt as one sanitized `input>` line, replacing newline/tab separators with spaces for display only. This echo is visible at every verbosity level and does not interpret Markdown. The model and normal session history receive the expanded text with its original newlines. Ordinary input and unknown references do not produce an extra echo. Unknown or edited references remain literal, and references inside pasted data are not recursively expanded.

Paste references survive Shift+Enter, verbosity changes, and model-picker round trips within the same draft. Submitting any command, exiting, interrupting, or leaving the prompt for session selection discards the store; it is never written separately to disk. Readline history retains the visible reference rather than hidden pasted text, so an old reference cannot retrieve data after submission. This is an input-display feature: expanded text can still appear in model responses, saved session data, and session titles. Terminals must provide bracketed-paste markers; without them, pasted newlines cannot reliably be distinguished from ordinary keyboard input. The harness does not read the system clipboard directly.

At the idle prompt, press **Option+L** (Meta+L, or macOS's composed `¬`) to open a centered, boxed list. Use **Up/Down** to scroll, **Enter** to resume, and **Escape** to cancel. Selection uses an alternate screen and restores the prompt on exit; resizing redraws it. The shortcut is inactive during tool execution and approval prompts. Configure your terminal to send Meta+L if it reserves Option+L for another action. The current session is marked with `●` after its text; the highlight indicates the row you are selecting. Press **Backspace** or **Delete** to request deletion of that row, **Enter** to confirm, or **Escape** to cancel. Confirmation is required even in off mode. The list refreshes after deletion. Deleting the active session also clears its in-memory conversation, preventing it from being saved again accidentally.

At the idle prompt, **Option+M** or **Ctrl+M** opens the same boxed picker for locally installed models. The list comes from the local Ollama `/api/tags` endpoint; no model files or downloads are required. Use Up/Down, Enter to choose, or Escape to cancel. `●` marks the active model after its text. Ordinary Enter still submits a question; Ctrl+M requires distinguishable extended key reporting, so use Option+M if your terminal reports both keys as CR.

Choosing a model is an **explicit persistent action**, unlike the temporary `--model` flag. It changes the current agent and phase workers while preserving conversation history, updates the current session's model, and atomically saves only `MODEL` in `$HOME/.harness/.env` for future starts. Other global settings and project `.env` files are preserved. Existing environment/project `MODEL` overrides still take precedence on future starts. Selecting a model before the first Q&A updates the global default but does not create an empty session. Draft input is restored after choosing or cancelling.

Streaming is disabled by default. Start with `agent-lolo --streaming` or `npm run start -- --streaming` to enable it. In that mode, a TTY-only `thinking.` / `thinking..` / `thinking...` indicator rotates until the first streamed text, thinking or tool-input token. It clears on completion, failure and retries; redirected output stays free of animation. Responses are still assembled completely before rendering Markdown or executing tools.

`npm run test:integration` discovers `*.integration.test.ts` recursively and runs controlled adapter tests, including offline CLI/SDK loopback fixtures, shell/process execution and synthetic authentication plugins. CLI coverage includes off/simple/strict warnings, protected direct/symlink reads, mandatory delete confirmation, ANSI filtering, global startup, UUID persistence/resume, and keyboard session switching. Fixtures require no cloud account or real credentials.

`npm test` and `npm run test:coverage` preload a unit-test guard. For ordinary `*.test.ts` files it rejects real intervals/delays and known external-input operations even when reached through nested methods or imported aliases, and fails the file if production code catches the violation. Use focused extracted functions, narrow injected collaborators, fixed-result mocks, controlled promises/events or mocked timers. Synthetic local file fixtures remain permitted. Real network/subprocess/terminal adapters are tested separately in integration files. The check covers supported runtime APIs on executed paths, not unreachable code or every possible source of blocking. To keep it active in a focused run, use `node --import ./test/support/unit-test-guard.ts --test <test-file>`.

## Harness

- `src/index.ts`: terminal loop, `MODEL`, SDK configuration.
- `src/harness.ts`: conversation history, model/tool loop, and tool-round budget.
- `src/tools.ts`: generic `runTool` and discovered tool registry.
- `src/tools/command.ts`: command contract and validated `defineTool` helper.
- `src/tools/factory.ts`: discovers `*.command.ts` modules and finds commands by name.
- `src/tools/*.command.ts`: calculator, file reading, file writing, and shell commands.
- `test/`: tests mirroring the source folder structure.

Add tools by default-exporting `defineTool({ name, description, schema, run, permission })` from a new `src/tools/*.command.ts` file. The factory discovers the command at startup; no manual registration is needed. The schema supplies both the model's JSON input schema and runtime validation. Handlers may return a string or JSON-serializable data. Unknown tools, invalid input, execution errors, and serialization errors become `tool_result` blocks with `is_error: true`.

The harness stores each assistant response, executes every requested tool sequentially, and appends **one user message containing all tool results** with matching `tool_use_id` values. After `MAX_TOOL_ROUNDS` tool batches (default 10), it pauses with the complete conversation and tool results retained, without an extra model request. A new prompt continues with a fresh round limit. Ordinary failed turns are removed from conversation history; tool side effects are not undone. Model requests time out after ten minutes by default. Set `MODEL_TIMEOUT_MS` in the shared or project configuration to a positive integer in milliseconds (maximum 2147483647). This deadline includes prompt processing and generation in both regular and streaming modes; it does not change shell or preload timeouts. Large repository conversations can take over two minutes to process on a local model, especially after a prompt-cache miss. Generic requests are not retried; the harness can regenerate responses rejected by Ollama for malformed tool-call XML.

```sh
npm run check
npm test
```

Ollama endpoint reference: [Anthropic Messages API](https://docs.ollama.com/api/anthropic-messages).

File paths and shell working directories resolve from the directory where the agent starts. `write_file` replaces files and creates parent directories. `read_file` reads whole UTF-8 files up to 1 MiB or bounded byte/line ranges from larger files. `bash` checks syntax before executing `/bin/bash` with pipefail, defaults to a 30-second timeout (maximum 120 seconds), and limits each output stream to 1 MiB. Prefer `run_check` for verification: executable/args are literal, timeout is at most 20 seconds, and results include status, duration, stdout/stderr and the actual exit code. Managed Unix subprocesses own a process group for cancellation; Windows guarantees cover the direct child only. Nonzero exits and timeouts become error tool results with captured output. These tools run with the Node process’s filesystem and shell permissions.

The model is instructed to reuse file contents already available and read missing or clipped ranges. Identical repeated `read_file` output is sent once per matching path/range and observation sequence: older copies become short references to the latest returned content. Changed contents and operations that might modify files preserve separate observations. Every requested read still checks the filesystem through normal authorization; this is a request projection, not a file cache. Saved `context.json` files retain the complete original history. Each model request also states its effective tool-call batch limit. Standard mode has no batch cap by default; explicit limits remain enforced, and the model is told to wait for results before requesting additional calls.

Architecture and design are documented in [agent.md](../agent.md). Run `npm run test:coverage` to measure all source files and enforce at least 86% global line, branch, and function coverage.

Console output renders Markdown using `marked` and `marked-terminal`, with Chalk labels. The feature lives under `src/features/console/` and plugs into the harness via `features: [createConsoleFeature()]`. Add other features by implementing `HarnessFeature` from `src/features/feature.ts`. Tests mirror the feature folders under `test/features/`. Rendering uses installed packages only and does not fetch remote links or images. Set `NO_COLOR=1` to disable ANSI color output.

Set `VERBOSE=1` in `.env` to log tool names, IDs, and inputs in yellow. At levels 1 and 2, yellow `context>` notices also identify skill and `agent.md` files newly added or updated in context. They show sanitized paths, never file contents, and do not repeat on unchanged tool rounds or turns. A skill selected again after leaving context is announced again; resumed guidance is announced on first inclusion. Set `VERBOSE=2` to also log results and errors in blue. **Option+V** at the prompt or during an active turn cycles verbosity **0 → 1 → 2 → 0** without sending the current draft. The prompt shows `you>` at level 0, `you verbose>` at level 1, and `you verbose2>` at level 2. The change takes effect immediately for tool, usage and phase logs, preserves multiline input, and is never saved to `.env` or session settings. During an active turn, `verbosity> N` confirms the selected level; other typed text is discarded. The shortcut is suspended during approval prompts. Continuation lines remain unprefixed.

`VERBOSE=0` is the default and silences tool logs. `-v` overrides it with level 1; `-vv` selects level 2. CLI overrides affect only the current invocation and never rewrite `.env` files or save verbosity/streaming options in session data. `NO_COLOR` and redirected output disable ANSI styles.

With verbosity 1 or 2 enabled **before the first request**, the harness reports estimated prompt size and first-request wall time. It checks the local `/api/ps` endpoint in parallel to report whether Ollama currently has the model loaded. If not loaded, it explains that weight loading and compute initialization may contribute to the wait. If the probe fails, it says the load status is unknown rather than assuming a cause. Streaming additionally reports measured time to the first generated token. Regular mode waits for the entire response, so no answer appears while generation is still in progress. The bounded status probe never delays the model request and is disabled at verbosity 0 ([Ollama API](https://github.com/ollama/ollama/blob/main/docs/api.md)).

The first prompt immediately reflects the effective `.env` or `-v`/`-vv` setting; Option+V is not required to activate it.

Configure `GUARD_RAILS` in `.env`:

| Mode | Behavior |
| --- | --- |
| `off` | Bypass normal approvals and protected-file restrictions; deletion still asks every time |
| `simple` (default) | Allow read-only tools; ask before writes, deletes, shell commands, and unclassified tools |
| `strict` | Ask before every tool |

Choose `1` (once), `2` (always for this session), or `3` (deny). `y`/`yes` still approves once; blank or unrecognized answers deny. Noninteractive sessions deny calls requiring approval. The default simple-mode list allows file/math reads and the read-only Git, GitHub, and Kubernetes tools; other tools require approval unless explicitly allow-listed or approved for the session. Protected files still need informed approval. New tools default to execution permission unless explicitly classified in `defineTool`.

Each tool keeps metadata and implementation together:

```ts
export default defineTool({
  name: 'example',
  description: 'Explain what this tool does to the model.',
  schema: z.object({ path: z.string().describe('Like src/index.ts') }),
  permission: 'read',
  async run({ path }) {
    return { path };
  },
});
```

The factory exposes Anthropic-compatible `definitions` separately from executable commands. `runTool` finds the command by name, validates input, runs it locally after harness authorization, and returns a `tool_result`.

Use the agent module programmatically:

```ts
import { Agent } from './src/agent.ts';
import { createConsoleFeature } from './src/features/console/index.ts';
import { createGuardRailsFeature } from './src/features/guard-rails/index.ts';

const MODEL = process.env.MODEL ?? 'qwen3.5:9b';
const agent = new Agent({
  model: MODEL,
  features: [
    createGuardRailsFeature({ mode: 'simple', confirm: async () => false }),
    createConsoleFeature(),
  ],
});
await agent.runAgent('Read README.md and summarize it.');
// Reuse the same agent for follow-up turns; agent.messages exposes history.
```

This example denies calls that need confirmation; the CLI supplies an interactive prompt instead. The agent module composes the SDK and existing harness without duplicating the agent loop.

`src/run-tools.ts` extracts batch execution from the agent loop: `runTools(content, { tools, features, executionAllowed })` ignores non-tool content and returns one ordered result for every tool call, including errors. It preserves guard rails and verbose logging; the harness appends all results in one user message.

Tools are organized by domain, with matching folders under `test/tools/`:

- `src/tools/filesystem/`: `read_file`, `write_file`, `list_files`, `edit_file`, `replace_line`, `delete_file`.
- `src/tools/shell/`: `bash`, which executes commands using `/bin/bash`.
- `src/tools/math/`: `calculate`.

The factory discovers command modules recursively. `list_files` lists immediate directory entries including hidden files. `edit_file` replaces exact text in an existing UTF-8 file; ambiguous matches require `replaceAll: true`. In simple mode, reads and listing are allowed; writes, edits, and Bash require approval. Strict mode asks for every tool.

### Read specific lines

Prefer line numbers when inspecting code or preparing a `replace_line` call:

```json
{ "path": "src/pong.ts", "startLine": 345, "endLine": 355 }
```

The endpoints are 1-based and inclusive. The result contains `path`, requested `startLine`, actual `endLine`, `nextLine`, and `lines` entries such as `{ "line": 351, "text": "  this.updateLoopId = null;" }`. Copy only an entry's `text` into `replace_line.expectedText`, preserving its spaces/tabs; copy its `line` into the edit's line number. Returned text has no CR/LF or initial UTF-8 BOM. LF, CRLF, CR and mixed endings count consistently, blank lines are included, and a trailing newline does not invent an extra line.

With only `startLine`, the page defaults to at most 200 lines. With only `endLine`, it starts at line 1. Explicit ranges may contain at most 1000 lines, and total returned line text is limited to 1 MiB. Continue at `nextLine`; null means EOF. An empty file or range beyond EOF returns an empty `lines` array and null `endLine`/`nextLine`.

Line reads stream from the beginning through the same safely opened descriptor and scan at most 64 MiB per request. They reject invalid UTF-8 encountered while scanning, honor cancellation between chunks, and fail rather than return a truncated oversized line/range. Use a smaller range for large output, or legacy byte `offset`/`length` when the scan limit or a single oversized line prevents a line read. Line and byte arguments cannot be combined. Calls with no range retain the existing `{ path, content }` result; byte-range calls retain `offset`/`nextOffset`. Protected-file and symlink/hard-link approval checks apply to every mode. This is not a locked snapshot against concurrent writers.

### Replace one line

Use `replace_line` when the edit targets a known line number; use `edit_file` for an exact text fragment or a multiline block, and `write_file` for whole-file replacement. Shell tools such as `sed` can also edit lines, but the dedicated operation provides validated arguments and a stale-text check without shell quoting.

Read the file first, then supply its 1-based line number and exact current text without the line ending:

Both `expectedText` and `newText` must be a single line: preserve the line's indentation, but omit every CR/LF, including a trailing newline or a preceding blank line. For example, `" \nthis.updateLoopId = null;"` spans two lines and is invalid. Reread the target to confirm its number and indentation; use `edit_file` with exact `oldText`/`newText` when the intended edit spans a block. Validation errors include this recovery guidance and leave the file unchanged.

```json
{
  "path": "src/config.ts",
  "line": 12,
  "expectedText": "const enabled = false;",
  "newText": "const enabled = true;"
}
```

`replace_line` changes only that existing line's content and preserves LF, CRLF or CR separators, mixed endings, a final newline, and any initial UTF-8 BOM. Text arguments cannot contain CR/LF. Empty `newText` clears the content without removing any separator; clearing an unterminated last line leaves the file ending at the preceding separator, or empty when it was the only line. A trailing newline is not an extra editable line, and an empty file has no lines. Input and resulting files are limited to 1 MiB; invalid UTF-8, a missing line or mismatched `expectedText` fails before writing. The result is `{ "path": "<resolved path>", "line": 12, "changed": true }`; identical text returns `changed: false`.

The tool declares write permission, requires the normal approvals in simple/strict modes, and uses existing protected-file, symlink, opened-descriptor and Linux hard-link checks. Off mode retains its existing policy. Writes use the checked file descriptor and preserve the file's permissions; they are in-place, not an atomic rename or a transaction against concurrent writers. `expectedText` checks the line read by the operation but cannot prevent another process changing the file afterward.

Task guard rails also bound model work:

```dotenv
MAX_STEPS=25
MAX_TOOL_ROUNDS=10
MAX_TOKENS=300000
```

These limits apply to each user prompt across all model/tool rounds. `MAX_TOKENS` counts reported input plus output (including cached input), while the programmatic `maxTokens` option limits output per response. On reaching a cap, the agent pauses, preserves history, and blocks pending tools. Send a new prompt to continue with a fresh budget. Token checks happen after responses, so a single response can cross the threshold; further work is stopped. Budgets apply in every approval mode. Programmatic options are `maxSteps`, `maxToolRounds`, `maxTaskTokens`, and optional `maxTaskMs`. The CLI sets `MAX_TASK_MS=300000` by default; it includes approval waits and phase work. Compaction never renews cumulative limits, and exhausted budgets do not permit further summary calls. Both profiles default to `MAX_REPEATED_FAILURES=3`; failed verification attempts consume that allowance across successful edits or renamed targets. `MAX_TOOL_ROUNDS` must be a positive safe integer. One round is a model response containing tool calls; all calls in that batch run sequentially before counting the round. The harness pauses immediately after the last permitted batch and checkpoints its results. This limit is independent of model-step and token budgets, which can stop work sooner. Phase workers inherit the round limit with a fresh counter per phase; their model calls still consume the shared root budget. Paused history remains in memory; disk checkpoints follow the usual rule that new sessions are not saved until the first successful Q&A.


Tool approval choices:

- **Allow once** (`1`, `o`, `once`, `y`, `yes`): execute this call; ask again next time.
- **Always for this session** (`2`, `a`, `always`): allow identical calls (tool, arguments, working directory and protected-file details) until the agent process exits. Protected-file grants are separate, and deletion always requires allow once.
- **Deny** (`3`, blank, or another answer): skip execution and return an error result; remember the denial for identical calls until process exit.

Session decisions are recorded as SHA-256 hashes and `always`/`deny` choices, without raw arguments, one per line in `$HOME/.harness/manual-tools.txt`. This file is ignored by Git and reset at startup; old approvals are not loaded. Editing it during execution does not grant permission.

`$HOME/.harness/allow-simple-tools.txt` is the persistent simple-mode allow list. It defaults to `calculate`, `list_files`, and `read_file`. Use one exact tool name per line; blank lines and `#` comments are allowed. The file is loaded at startup and replaces simple-mode metadata defaults. Adding a name explicitly allows that tool without asking in simple mode, including write or shell tools. Strict mode ignores this list but respects approvals granted for the current session. Missing files are created automatically; malformed configuration fails startup.

For longer coding sessions, prefer `own`: `none` sends the full history without client-side summarization/clipping. Choose `COMPACT_AT` below the actual context window shown by `ollama ps`; the default 90,000 is unsuitable for a 16k window. For a **configured 64k context**, a starting proposal is `CONTEXT_STRATEGY=own`, `COMPACT_AT=40000`, and `MAX_RESULT=8000`. Increasing context consumes memory; Ollama recommends at least 64k for coding agents ([Ollama context guidance](https://docs.ollama.com/context-length)). Compaction cannot shrink system/tool/guidance instructions or the exact active task and latest tool exchange, so keep project guidance concise and retain headroom for output. This is guidance, not an automatic configuration change.

Configure context handling in `.env`:

```dotenv
CONTEXT_STRATEGY=own
COMPACT_AT=90000
MAX_RESULT=12000
```

| Strategy | Behavior |
| --- | --- |
| `none` | Full history, no local clipping or compaction |
| `own` | Clip tool results and summarize older turns or tool exchanges during a long task; keep the full transcript in memory |

Only `none` and `own` are supported. Existing `CONTEXT_STRATEGY=ollama` configurations must change to `none` to preserve their behavior. Ollama's Messages API is stateless: `none` resends history and does not automatically summarize it. No unsupported beta compaction/cache options or cloud requests are added. Configure the local model's context window in Ollama separately. For `own`, lower `COMPACT_AT` to suit that window; it is an approximate token threshold and should leave room for the summarization request. Summary calls count against task budgets.

Threshold compaction also works within one long user task; it does not require three manual prompts or an exhausted task budget. It preserves the exact active task and latest tool exchange, summarizes older exchanges, and reuses the resulting projection until sufficient new history accumulates. Ordinary model usage conservatively adjusts the byte-based threshold estimate when reported prompt tokens are higher; this is a scheduling estimate, not a tokenizer or a guarantee that a request fits the model window. Summary requests do not recalibrate it. Failure diagnosis and configured repeated-failure limits identify operations independently of `task_description`, argument key order and shell timeouts, so changing console descriptions cannot hide a failing retry. Existing configured limits and saved transcripts remain intact.

Long tool results include a clipping note. Prefer `read_file` with inclusive `startLine`/`endLine` and continue at `nextLine`. Byte `offset`/`length` with `nextOffset` remains available as a separate mode. Usage logs show reported prompt/cache/output tokens and zero local API charge, excluding hardware costs.

Phased agents split substantial work into bounded parts:

```dotenv
PHASES=1
MAX_PHASES=10
PHASE_MAX_STEPS=12
PHASE_MAX_TOKENS=300000
```

With phases enabled, the lead gets `run_phase({ name, brief })`. It plans the work, gives each fresh agent a self-contained brief, checks the returned note, and aggregates the result. Every phase starts with empty history and ends with a note of at most five lines: what it did, what it found, and what remains. Phase output is indented in the terminal.

Phase workers share the same local model, base tools, guard rails, and session approvals; context/summary state is fresh. Workers cannot delegate further. Phase calls and their compaction calls consume both the phase budget and the lead's overall `MAX_STEPS`/`MAX_TOKENS` budget. For long jobs, raise the overall step cap accordingly (for example `MAX_STEPS=150`); the default of 25 remains in force. `MAX_PHASES` applies separately to each user task. Tool failures and phase pauses return errors, not successful completion notes.

In simple mode, `run_phase` itself requires approval unless explicitly allow-listed or approved for the session. Approval to delegate does not approve the worker's write, edit, or Bash commands. Strict mode checks both delegation and worker tools. Set `PHASES=0` to disable delegation. Programmatic callers use `new Agent({ phases: true, maxPhases: 10, phaseMaxSteps: 12 })`; `system` can supply a custom base instruction.


Optional outgoing XML validation:

```dotenv
VALIDATE_XML=false
```

Set `VALIDATE_XML=true` to check standalone XML documents and explicitly fenced `xml` snippets anywhere in an outgoing request before sending it. Malformed XML reports its request location and stops that request. The validator is loaded lazily; false skips validation entirely. Ordinary prose mentioning XML tags is left alone. Programmatic callers can set `validateXML: true` on Agent.

Anthropic-compatible requests themselves are JSON. The Qwen error `XML syntax error ... <function> ... </parameter>` can originate from model-generated tool syntax **inside Ollama**, after sending. Client-side XML validation cannot prevent that output failure. The harness recognizes only that specific HTTP 500 parser error and regenerates the failed response up to twice with a corrective instruction and deterministic sampling. Completed tool results stay in history; tools are not replayed by the retry mechanism. Every attempt consumes a model step, and persistent failures pause with history retained. Generic server/network errors are not retried. Failed server generations do not expose token usage, so their token cost cannot be measured from the response.

The agent checks local Ollama before displaying its first prompt. Startup fails if the server cannot be reached or `MODEL` is absent from `/api/tags`; it never downloads a missing model automatically. Programmatic agents check before their first real SDK request too. After this quick availability/model check, it starts an empty `/api/generate` request in the background with the effective model and `keep_alive: -1`. The prompt appears immediately; the first question waits for that shared preload to finish before inference. No empty conversation or session is created by warming up. Model-picker changes start a new background preload and cancel an obsolete in-flight one. Exiting cancels pending loads, and preload failures stop clearly without sending a question. Help/list/clean commands do not preload models. Verbose startup logs identify the background load; no success message interrupts a draft while typing. The two-minute preload timeout and retention request do not change Ollama server configuration or override later explicit API retention settings.

When `GUARD_RAILS=off`, startup displays a **red warning** that tool approvals are disabled. `NO_COLOR` and redirected output keep the message readable without ANSI styling.

Additional domains:

| Domain | Tools |
| --- | --- |
| Git | `git_status`, `git_diff`, `git_log`, `git_add`, `git_commit`, `git_push` |
| GitHub | `gh_pr_list`, `gh_pr_view`, `gh_pr_create`, `gh_issue_list`, `gh_issue_create` |
| Kubernetes | `k8s_context`, `k8s_get`, `k8s_describe`, `k8s_logs`, `k8s_apply`, `k8s_delete` |

Each command has an explicit schema, a fixed executable/argument vector, bounded output, timeout, and read/write/delete permission. Remote writes still pass through the approval gate. Read-only operations are included in the default simple-mode list. Existing user-customized lists are preserved. Git diffs target one explicitly named safe file with external diff/text conversion disabled; staging requires explicit regular files; commits check staged paths; pushes support GitHub HTTPS/SSH remotes via HTTPS credentials, without force/deletion refspecs. Kubernetes reads use an allow list of resource types and exclude Secrets; delete requires a specific resource and name.

Remote authentication is performed only when a remote tool runs:

- GitHub tools and `git_push` use `gh auth login --web` when authentication is needed. Credentials are kept in `$HOME/.harness/tokens/github/hosts.yml`, with an isolated `GH_CONFIG_DIR`. Ambient token environment variables are ignored in favor of this browser-login store. Tokens are not returned as tool results or embedded in remote URLs.
- Kubernetes uses the selected kubeconfig context's existing exec/browser-login plugin. A private derived kubeconfig wraps that plugin and captures returned ExecCredential data in `$HOME/.harness/tokens/kubernetes/`. Valid unexpired credentials are reused; expired credentials invoke the plugin again. The original kubeconfig is left unchanged. This supports exec-plugin authentication, not arbitrary static-token contexts; install and configure your browser-login plugin first. Provider plugins may also maintain their own refresh-token cache.

`$HOME/.harness/tokens/` is outside repositories and treated as protected by file tools. Access requires approval in simple/strict modes; off permits it as explicitly configured. On Unix, token directories use mode 0700 and credential files 0700. On Windows, access also depends on the directory's Windows ACLs. These are local plaintext credential stores; they are not encrypted vaults. Install `git`, `gh`, `kubectl`, and your existing Kubernetes login plugin on PATH before using the corresponding tools.

File tools classify known credential/system paths across Linux, macOS, and Windows, including SSH/cloud/kube credentials, `.env` secrets, keychains, Windows registry/credential stores, and harness tokens. In `simple` and `strict`, protected access asks before reading, including resolved symlink targets. The default read allow list cannot silently approve it. Normal always-allow grants do not authorize protected reads; an explicit always grant from a protected-file prompt does so only for the identical call and informed path in this process. In `off`, those file restrictions are bypassed. Linux still inspects the actual opened descriptor and identifies hard links so guarded modes can request informed approval. OS permissions and regular-file/tool-size constraints still apply.

Use `delete_file({ path, recursive: false })` to remove a local file or symlink; directory deletion requires `recursive: true`. Deletion operations and recognized shell deletion commands always require a fresh allow-once decision, including in off mode. Always-allow and simple-mode lists do not bypass deletion approval. Denial leaves the file unchanged. A symlink is unlinked without deleting its target. These are application checks, not a process sandbox: arbitrary executables, Git hooks, or obfuscated shell code can perform operations the harness cannot infer.

## Terminal output security

Untrusted terminal controls are removed before Markdown parsing and at every console display writer. Screen clearing, cursor movement, alternate screens, terminal queries, OSC clipboard/title/hyperlinks, DCS/APC payloads, conceal/blink codes, unsafe control characters, and bidi spoofing controls are stripped. Browser/login diagnostics use a stateful filter so controls split across subprocess chunks cannot reach the terminal. Supported library-generated SGR colors/text styles remain; Chalk and ansi-styles generate formatting, and output is reset after styled writes.

## Contributor and security documentation

Read [AGENTS.md](AGENTS.md) for future coding instructions, [skills.md](skills.md) for feature/tool/new-harness workflows, [agent.md](../agent.md) for design, and [security_best_practices_report.md](security_best_practices_report.md) for the security review, remediations and remaining boundaries. Programmatic agents install a fail-closed approval feature when the caller does not provide an authorization feature; provide an explicit confirmation implementation for guarded writes.


### Executing scripts without avoidable quoting errors

Use `run_check` with an executable and literal args for verification: for example `npm` with `["test", "--", "--runInBand"]` only when that runner supports the option, or `node` with `["--check", "script.mjs"]` for JavaScript syntax. Inspect the project's existing scripts first. A TypeScript type check is a separate compiler operation; parsing or stripping types is not type checking. Choose ESM/CommonJS explicitly for JavaScript, and use Python's parser/compiler before executing a Python script when appropriate.

Separate Bash, Python and JavaScript execution tools can remove shell quoting and module-mode ambiguity, but cannot guarantee zero compilation or runtime errors. Prefer thin language-specific adapters over one shared managed runner, with source passed through stdin or a checked file, explicit cwd and arguments, bounded execution, and truthful status. Keep Bash for orchestration. Never generate a nested Python/JavaScript script through multiple shell quoting layers merely to run a check. These adapters are implemented as `run_python` and `run_javascript`; see [inputs, examples, validation and execution limits](script-runners.md). They use mandatory syntax validation and one shared timeout before returning the real execution outcome.


## Session telemetry

`agent-lolo --telemetry <uuid>` reports the saved session's timing/usage metadata without Ollama. `TELEMETRY=1` enables CLI recording by default; zero disables future metadata writes. Events stay separate from context.json and preserve deferred session creation, private permissions and complete tool history. Reports distinguish unknown usage, summary requests, first-token availability and phase timing without double-counting. See [session telemetry](session-telemetry.md) for fields, retention and privacy boundaries.
