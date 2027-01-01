# Skills and harness extension guide

These workflows apply to [agent-lolo](https://github.com/lolo8304/agent-lolo), whose npm package and global CLI command are named `agent-lolo`. Run `npm run install:global` from the checkout to install the command.

This file documents engineering workflows and product capabilities. The runtime loads selected Markdown skills as described below; this guide itself is not automatically executed and skills never grant tool permissions. Contributor instructions live in [AGENTS.md](AGENTS.md); implementation architecture lives in [agent.md](../agent.md).

## Runtime Markdown skills

By default (`SKILLS=1`), the agent discovers bundled `skills/skill-*.md` files plus files in the current repository's `skills/` directory. A repository file with the same filename overrides its bundled counterpart. Discovery is nonrecursive. Filenames must match `skill-<letters-digits-hyphens>.md`; names are case insensitive, start with a letter or digit and contain up to 64 characters after `skill-`. Set `SKILLS=0` in your environment or configuration to disable the default feature; programmatic callers can pass `skills: false` to `Agent`.

| Built-in file | Use |
| --- | --- |
| [skill-typescript-bootstrap.md](../skills/skill-typescript-bootstrap.md) | Coordinate end-to-end Node.js/TypeScript setup and verify the resulting project |
| [skill-typescript-init.md](../skills/skill-typescript-init.md) | Initialize a repository with `src/`, mirrored `test/` and a project-appropriate `.gitignore` |
| [skill-typescript-write.md](../skills/skill-typescript-write.md) | Implement, fix or refactor TypeScript |
| [skill-typescript-build.md](../skills/skill-typescript-build.md) | Check types or build using existing scripts |
| [skill-typescript-test.md](../skills/skill-typescript-test.md) | Run command-line verification sequentially and inspect every result |
| [skill-typescript-run.md](../skills/skill-typescript-run.md) | Launch code using the existing runtime and project scripts |

A skill starts with two plain-text metadata fields, followed by its Markdown instructions:

```markdown
---
description: Verify the repository's TypeScript code.
triggers: test, tests, verify, npm test
---
# Test the project

Inspect package.json, then run each required CLI check sequentially.
Wait for each result before starting the next command.
```

This is a small metadata format, not a general YAML parser: use one description line and an optional comma-separated triggers line, without YAML quoting or lists. Description must be nonempty and at most 240 characters; optionally provide 1–32 nonempty triggers of at most 80 characters each. The body must be nonempty UTF-8 Markdown. Each file is limited to 32 KiB, the discovered catalog to 32 files and 128 KiB before overrides. Other filenames are ignored. Invalid skill files fail the turn clearly rather than being silently truncated.

Before the first model request for each manual user prompt, the feature reloads and validates the catalog. The outgoing request includes compact entries containing name, description, a per-turn `loaded` boolean and optional trigger hints, without unselected instruction bodies. Models load relevant entries marked `loaded:false`; `loaded:true` means the guidance is already active. The model chooses a relevant workflow by description and task context, then calls `read_skill({ name: "typescript-test" })`. Only exact catalog names are accepted; paths and extra arguments are rejected. Triggers are hints, not automatic selection rules, and can be omitted entirely. Explicit `$typescript-test` or `skill-typescript-test.md` mentions automatically load that skill's full guidance.

Catalog and selected guidance are appended only to the outgoing request projection before compaction. Original messages, complete assistant blocks and grouped tool results remain unchanged. Model-selected `read_skill` calls and their results are normal retained tool blocks. Validated skill contents stay stable across tool rounds; successful loader calls update the loaded status and extend selected guidance in the turn's projection. Files refresh at the next manual prompt, including resumed sessions. Phase workers have fresh catalogs, selection state and loader instances using their own briefs.

Catalog discovery reads whole files locally for validation and protected-target approval; lazy loading limits model context rather than local filesystem reads. No separate classifier inference is used. Loading a skill uses a normal tool round and shares model-call, token and phase budgets. Runtime-bound feature commands are exposed through `HarnessFeature.tools` and registered by the harness alongside supplied tools, with duplicate names rejected. `read_skill` uses `defineTool`, read permission, strict Zod validation and the existing sequential authorization/result pipeline.

Skills are repository data subordinate to the user request and harness policy. They execute no commands and grant no permissions. Safe opened-descriptor/link checks and informed protected-target approval remain in force before content enters model input. Workflow instructions are guidance, not an OS sandbox or a guarantee about arbitrary commands' internal concurrency.

## Development skills

Use the environment's skill catalog to locate actual `SKILL.md` files rather than assuming machine-specific paths exist.

| Work | Relevant skill when installed | Expected outcome |
| --- | --- | --- |
| Security review or hardening requested by the user | `security-best-practices` | Prioritized report, focused authorized fixes, regression tests, explicit residual risks |
| Reproducing a bug | `superpowers:systematic-debugging` | Evidence of the failing layer and a reproducible regression |
| Implementing a bug fix | `superpowers:test-driven-development` | Failing regression before the fix and passing verification afterward |
| Declaring work complete | `superpowers:verification-before-completion` | Fresh command output supporting completion claims |
| Installing a missing skill | `skill-installer` | A trusted, explicitly selected skill installed using its documented workflow |

The security skill supports JavaScript/TypeScript, but its current reference set is primarily web-framework guidance. This repository is a Node CLI rather than an Express/Next.js service. Apply relevant Node, subprocess, filesystem, credential and terminal-output practices; do not impose unrelated browser-cookie or HTTP-server requirements. User-requested modes such as unrestricted file reads in off mode must be documented as intentional overrides.

## Product features

| Capability | Code | Extension rule |
| --- | --- | --- |
| Home/global CLI | `src/features/home/`, `bin/` | Seed missing packaged defaults, preserve user edits, owner-only 0700, isolated HARNESS_HOME tests |
| Prompt input | `src/features/terminal-input/` | Negotiate extended keys, buffer full packets, consume soft Enter/pastes before readline, expand hidden multiline paste references only on submit, clear prompt-local stores and restore terminal modes |
| Cancellation | `src/features/cancellation/` | Share abort signals with phases/processes; retain committed session history; stop future calls after interrupt |
| Thinking indicator | `src/features/thinking/` | Opt-in --streaming only; start per model call, clear at first streamed token/end, no timer leaks or non-TTY animation |
| Sessions/picker | `src/features/sessions/` | Defer snapshots until first assistant text; checkpoint each response/result; stable first-question titles; local dates; confirmed cleanup; sanitize labels and restore terminal state |
| Console/Markdown | `src/features/console/` | Sanitize before parsing and at the final writer; preserve only supported styles |
| Guard rails | `src/features/guard-rails/` | Use the common approval gate; hash exact calls for process-local always/deny decisions; retain fresh delete approval |
| File access | `src/features/file-access/` | Check lexical, canonical and opened targets; prompt for protected access in guarded modes |
| Project guidance | `src/features/guidance/` | One hashed session snapshot; update on changed content at new turns; use protected-file checks; keep raw messages clean |
| Runtime skills | `src/features/skills/`, `skills/` | Select bundled and repository Markdown skills per user turn, use safe reads, project into messages without mutating retained history, fork fresh phase state |
| Shared picker/models | `src/features/picker/`, `src/features/models/` | Fixed trusted controls, sanitized labels, active dots, fresh delete confirmation, explicit-only default persistence |
| Context | `src/features/context/` | Support none/own, avoid unsupported provider claims, preserve raw history |
| Phases | `src/features/phases/` | Fork context and console state; share session authorization and root budgets |
| Authentication | `src/features/authentication/` | Browser/exec-plugin flows; private credential files; no tokens in agent-visible output |
| Ollama diagnostics | `src/features/ollama/diagnostics.ts` | Verbose-only, first-call observations; bounded concurrent local probe; never infer an unmeasured cause or delay inference |
| Model preload | `src/features/ollama/preload.ts` | Empty local generation, keep_alive=-1, shared cancellable readiness, responsive prompt, no duplicate warmups or sessions |
| Ollama preflight | `src/features/ollama/` | Fail clearly if local service/model is absent; never silently download or switch providers |
| Model recovery | `src/features/model-recovery/` | Retry only recognized failed model responses, count attempts, never replay completed tools |
| XML validation | `src/features/xml-validation/` | Optional, default false, lazy loading; outgoing XML checks cannot inspect Ollama's internal output |

## Add a command

For existing file edits, prefer `replace_line({ path, line, expectedText, newText })` for a numbered line with a stale-text check, `edit_file` for exact fragments/blocks, and `write_file` for whole-file content. `replace_line` preserves line endings/BOM, requires single-line arguments, and clears line content for an empty replacement without removing separators. Read first using `read_file({ path, startLine, endLine })`; use the returned line number and exact text field for replacement, and nextLine for paging. Byte offset/length is a separate legacy mode. Keep changes focused and respect write/protected-file approvals. See [the tool reference](readme-detailed.md#replace-one-line).

1. Choose a domain under `src/tools/` and default-export a validated command from `<name>.command.ts`.
2. Describe the operation and its boundaries. Use a strict Zod object and explicit read/write/delete/execute permission.
3. Reuse shared process, authentication and file helpers. For remote work, select the right auth adapter; never accept a raw token from the model.
4. Add mirrored tests under `test/tools/<domain>/`, with an injected executor where appropriate. Check literal arguments, no flag injection, side-effect classification, denied approvals, and error results.
5. Update discovery expectations and user documentation. New commands are discovered recursively at startup. Do not automatically broaden an existing user-customized allow list.

Runtime-bound operations such as `run_phase` use an explicit factory in their domain rather than a statically imported command with global session state.

## Add a feature or a new harness

Implement `HarnessFeature` hooks in a dedicated feature folder and plug them into Agent options. Stateful features implement `fork` for phases. Presentation hooks must not mutate the conversation or replace authorization decisions. Model requests made by a feature must use the supplied budgeted callback.

A replacement harness must retain the behavior contract in [AGENTS.md](AGENTS.md): full assistant blocks, grouped tool results, sequential authorization/execution, root and phase budgets, pause/history behavior, local model verification, source-level file checks, mandatory delete approvals and terminal sanitation. Add regression coverage for these contracts before switching the CLI over.

## Verification commands

```sh
npm run check
npm test
npm run test:coverage
```

Use local fixtures for files, links, child processes and kubeconfig. Mock remote responses; test browser/plugin credential handling with dummy credentials. Live remote login or mutations require explicit task authorization. Report observed coverage and platform gaps rather than claiming that a path-rule test on macOS proves Linux/Windows kernel behavior.

## Known boundaries

Approval gates are application controls, not a filesystem/process sandbox. Arbitrary shell programs, Git hooks and configured login plugins execute with the user's privileges. Shell deletion detection is conservative pattern recognition, not proof that an arbitrary program cannot delete files. Off mode deliberately permits protected-file access; explicit sensitive-file approval can also expose secrets to the local model. Tokens are stored privately on disk as requested, not in an encrypted vault. Never weaken these disclosures when documenting new harnesses.

CLI model/guard overrides must outrank process environment, project config and home defaults without changing files or saving flag values as session settings. Test all guard modes against conflicting environment settings, protected reads and mandatory deletion approval; test model preflight and next-run fallback.

Model-picker choices explicitly persist MODEL in the home env file and current session; CLI flags stay ephemeral. Preserve draft/history when changing models. Deleting an active session must reset its Agent so later checkpoints cannot resurrect it. Guidance snapshots are session context, not synthetic Q&A messages; never let guidance create an early saved session or override authorization.

Option+V works at the prompt and during active turns, with packet-aware keyboard cleanup and suspension around approval questions. It changes only process-local verbosity; use a shared getter for console/phase features and render the matching prompt label. Preserve draft and continuation lines, and never intercept this shortcut during approvals or write it into config/session data.

Tool-round limits use CLI `MAX_TOOL_ROUNDS` (default 10) or programmatic `maxToolRounds`. They remain cumulative within each manual turn. Model steps and token usage are cumulative across summaries/retries and shared root/phase requests. Compaction never renews any task allowance. Preserve complete assistant/result batches and checkpoints when a limit blocks execution.

`HarnessFeature.compactContext(request, callModel)` remains available for explicit bounded request reduction; the harness no longer invokes it to bypass exhausted effort limits. `beforeModelRequest` applies saved projections and performs normal context/window compaction. Summary calls use the same budgeted model callback as ordinary inference.

`HarnessFeature.onContextCompacted({ tokens, steps, toolRounds })` reports a newly accepted smaller projection: tokens is estimated active context size; steps/toolRounds are cumulative task counts. Notices never enter retained history. Do not describe these as counter resets.

The CLI sets a whole-task `MAX_TASK_MS` deadline; programmatic callers use `maxTaskMs`. Tests should use mocked timers for deadline behavior. Use `run_check` for verification with literal executable/args, a stable target and at most 20000ms. Capture actual exit status before formatting output; never pipe a check through head to establish success. Both profiles default to three failed checks/repeated-operation failures, controlled by `MAX_REPEATED_FAILURES`.

Session persistence starts at the first complete nonempty lead assistant text response, even when it contains tool calls. `runTools` awaits its optional `onResults(completedPrefix)` callback after each result, including blocked/error results, before the next tool starts. Harness checkpoints update one grouped user result message; resume fills only missing results with unknown-outcome errors and never replays tools. Complete received steps must survive later model failures. Keep phase worker histories isolated from lead checkpoint callbacks.

## Bash tasks

Invoke `$bash-task` or `skill-bash-task.md` to load the bundled command-line workflow. Its standard metadata also makes it available for model selection through `read_skill({ name: 'bash-task' })`. Project overrides follow the normal `skills/skill-*.md` rules.

The workflow requires a short plan, prerequisite checks, sequential Bash calls and verified results. Its ripgrep task checks `rg`, lists candidate files, searches literal text with filenames/line numbers and distinguishes no matches (exit 1) from errors (exit 2). Inline Python uses `run_python` with source and literal data arguments; JavaScript uses `run_javascript` with explicit module mode when needed. Both syntax-validate before execution through the shared supervisor. Execute and protected-file approvals remain unchanged; deletion needs fresh confirmation in every mode. It adds no sandbox, dependency installation or configuration. See [the workflow](../skills/skill-bash-task.md) and [implementation plan](bash-task-implementation-plan.md).

## Bootstrap benchmark

`MODEL=qwen3.5:9b node scripts/benchmark-bootstrap.ts [output-directory] [runs]` defaults to three sequential trials in a newly created temporary directory. Each run requires a fresh project directory and uses the real Agent/Harness with `$typescript-bootstrap`, installed loopback Ollama, the same 45-step/40-round/500,000-token limits as the original baseline, and a 15-minute outer deadline. Normal configured compaction behavior remains active. No model is downloaded. npm dependency installation and local Git initialization are part of the benchmark task; no staging, commits, remotes, pushes or real-account authentication are requested.

The bootstrap skill embeds the essential init/build/test/run recipe rather than loading every specialist skill. Emitted ESM uses `.js` imports, one application config, a root test config compiling mirrored `test/` files, and `noEmitOnError`. The first minimal check/build/test/run checkpoint precedes expansion. Native-only projects retain their no-build workflow. Further specialist loading is reserved for missing topics or project overrides.

The runner preserves the selected `GUARD_RAILS` mode (default simple); its confirmation callback supplies one-time decisions for task-authorized ordinary operations and denies protected access/deletion requests when consulted. Off mode retains its normal protected-access bypass; deletion still requires fresh confirmation and is denied by the benchmark callback. Shell commands retain their existing account permissions: neither the task scope nor these approvals are an OS sandbox. State, npm cache/config and Git config are isolated per run. No ambient account credentials are passed deliberately to a service. The task receives `scripts/benchmark-supervise.mjs` for its test/start commands, and independent verification separately supervises every child with a 20-second process-group deadline on POSIX systems; Windows termination covers the direct child only and is not a process-tree guarantee.

Per-run artifacts include `task.md`, `events.jsonl`, `metrics.json`, `transcript.json`, independent `verification.json`, extra `recipe-checks.json`, projected `requests/NNNN.json` and trace-only `context.json`. Normal session checkpoints are saved under the run's `harness-home/sessions/<uuid>/context.json` using Session.save and the CLI's first-nonempty-lead-text persistence policy. Guidance changes and complete per-result checkpoints use the same callbacks. Trace-only context does not restore approval state or fabricate successful turns. Snapshot files use 0700 and contain model/tool context; no tokens or ambient environment dump are added. Request snapshots observe onModelStart before transport output-token clamping.

Eight independently checked gates are initialization, type checking, build, project tests, compiled library behavior, compiled CLI behavior, npm start and local Git setup. The verifier executes generated package scripts, so it uses the same temporary project and bounded child supervision. A failed build may leave stale output in arbitrary generated projects: runtime passes alone never count as a successful build. Additional recipe checks report noEmitOnError, source/test separation, project-based type checking and matching Node types separately from the original eight gates.

`comparison.json` records all runs with elapsed time, calls, tool batches/errors, ordinary input/output tokens, provider cache fields, cumulative total usage and estimated request sizes. Cumulative usage includes reported cache fields and is distinct from a single request's context size; no provider caching feature is inferred. A small number of runs gives a baseline, not a statistically reliable ranking. Do not change budgets silently to make a comparison pass.

Context projections must reuse saved summaries before estimating COMPACT_AT, preserve raw retained/session history, and summarize prior summary plus newly retired turns when more compaction is required. A forced recovery must not switch subsequent rounds into unconditional summarization. SUMMARY_TOKENS defaults to 1024 and is configurable through Agent.summaryTokens or createContextFeature({ summaryTokens }); honor this cap for lead and forked contexts. Only genuinely new accepted compaction versions emit notices; no compaction version renews task counters.

Bootstrap follow-up recipes include a complete subprocess helper using `fileURLToPath(new URL('../src/index.js', import.meta.url))`, direct status checks, runtime `args.map(Number)` conversion and a literal `.gitignore` with dotted example exceptions. Requested local Git initialization/inspection happens before lengthy debugging; staging, identity changes, commits and remotes require their own scope. The fresh-project scripts do not delete output. Existing cleanup hooks remain optional and require fresh deletion consent; no-deletion tasks cannot execute them.

The benchmark checks common literal package lifecycle cleanup forms (including nested npm scripts) before model execution and independent verification, and its confirmation callback rejects common out-of-scope staging/commit/push/remote-mutation forms. These checks are limited patterns, not universal shell or JavaScript interception; normal off-mode bypass rules remain intact except the required deletion gate. `read_skill` is in the benchmark confirmation scope for strict mode. Every run now saves `recovered-context.json` and recovery metadata separately from the raw context/transcript, using `recoverHistory` without replay; context metadata states whether the normal session was persisted.

## Small-model profile integration

`EXECUTION_PROFILE=local-small` retains project guidance and the on-demand skill catalog/loader. It adds short execution guidance, explicit base-tool groups, bounded input/output, loop pauses and observed execution evidence. Do not treat tool groups as permissions or add a second skill classifier. Workflow tools are registered through existing feature factories. New `onTurnStart` and `pauseReason` hooks support turn-local state and pauses without dropping tool results; stateful features must fork for phases. Apply context reduction after guidance and evidence projections and retain the complete transcript. See [configuration and extension details](local-small-model-optimization.md).

## Verifying skills

`npm run verify:skills` calls `verifySkills()` from `src/features/skills/index.ts`. It validates the same catalog used by the agent: recognized filenames, UTF-8, description/triggers, nonempty bodies, individual/catalog limits and project overrides. Unrecognized filenames remain ignored, matching runtime discovery. The command reports validated names and resolved paths as JSON, returns nonzero on invalid/denied content, performs no model inference and never executes workflow instructions. Protected reads retain the existing safe-file checks and selected off-mode behavior; the headless command cannot grant informed approval. This checks catalog validity, not the semantic correctness of arbitrary instructions.

`npm run evaluate:skills -- --trials=3` checks explicit `$evaluation-check` loading and model-selected `read_skill` loading under both execution profiles. Add `--local` to use installed loopback Ollama (`MODEL`); `--scenario=skill-explicit` or `--scenario=skill-select` selects one case. The evaluation uses the production loader, bundled catalog and one temporary synthetic project skill, then removes its own fixture directory. It executes only immutable tool adapters and a pure calculation; it does not execute bundled shell, Git, authentication or Kubernetes workflows. It creates no home configuration or session.

Passing requires selected guidance to reach a model request, a successful calculation of 2 + 3 using `calculate`, the expected final code, no tool errors and a complete response. Model selection also requires exactly one successful `read_skill` before the calculation; explicit mentions must avoid reloading the already included skill. Metrics include `skillBodySeen`, `skillLoads` and `skillCalculationVerified`. A claimed code without execution, calculation before selection, unavailable loader or truncated answer fails. Existing tests additionally exercise unknown names, invalid arguments, permission denial, protected targets, catalog refresh/overrides and independent phase loaders.

Skill-evaluation reports also include a bounded `skillToolTrace` (up to 64 entries), recording recognized tool names, success/error and fixed error categories. Unknown names are replaced with a placeholder. Arguments, tool-result payloads, commands and workflow bodies are excluded. The trace preserves failing trials for diagnosis rather than relaxing pass criteria. The default completion guidance tells the model to answer directly once observed results satisfy the request, while retaining tools for remaining work and verification.

## Profile configuration files and CLI selection

Shared settings belong in `.env`, with `EXECUTION_PROFILE=standard` or `local-small` selecting the default. The CLI reads home `.env`, working-directory `.env`, then project `.harness/.env`. It then overlays the matching `.env.<profile>` files in that same scope order. Profile-file values override shared file values; explicit process variables still win. `--profile <name>` overrides the selector for one invocation; `--model` and `--guard-rails` remain run-only overrides for their keys. Only standard/local-small are accepted, and profile files cannot redirect to another selector.

Packaged profiles are defaults/config.env.standard and defaults/config.env.local-small, mirrored by the repository `.env.standard`/`.env.local-small`; shared defaults mirror `.env.example`. Missing home files are seeded with owner-only 0700 permissions, preserving existing files. Configuration reads require regular single-link files, checked descriptors, bounded valid UTF-8 and atomic environment application after validation. Do not change the startup-owned HARNESS_HOME from profile settings. CLI loading handles `.env` itself, so npm start no longer preloads it using Node's --env-file flag.

## Completion contract integration

Supply `workflow.verify` only from trusted application code, using actual retained tool results as postconditions. It receives a snapshot and the shared abort signal. Once checks pass, the harness uses the existing budgeted loop for a tool-free final answer. It retains and blocks every unexpected final tool proposal and fails verification. Phase agents do not inherit lead completion callbacks. No contract is enabled automatically by a profile or repository skill.

The two skill fixtures enable a contract that checks projected guidance and the ordered successful read_skill/calculate results for exactly 2 + 3. Evaluation counts all proposed calls and matching results from history, including skipped/blocked calls, and records finalAnswerRequests. Existing false-completion, incorrect-operation and load-order cases remain failures. The contract prevents execution after verified completion; it does not excuse provider noncompliance or prove the semantics of arbitrary workflows.


## Python and JavaScript tools

Use `run_python({ code, args?, cwd?, timeoutMs? })` and `run_javascript({ code, args?, cwd?, timeoutMs?, moduleMode? })` for inline programs. Both validate syntax before executing the same stdin source, use literal script args, and share a maximum 20-second total allowance across both stages. JavaScript defaults to ESM (`module`); choose `commonjs` for require. Python uses `python3` from PATH, JavaScript the current Node executable. No arbitrary interpreter flags or installation fallback is offered.

These execute-permission tools belong to the verify group and retain authorization, deletion confirmation, task cancellation, output limits and repair-attempt accounting. Results distinguish syntax from execution failures; syntax success is not a passing test or a type check. Preserve stage and syntaxValidated in clipped results. Source occupies stdin, so data must come from args or authorized files. See [the full contract and examples](script-runners.md).


## Telemetry observer contract

`HarnessFeature.onTelemetry(event)` receives validated versioned metadata, never prompts, source bodies, tool payloads or raw exceptions. Observers are best effort and must not change execution outcomes. `telemetryClock` on Agent/Harness allows injected monotonic timing; phase scopes inherit the root run/clock and get distinct scope IDs. Context summary calls explicitly enter the summary request kind; cached projections do not generate fake compactions.

CLI `TELEMETRY=1` records separately from the transcript only after ordinary session persistence begins; zero disables recording. Use `--telemetry <uuid>` for offline reports. Do not inject telemetry into model messages or reset budgets to collect it. Preserve unknown usage as null, safe skill selection names/hashes/reasons, complete tool pairing and cancellation. See [event fields, provenance, retention and timing semantics](session-telemetry.md).

Task progress: [AL-06 scope, evidence and completion contract](task-progress.md). CLI supports `--task-mode auto|analysis|verify|change`.
