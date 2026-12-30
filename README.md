# agent-lolo

A TypeScript coding agent powered by local Ollama models, running directly on Node.js 26. Includes file, shell, Git, GitHub and Kubernetes tools, approval controls, persistent sessions and optional phase workers.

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
agent-lolo --model qwen3.5:9b --guard-rails strict
agent-lolo --streaming -v
agent-lolo --list
agent-lolo -s <uuid>
```

**Enter** submits; **Shift+Enter** adds a newline. **Option+L** opens sessions, **Option+M** selects and saves a model, and **Option+V** cycles verbosity at the prompt or during an active turn (except approval prompts). Use `/exit`, Ctrl+D or Ctrl+C to quit. Extended shortcuts depend on terminal key reporting.

Multiline clipboard pastes appear as `{{insert-1}}`, `{{insert-2}}`, etc. Enter expands them and echoes the full prompt as one `input>` console line before sending; the model still receives the original newlines. Pasted newlines never submit the prompt. Single-line pastes stay visible, and the temporary paste store resets after each command.

Configuration and saved sessions live in `$HOME/.harness` (override with `HARNESS_HOME`). Project `.harness/.env` overrides home defaults; process environment and temporary CLI flags take precedence. Sessions save after the first successful Q&A. The agent reads the current repository's `agent.md` as project guidance.

Use `-v` or `-vv` for yellow notices when skills or `agent.md` are added or updated in context.

## Approvals

`GUARD_RAILS=simple` is the default: ordinary read tools are allowed; writes and shell commands require approval. Protected reads require informed approval. `strict` asks for every tool unless explicitly approved for the session. `off` bypasses normal approvals and protected-file restrictions.

Deletion operations and recognized shell deletion commands always require fresh confirmation, including in off mode. These controls are application checks, not an OS sandbox. Tools run with your account's permissions, and saved sessions can contain sensitive output.

Set `MAX_TOOL_ROUNDS=10` in your `.env` to cap tool batches per question. Reaching the limit pauses with conversation and tool results preserved; send a new prompt to continue.

Skills for TypeScript workflows, README/`.gitignore` maintenance, systematic debugging and Git/GitHub operations are selected at each new prompt. Add repository overrides in `skills/skill-*.md`, or name a skill explicitly, such as `$readme`, `$git-workflow` or `$github-pull-requests`. See the [skill format and selection rules](skills.md#runtime-markdown-skills). Set `SKILLS=0` to disable automatic loading.

## Development and documentation

```sh
npm run check
npm test
npm run test:coverage
```

Unit tests reject real timers and known external-input APIs throughout executed calls, including nested methods. Use injected fixed results or mocked timers; controlled adapter fixtures belong in `*.integration.test.ts` and run with `npm run test:integration`.

- [Detailed README](readme-detailed.md): full configuration, sessions, shortcuts, tools, authentication and security boundaries.
- [Line-based file tools](readme-detailed.md#read-specific-lines): inspect numbered ranges and replace a line with an expected-text check.
- [Architecture](agent.md), [extension workflows](skills.md), and [contributor instructions](AGENTS.md).
- [Security review](security_best_practices_report.md).
- [GitHub repository](https://github.com/lolo8304/agent-lolo).

Thanks to **Tejas Kumar** for [How to Build a Coding Agent Harness From an Empty Loop](https://tej.as/blog/how-to-build-a-coding-agent-harness), which inspired this project's harness design.
