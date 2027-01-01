# agent-lolo

A TypeScript coding agent powered by local Ollama models, running directly on Node.js 26. Includes file, shell, Git, GitHub and Kubernetes tools, approval controls, persistent sessions and optional phase workers.

## Installation prerequisites

Install the tools for the workflows you intend to use and make their executables available on `PATH` in the terminal that starts the agent.

| Prerequisite | When needed | Verification |
| --- | --- | --- |
| **Node.js 26 or newer** and **npm** | Required to run the harness, install dependencies and run checks. TypeScript runs through native Node type stripping; no separate TypeScript runtime or global `tsc` is needed. | `node --version` and `npm --version` |
| **Ollama** and a locally installed tool-capable model | Required for inference. Default model: `qwen3.5:9b`; default endpoint: `http://localhost:11434`. No cloud API key is required. | `ollama --version` and `ollama list` |
| **Bash at `/bin/bash`** | Required for the harness's `bash` tool. Your interactive shell can still be zsh. | `/bin/bash --version` |
| **Git** | Cloning this repository, Git tools and bootstrap workflows. | `git --version` |
| **ripgrep (`rg`)** | Recommended for repository searches and shell workflows that invoke `rg`; not required for core startup. | `rg --version` |
| **Python 3 (`python3`)** | `run_python` and Bash tasks using Python; not required for core startup. | `python3 --version` |
| **GitHub CLI (`gh`)** | GitHub tools and authenticated `git_push`. Browser login is initiated by the harness when needed. | `gh --version` |
| **Kubernetes CLI (`kubectl`)**, kubeconfig and its existing login/exec plugin | Kubernetes tools. Configure the intended context and install its provider-specific authentication plugin first; supported authentication uses exec plugins. | `kubectl version --client` and `kubectl config current-context` |

A writable checkout is needed for development. Runtime configuration, sessions and authentication state need a writable `$HOME/.harness` directory, or an explicitly configured `HARNESS_HOME` outside repositories. Existing home configuration is preserved.

Model memory and disk requirements depend on the selected model and context size. Ensure Ollama can load that model on your machine; the harness does not automatically download a missing model. Package/model downloads need internet access during setup. Model requests remain on local loopback Ollama; GitHub and Kubernetes tools need access to their selected services when used.

### macOS

Install [Homebrew](https://brew.sh/) if you want to use the package commands below. Follow its printed shell setup instructions so `brew` and installed commands are on `PATH`; reopen your terminal afterward if necessary.

```sh
# Git and the recommended search tool
brew install git ripgrep

# Optional: Python tasks, GitHub tools and Kubernetes tools
brew install python gh kubectl
```

Install **Node.js 26+ with npm** using a Node version manager or the [Node.js downloads](https://nodejs.org/en/download). Verify the major version is at least 26 rather than relying on the OS's existing Node version.

Install [Ollama for macOS](https://ollama.com/download/mac) and launch it. macOS already provides `/bin/bash`; scripts must account for its potentially older version and BSD command-line utilities. Installing another Bash through Homebrew does not change the harness's fixed `/bin/bash` shell.

### Linux

Install Git, Bash and the optional workflow tools with your distribution's package manager. For example:

```sh
# Debian / Ubuntu: Git, Bash, search and Python tasks
sudo apt update
sudo apt install git bash ripgrep python3

# Fedora: equivalent packages
sudo dnf install git bash ripgrep python3
```

Use only the commands for your distribution. Install **Node.js 26+ with npm** from the [Node.js installation options](https://nodejs.org/en/download); a distribution's default Node package may be older. Install [Ollama for Linux](https://ollama.com/download/linux) and start its local service. If no service is running, `ollama serve` starts one in the foreground; keep that terminal open.

For optional integrations, follow the [GitHub CLI installation instructions](https://github.com/cli/cli#installation) and [kubectl installation instructions](https://kubernetes.io/docs/tasks/tools/). Kubernetes authentication plugins depend on your cluster provider and are installed separately.

### Prepare Ollama and verify setup

With Ollama running, explicitly download the chosen model once:

```sh
ollama pull qwen3.5:9b
ollama list
node --version
npm --version
/bin/bash --version
```

`ollama pull` is a user-run setup step; startup never pulls models automatically. To choose another installed tool-capable model, set `MODEL` to its exact name. Keep `OLLAMA_BASE_URL` on a local loopback address.

Clone and install the project:

```sh
git clone https://github.com/lolo8304/agent-lolo.git
cd agent-lolo
npm ci
npm run check
npm start
```

For an existing checkout, start with `cd /path/to/agent-lolo` and skip cloning. `npm ci` installs the committed lockfile, including development dependencies needed for checks and tests. Native build tools are only needed if an added dependency requires compilation. Dependencies for generated projects or individual Python tasks are separate from the harness installation and must be checked for that task.

No global TypeScript installation, Anthropic API key, Docker or Podman is required for the current core CLI. Install optional tools only for the workflows that use them. For GitHub authentication, let the harness use its isolated browser-login store; an ambient `gh auth login` session or token is not a substitute. See [authentication details in the detailed README](docs/readme-detailed.md).

## Quick start

Requires **Node.js 26+**, a running **Ollama** server, and an installed tool-capable model. The default is `qwen3.5:9b`; missing models are never downloaded automatically.

```sh
npm install
npm start
```

Choose another installed model with `MODEL=llama3.1:8b npm start`. Copy [`.env.example`](.env.example) to `.env` for configuration options.

To install the CLI globally and use it from any repository:

```sh
npm run install:global
cd /path/to/your/repository
agent-lolo
```

Keep this checkout available; reinstall after moving it.

## Everyday use

```sh
agent-lolo --help
agent-lolo --command "Explain this repository"
agent-lolo -c "Fix the failing tests"
agent-lolo --profile local-small --model qwen3.5:9b --guard-rails strict
agent-lolo --streaming -v
agent-lolo --list
agent-lolo -s <uuid>
```

`--command "<text>"` (or `-c "<text>"`) submits the first prompt automatically after startup, then keeps the interactive session open. Combine it with `-s <uuid>` to continue a saved session.

**Enter** submits; **Shift+Enter** adds a newline. **Option+L** opens sessions, **Option+M** selects and saves a model, and **Option+V** cycles verbosity at the prompt or during an active turn (except approval prompts). Use `/exit`, Ctrl+D or Ctrl+C to quit. Extended shortcuts depend on terminal key reporting.

Multiline clipboard pastes appear as `{{insert-1}}`, `{{insert-2}}`, etc. Enter expands them and echoes the full prompt as one `input>` console line before sending; the model still receives the original newlines. Pasted newlines never submit the prompt. Single-line pastes stay visible, and the temporary paste store resets after each command.

Configuration and saved sessions live in `$HOME/.harness` (override with `HARNESS_HOME`). Shared `.env` settings load first, then the selected `.env.standard` or `.env.local-small` overlays them. Home, current-project and optional project `.harness/` files are supported; process variables and run-only CLI flags take precedence. Choose the profile with `--profile <name>` or `EXECUTION_PROFILE` in the shared `.env`. Sessions start saving at the first nonempty assistant text response, including responses that also call tools. Every later model response and individual tool result is an atomic checkpoint in `context.json`. The agent reads the current repository's `agent.md` as project guidance.

Use `-v` or `-vv` for yellow notices when skills or `agent.md` are added or updated in context.

## Approvals

`GUARD_RAILS=simple` is the default: ordinary read tools are allowed; writes and shell commands require approval. Protected reads require informed approval. `strict` asks for every tool unless explicitly approved for the session. `off` bypasses normal approvals and protected-file restrictions.

Deletion operations and recognized shell deletion commands always require fresh confirmation, including in off mode. These controls are application checks, not an OS sandbox. Tools run with your account's permissions, and saved sessions can contain sensitive output.

Set `MAX_TOOL_ROUNDS=10` in your `.env` to cap tool batches per question. Reaching the limit pauses with conversation and tool results preserved; send a new prompt to continue.

Skills for TypeScript workflows, README/`.gitignore` maintenance, systematic debugging and Git/GitHub operations are offered in a compact catalog at each new prompt. The model loads relevant workflows with `read_skill`; explicit skill mentions load automatically. Trigger phrases are optional hints. Add repository overrides in `skills/skill-*.md`, or name a skill explicitly, such as `$readme`, `$git-workflow` or `$github-pull-requests`. See the [skill format and selection rules](docs/skills.md#runtime-markdown-skills). Set `SKILLS=0` to disable the skill catalog and loader.

## Development and documentation

Use `$typescript-bootstrap` for tested CLI argument/status/path examples, early Git verification and a check/build/test/run checkpoint before expanding the project.

Use `$bash-task` to plan and execute sequential shell commands, `rg` repository searches and `python3` snippets. For repository search: `Use $bash-task to find defineTool declarations in src/ with rg and report filenames and line numbers.` For example: `Use $bash-task to inspect the supplied CSV with python3 and report invalid rows.` It uses the existing approved `bash` tool, checks prerequisites and failures, and does not install Python automatically. See [the implementation plan](docs/bash-task-implementation-plan.md).

Run `MODEL=qwen3.5:9b node scripts/benchmark-bootstrap.ts` for three fresh temporary bootstrap trials with independent verification, normal session checkpoints and request/token traces; see [the benchmark guide](docs/skills.md#bootstrap-benchmark).

```sh
npm run check
npm test
npm run test:coverage
```

Unit tests reject real timers and known external-input APIs throughout executed calls, including nested methods. Use injected fixed results or mocked timers; controlled adapter fixtures belong in `*.integration.test.ts` and run with `npm run test:integration`.

- [Detailed README](docs/readme-detailed.md): full configuration, sessions, shortcuts, tools, authentication and security boundaries.
- [Line-based file tools](docs/readme-detailed.md#read-specific-lines): inspect numbered ranges and replace a line with an expected-text check.
- [Architecture](agent.md), [extension workflows](docs/skills.md), and [contributor instructions](docs/AGENTS.md).
- [Pong-react session analysis](docs/pong-react-session-analysis-2027-01-01.md) and [prioritized reliability action plan](docs/pong-react-reliability-action-plan.md).
- [Security review](docs/security_best_practices_report.md).
- [GitHub repository](https://github.com/lolo8304/agent-lolo).

Thanks to **Tejas Kumar** for [How to Build a Coding Agent Harness From an Empty Loop](https://tej.as/blog/how-to-build-a-coding-agent-harness), which inspired this project's harness design.

To inspect a running saved session, run `./debugger.sh`, then choose its number
from the list of dates, names and IDs. Or run `./debugger.sh <session-uuid>`.
Use `./debugger.sh --context <filename>` to follow an explicit session context JSON
file directly, without the picker. Relative filenames resolve from your current
directory; the file is reread on every poll, including after atomic replacement.
The read-only viewer uses `$HARNESS_HOME/sessions` (default `~/.harness/sessions`)
and rereads `context.json` every 250ms. By default it prints changed user and agent
text. Add `-v` for tool requests or `-vv` for all saved blocks, including thinking
and tool results with IDs and error markers. Requests are yellow, results blue,
and user/agent text white on a terminal; `NO_COLOR` or piped output disables color.
For example: `./debugger.sh -vv --context ./context.json`. While following a
session, press `v` to cycle normal → `-v` → `-vv` → normal for subsequent updates;
the current level is printed without replaying history. It shows
existing history first; Ctrl+C stops it. Updates reflect saved checkpoints, not
individual streamed tokens. New sessions appear after their first nonempty assistant text response;
subsequent responses and individual tool results are checkpointed immediately. Hidden thinking is available only if recorded; redacted blocks stay redacted.
Intermediate checkpoints replaced between polls cannot be recovered.

With `CONTEXT_STRATEGY=own`, context compaction reduces outgoing requests while retaining the complete transcript. Compaction never refunds task tokens, model steps or tool rounds; summaries and retries consume the same cumulative allowance. At a limit the agent pauses with results preserved. Each new manual prompt starts a fresh task budget. The CLI also enforces `MAX_TASK_MS=300000` (five minutes), including approval waits and phase work; a deadline cancels pending requests and managed commands. Programmatic callers can set `maxTaskMs` explicitly.

Use `run_python` and `run_javascript` for inline programs with syntax validation before execution, literal arguments and a shared 20-second deadline. JavaScript supports explicit ESM/CommonJS modes. See [script runner inputs, examples and limits](docs/script-runners.md).

Use `run_check` for tests, type checks and builds: pass an executable, literal argument array, working directory and stable target name. It captures the actual exit status and both output streams, enforces at most 20 seconds, and reports passed/failed/timed_out/cancelled. A successful command is not proof that tests were discovered. Bash checks syntax before execution, enables pipefail and rejects the incident's malformed heredoc closing form. Both profiles stop after three failed verification attempts or three repeated identical tool failures by default (`MAX_REPEATED_FAILURES`). Successful edits do not renew that allowance.

Permission prompts remember “always” and “deny” for identical calls in the current process, keyed by a SHA-256 hash of the tool, arguments, working directory and protected-file details. “Once” asks again; deletion always needs fresh confirmation.

Saved summaries are reused before checking `COMPACT_AT`; ordinary tool rounds below that threshold do not trigger another summary. Later compactions use the prior summary plus newer history, while `context.json` retains the complete transcript. `SUMMARY_TOKENS=1024` controls the summary output cap (programmatic `summaryTokens`); summaries are instructed to aim below that cap. Lower values such as `768` can compress further, with less room for detail. System instructions, tool definitions and the preserved recent exchange still occupy context.

## Session timing and usage

Run `agent-lolo --telemetry <session-uuid>` to inspect model/tool/approval/checkpoint/skills time, token growth, retries, summaries, selected skills and effective configuration. Reports work without Ollama and mark missing historical metrics as unavailable. Metadata is stored separately from transcripts, bounded to 8 MiB per session, with no prompt/tool payloads. Set `TELEMETRY=0` to disable future recording. See [telemetry fields, privacy and timing limits](docs/session-telemetry.md).

## Small local models

Run `npm start -- --profile local-small` (or `agent-lolo --profile local-small`) for a smaller tool set, bounded request/output sizes, repeated-failure pauses and execution evidence. Profile settings live in `.env.standard` and `.env.local-small`; shared settings and the default `EXECUTION_PROFILE` live in `.env` (see `.env.example`). Profile files override shared file values, so small-model limits no longer need to be repeated in the shared file. Configure and verify Ollama's actual context allocation before using the 16K small profile.

See [configuration, implementation and limitations](docs/local-small-model-optimization.md) and [evaluation results](docs/optimization-evaluation.md). Run `npm run evaluate:small -- --trials=3` for deterministic harness comparisons, or add `--local` for immutable-fixture evaluations with the installed `MODEL`. These fixtures complement the existing end-to-end bootstrap benchmark.

### Verify skills

Run `npm run verify:skills` to validate the bundled and current project's recognized skill catalog without a model or executing its instructions. Run `npm run evaluate:skills -- --trials=3` for deterministic checks of explicit skill guidance and model-selected loading through the real loader; add `--local` to evaluate the installed `MODEL`. The workflow fixtures require an actual calculation after loading, so repeating a verification code alone cannot pass. See [skill verification](docs/skills.md#verifying-skills).

Skill catalog entries now show whether guidance is already loaded for the current turn. The default completion instructions direct the model to answer once the requested work is verified, reducing redundant skill loads, calculations and shell calls. See the [standard-profile regression results](docs/optimization-evaluation.md#standard-profile-skill-fix).

### Trusted workflow completion

Programmatic callers can pass `workflow: { verify(context) { /* trusted postconditions */ } }` to `Agent`. Checks inspect a snapshot of retained results; after they succeed, the next budgeted model request offers no tools. Unexpected final tool calls are blocked, checkpointed and scored as failures. Skill evaluations enable this contract for their explicitly defined workflow. Ordinary tasks remain model-led unless the application supplies completion checks. See [the completion contract](docs/standard-skill-completion-plan.md).

Task progress: [AL-06 scope, evidence and completion contract](docs/task-progress.md). CLI supports `--task-mode auto|analysis|verify|change`.
