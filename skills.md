# Skills and harness extension guide

These workflows apply to [agent-lolo](https://github.com/lolo8304/agent-lolo), whose npm package and global CLI command are named `agent-lolo`. Run `npm run install:global` from the checkout to install the command.

This file documents engineering workflows and product capabilities. It does not automatically load or execute skill files or grant tools additional permissions. Contributor instructions live in [AGENTS.md](AGENTS.md); implementation architecture lives in [agent.md](agent.md).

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
| Prompt input | `src/features/terminal-input/` | Negotiate extended keys, buffer full packets, consume soft Enter before readline, restore terminal modes |
| Cancellation | `src/features/cancellation/` | Share abort signals with phases/processes; retain committed session history; stop future calls after interrupt |
| Thinking indicator | `src/features/thinking/` | Opt-in --streaming only; start per model call, clear at first streamed token/end, no timer leaks or non-TTY animation |
| Sessions/picker | `src/features/sessions/` | Defer snapshots until a completed first Q&A; stable completed-turn titles; local dates; confirmed cleanup; sanitize labels and restore terminal state |
| Console/Markdown | `src/features/console/` | Sanitize before parsing and at the final writer; preserve only supported styles |
| Guard rails | `src/features/guard-rails/` | Use the common approval gate; retain mandatory one-time delete approval |
| File access | `src/features/file-access/` | Check lexical, canonical and opened targets; prompt for protected access in guarded modes |
| Project guidance | `src/features/guidance/` | One hashed session snapshot; update on changed content at new turns; use protected-file checks; keep raw messages clean |
| Shared picker/models | `src/features/picker/`, `src/features/models/` | Fixed trusted controls, sanitized labels, active dots, fresh delete confirmation, explicit-only default persistence |
| Context | `src/features/context/` | Support none/own/ollama, avoid unsupported provider claims, preserve raw history |
| Phases | `src/features/phases/` | Fork context and console state; share session authorization and root budgets |
| Authentication | `src/features/authentication/` | Browser/exec-plugin flows; private credential files; no tokens in agent-visible output |
| Ollama diagnostics | `src/features/ollama/diagnostics.ts` | Verbose-only, first-call observations; bounded concurrent local probe; never infer an unmeasured cause or delay inference |
| Model preload | `src/features/ollama/preload.ts` | Empty local generation, keep_alive=-1, shared cancellable readiness, responsive prompt, no duplicate warmups or sessions |
| Ollama preflight | `src/features/ollama/` | Fail clearly if local service/model is absent; never silently download or switch providers |
| Model recovery | `src/features/model-recovery/` | Retry only recognized failed model responses, count attempts, never replay completed tools |
| XML validation | `src/features/xml-validation/` | Optional, default false, lazy loading; outgoing XML checks cannot inspect Ollama's internal output |

## Add a command

1. Choose a domain under `src/tools/` and default-export a validated command from `<name>.command.ts`.
2. Describe the operation and its boundaries. Use a strict Zod object and explicit read/write/delete/execute permission.
3. Reuse shared process, authentication and file helpers. For remote work, select the right auth adapter; never accept a raw token from the model.
4. Add mirrored tests under `test/tools/<domain>/`, with an injected executor where appropriate. Check literal arguments, no flag injection, side-effect classification, denied approvals, and error results.
5. Update discovery expectations and user documentation. New commands are discovered recursively at startup. Do not automatically broaden an existing user-customized allow list.

Runtime-bound operations such as `run_phase` use an explicit factory in their domain rather than a statically imported command with global session state.

## Add a feature or a new harness

Implement `HarnessFeature` hooks in a dedicated feature folder and plug them into Agent options. Stateful features implement `fork` for phases. Presentation hooks must not mutate the conversation or replace authorization decisions. Model requests made by a feature must use the supplied budgeted callback.

A replacement harness must retain the behavior contract in AGENTS.md: full assistant blocks, grouped tool results, sequential authorization/execution, root and phase budgets, pause/history behavior, local model verification, source-level file checks, mandatory delete approvals and terminal sanitation. Add regression coverage for these contracts before switching the CLI over.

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

Option+V changes only process-local verbosity; use a shared getter for console/phase features and render the matching prompt label. Preserve draft and continuation lines, and never intercept this shortcut during approvals or write it into config/session data.

Tool-round limits use CLI `MAX_TOOL_ROUNDS` (default 10) or programmatic `maxToolRounds`, validated as positive safe integers. Preserve complete assistant/result batches and checkpoints when pausing after the last permitted batch; never roll back a limit pause or make an extra model request. New prompts reset the counter; phase workers inherit the configured limit with their own counters while sharing root model/token budgets.
