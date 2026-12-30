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

Configuration and saved sessions live in `$HOME/.harness` (override with `HARNESS_HOME`). Project `.harness/.env` overrides home defaults; process environment and temporary CLI flags take precedence. Sessions start saving at the first nonempty assistant text response, including responses that also call tools. Every later model response and individual tool result is an atomic checkpoint in `context.json`. The agent reads the current repository's `agent.md` as project guidance.

Use `-v` or `-vv` for yellow notices when skills or `agent.md` are added or updated in context.

## Approvals

`GUARD_RAILS=simple` is the default: ordinary read tools are allowed; writes and shell commands require approval. Protected reads require informed approval. `strict` asks for every tool unless explicitly approved for the session. `off` bypasses normal approvals and protected-file restrictions.

Deletion operations and recognized shell deletion commands always require fresh confirmation, including in off mode. These controls are application checks, not an OS sandbox. Tools run with your account's permissions, and saved sessions can contain sensitive output.

Set `MAX_TOOL_ROUNDS=10` in your `.env` to cap tool batches per question. Reaching the limit pauses with conversation and tool results preserved; send a new prompt to continue.

Skills for TypeScript workflows, README/`.gitignore` maintenance, systematic debugging and Git/GitHub operations are offered in a compact catalog at each new prompt. The model loads relevant workflows with `read_skill`; explicit skill mentions load automatically. Trigger phrases are optional hints. Add repository overrides in `skills/skill-*.md`, or name a skill explicitly, such as `$readme`, `$git-workflow` or `$github-pull-requests`. See the [skill format and selection rules](skills.md#runtime-markdown-skills). Set `SKILLS=0` to disable the skill catalog and loader.

## Development and documentation

Use `$typescript-bootstrap` for tested CLI argument/status/path examples, early Git verification and a check/build/test/run checkpoint before expanding the project.

Run `MODEL=qwen3.5:9b node scripts/benchmark-bootstrap.ts` for three fresh temporary bootstrap trials with independent verification, normal session checkpoints and request/token traces; see [the benchmark guide](skills.md#bootstrap-benchmark).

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

With the default `CONTEXT_STRATEGY=own`, reaching `MAX_TOKENS`, `MAX_STEPS` or `MAX_TOOL_ROUNDS` automatically summarizes older context and continues. The active token counter resets to the estimated compressed request size, including system instructions and tools. The full session transcript stays intact. Every successful new compaction also resets the step and tool-round counters and prints a yellow `context> compressed; counters reset: ~N tokens, 0 steps, 0 tool rounds.` notice, including at `VERBOSE=0`. Reusing a cached summary does not reset counters. Recovery summary calls may pass exhausted limits and still report usage. If compaction fails or cannot fit within the allowance, the agent pauses with its history preserved. `none` retains limit pauses.

Permission prompts remember “always” and “deny” for identical calls in the current process, keyed by a SHA-256 hash of the tool, arguments, working directory and protected-file details. “Once” asks again; deletion always needs fresh confirmation.

Saved summaries are reused before checking `COMPACT_AT`; ordinary tool rounds below that threshold do not trigger another summary. Later compactions use the prior summary plus newer history, while `context.json` retains the complete transcript. `SUMMARY_TOKENS=1024` controls the summary output cap (programmatic `summaryTokens`); summaries are instructed to aim below that cap. Lower values such as `768` can compress further, with less room for detail. System instructions, tool definitions and the preserved recent exchange still occupy context.
