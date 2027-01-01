# Security best-practices review

## Executive summary

Reviewed the TypeScript/Node.js 26 CLI harness, model transport, tool registry, approvals, file access, remote authentication, subprocesses, Markdown output, phases and dependency configuration using the installed `security-best-practices` skill. Its reference collection has no specific Node CLI/Anthropic/Ollama guide; findings below are grounded in this implementation and regression tests rather than unrelated web-framework controls.

Six concrete defects were reproduced and remediated. User-requested off mode remains unrestricted for protected-file access; mandatory deletion approval is the explicit exception. This application is an approval-based agent runtime, not an OS sandbox or encrypted credential vault.

## High-priority findings — fixed

### SEC-01: Ambient GitHub token could override browser-authenticated identity

Impact: remote GitHub actions could run under an unintended account despite the configured isolated browser-login store.

Evidence: the runner merged its inherited environment with an environment from which token keys had been omitted; omission did not remove the inherited keys. The regression observed `ambient-token-present` at the actual child process.

Fix: replace the environment rather than merging the unsanitized original back in; preserve only explicit runner settings. Remove ambient GitHub token/debug overrides in the auth adapter. References: `src/tools/shared/cli.ts:22`, `src/features/authentication/github.ts:6`. Test: `test/tools/shared/cli.test.ts`, ambient-token case.

### SEC-02: Credential cache/host-file links were followed before validation

Impact: an attacker-controlled local credential-file alias could make authentication consume another file or cached identity before the link was rejected.

Fix: validate the opened regular-file descriptor, ownership, inode/device and link count; use no-follow flags on Unix; set private permissions on the verified handle; validate GH credentials before invoking gh; read Kubernetes cache/spec files through the same private helper. References: `src/features/authentication/store.ts:20`, `src/features/authentication/github.ts:14`, `src/features/authentication/kubernetes.ts:39`. Tests: Kubernetes cache and GitHub hosts symlink cases.

### SEC-03: Terminal injection through phase/tool labels and subprocess diagnostics

Impact: untrusted model/tool text could issue screen, cursor or clipboard controls, conceal output, or spoof terminal presentation.

Fix: plain sanitization before Markdown/label formatting, an allow-listed style-only output boundary, and stateful stream filtering for browser/plugin diagnostics. OSC/DCS/APC/string payloads are discarded; C0/C1, bidi and numeric-entity controls are handled; conceal/blink effects are rejected. Supported Chalk/renderer colors remain. References: `src/features/console/sanitize.ts:15`, `src/features/console/sanitize.ts:71`, `src/features/console/index.ts:23`, `src/tools/shared/process.ts:1`. Tests include adversarial payloads and every split point of a clipboard/cursor sequence.

### SEC-04: Programmatic Agent omitted authorization by default

Impact: a library caller using `new Agent(...)` without an explicit authorization feature could execute a write without a confirmation decision.

Fix: install the current guard-rail mode with a deny-on-confirm callback when the caller supplies no authorization feature. Explicit off mode and explicitly supplied authorization remain supported. Reference: `src/agent.ts:56`. Regression verifies that an unconfirmed write handler never runs.

## Medium-priority findings — fixed

### SEC-05: Session-log reset followed symlinks

A pre-existing manual-tools symlink could cause startup to truncate an unrelated file. Reset now writes atomically to a private temporary file and rejects non-regular/link targets; append opens no-follow and verifies the descriptor. References: `src/features/guard-rails/tool-policy.ts:35`, `src/features/authentication/store.ts:47`. Regression confirms that the link target remains unchanged.

### SEC-06: A child ignoring SIGTERM could outlive its declared timeout indefinitely

The process runner set an error but waited for child close after sending a catchable termination signal. The regression reproduced a delayed result past the declared deadline. The runner now force-terminates the direct child and rejects on timeout/output-limit breach. Reference: `src/tools/shared/process.ts:31`. This does not claim cross-platform process-tree sandboxing.

## Intentional overrides and residual risks

1. **Off mode and explicit sensitive-file approvals expose file content by design.** This follows the user's explicit instructions, including protected credentials. The startup banner makes the consequence visible. An ordinary read-tool session grant does not silently authorize protected reads; protected approval is separate.
2. **Arbitrary execution is not sandboxed.** Structured deletion and recognized shell deletion patterns require a fresh one-time approval. A custom executable, obfuscated shell code, Git hook, or configured login plugin can still perform operations the application cannot infer. Universal deletion interception requires an OS-enforced sandbox, not regex recognition. Do not describe current checks as that guarantee.
3. **Credential storage is plaintext.** Unix directories/files use 0700/0700 (directory/file, explicitly requested owner rwx). Windows ACLs are inherited; encryption and native ACL validation are not implemented. Existing provider plugins may keep refresh tokens in their own caches. No real credentials are included in tests or this report.
4. **This is trusted local code/configuration.** Tool modules, executable PATH, kubeconfig exec programs and repository hooks are executable inputs. Running an untrusted checkout or approving its commands is outside the approval system's isolation guarantees.
5. **Filesystem/process isolation is platform-dependent.** Linux checks actual opened descriptors and hard links; Windows/macOS path rules and local symlink cases are covered with synthetic tests. Native Windows ACL/junction races and hostile concurrent same-user filesystem mutations require platform-specific testing and stronger OS isolation.
6. **Token accounting is response-based.** A response may cross the configured budget, and failed server generations may not report usage. Retry counts are bounded and attempts consume model steps. No unreported tokens or cache savings are fabricated.

## Verification

Regression tests exercise real child-process environment inheritance, credential and policy links, terminal escape payloads and chunk boundaries, default write denial, timeout behavior, guard modes, protected symlinks, mandatory deletes, model recovery, phase budgets, and local model preflight. Normal CI uses mock remote providers/plugins and synthetic credentials; it does not sign in to a real account or mutate a real cluster.

Run `npm run check`, `npm run test:coverage`, and `npm audit --omit=dev`. The production dependency audit reported zero known vulnerabilities during this review. This is not a guarantee against undisclosed dependency or provider vulnerabilities.

Final verification: TypeScript checking passed; all 146 tests passed. Source coverage was 98.57% lines, 94.25% branches, and 98.12% functions. Secret-file exclusion checks confirmed that `.env`, authentication tokens, and session approval logs are ignored by Git.

## Global state and session follow-up

Global CLI state now lives under the user home rather than a tool-selected repository. Initial templates contain public defaults only. State rejects symbolic links, hard-linked files and foreign ownership; Unix owner-only 0700 applies recursively, including data-file execute permission explicitly requested by the user. Windows ACL isolation is not implemented and must not be inferred from POSIX mode checks. Credentials remain plaintext.

UUID-only session paths prevent traversal; saved envelopes are validated, linked reads rejected, and snapshots atomically replaced. Context files can contain sensitive tool results and are classified as protected reads. Interrupted calls get unknown-outcome errors rather than automatic replay. Persistence cannot guarantee exactly-once effects across a process crash. Concurrent editing of a single session is unsupported; a process supervisor/locking protocol is future work.

The session picker emits only library-generated screen controls and trusted styles, sanitizes metadata, restores terminal state and listeners, and is unavailable during tool approval. Automated tests cover malicious labels, scroll/selection, cancellation and resume history. Integration tests for all guard modes use synthetic files and a deterministic loopback model, without real credentials or remote mutations.

## Session usability follow-up

Empty runs allocate an in-memory UUID without creating session files; old empty snapshots are hidden rather than silently deleted. Completed-turn titles are sanitized local question excerpts, bounded independently of model output, and never require a separate inference request. Unicode cell measurement preserves labels while stripping terminal controls. --clean is restricted to UUID entries under the session root and requires fresh interactive DELETE confirmation in every guard mode, preserving credentials and configuration. Cleanup tests use isolated temporary homes only.

Shift+Enter/LF/Meta+Return keys are consumed before readline can submit; ordinary CR sends the accumulated question. Prompt bindings are inactive during approvals. Streaming transport uses SDK event assembly; model thinking is not printed by the animation. The thinking feature writes only fixed UI text and library-generated cursor controls, and clears its timer on the first token or request termination.

## Interrupt, configuration and persistence corrections

Ctrl+C/forwarded Super+C and process signals now end the CLI rather than entering the ordinary-error recovery loop. Teardown drains late keyboard replies, restores raw mode, closes the interrupted stdin handle, and cancels model requests and directly spawned subprocesses. The shared cancellation scope reaches phase workers and shell/domain helpers, while pending tool batches check the signal before starting more work. Completed side effects remain irreversible; detached/unrelated child trees are outside this cancellation guarantee.

Streaming and its indicator are opt-in with --streaming; -v/-vv are process-local display overrides. Configuration precedence is explicit environment, existing project .harness/.env, then home defaults. Loaded config must be a regular file; startup reports only paths. Arguments never rewrite env files or persist verbosity/streaming session settings. Packaged env defaults now match the user's exact requested values, with VERBOSE=0 and MODEL=qwen3.5:9b; existing configs are preserved.

Per explicit user policy, no session snapshot or UUID directory is written until a successful first Q&A, even if early tools have run. After that first completed exchange, cancellation preserves checkpoints. An interrupted or crashed first exchange therefore has no persisted recovery record; this is an intentional persistence policy. New-session identifiers are not announced. Tests use isolated home directories and synthetic process/terminal fixtures, including late protocol replies, SDK request cancellation, and shell cancellation.

## Guidance and modal controls

Project guidance is bounded, strict UTF-8 and read through existing protected-file checks; it cannot grant permissions. One hashed snapshot is persisted only after a real first Q&A, and retained system context is updated on changed contents at new turns. Session-list metadata excludes guidance contents.

Session modal deletion is UUID-scoped, requires fresh Enter confirmation in every mode, suppresses repeated deletion while busy, and resets deleted active-session state. Async callbacks cannot redraw a closed modal. Model choices come from the validated local tags endpoint and are reverified before saving. Explicit model-picker confirmation permits only the requested MODEL update in the private global env file; CLI flags still never write configuration. Private atomic-file helpers and existing link/ownership checks protect these writes. No real home state, credentials, or remote services are mutated in tests.

## Background preload

The default warmup is an empty /api/generate POST to the same validated loopback Ollama origin, requesting keep_alive=-1 without generating user-conversation content. Installed-model checks still precede the prompt. Warmup is bounded and cancellable, first inference shares its readiness promise, model switches cancel obsolete pending loads, and exit/failure releases resources after restoring terminal state. Injected readiness never bypasses loopback validation. Tests cover responsive startup, first-question ordering, cancellation, errors and no empty-session persistence; they use isolated local fixtures rather than loading real model weights.


## Exact-call permission decisions

Tool-wide always grants previously covered changed arguments. Permission decisions now use SHA-256 over canonical tool arguments, tool name, process working directory and informed protected-file details. Always and deny are reused only for that identity; once and failed prompts ask again. The private audit file stores hashes and decisions, is reset on startup and is never restored as authorization. Tests use synthetic paths and isolated state.

Off mode and explicit simple-mode allow lists remain intentional user policies. Deletion retains fresh confirmation in every mode. Hashes identify calls, not executable contents or filesystem state: changing a script, environment or ordinary target contents can change the effect of a previously approved call. This remains an application approval control, not an OS sandbox. Low-entropy commands may be guessable from their hashes.

## Benchmark lifecycle task scope

The bootstrap benchmark explicitly prohibits deletion and staging/commit/push/remote mutation. Generated package hooks could otherwise hide recognized cleanup behind npm commands outside the independent verifier's normal tool gate. The benchmark now inspects common literal reachable npm lifecycle scripts before execution and rejects recognized cleanup, including named rmSync imports; its ordinary confirmation callback rejects common forbidden Git mutations. Regression tests use synthetic scripts and fresh local repositories. This does not intercept arbitrary JavaScript, shell aliases, dynamic scripts, argument variations or OS-wide deletion; generic bash still runs with account permissions, and off mode retains normal bypass behavior except recognized deletion requiring fresh consent. No guard-rail mode or approval policy was changed globally. All context/recovery snapshots remain owner-only and separate from credentials.

## Small-model optimization review

Applied the installed `security-best-practices` skill to the TypeScript/Node CLI changes. Its bundled reference files do not include a dedicated Node CLI/harness guide; this increment uses the repository's explicit invariants and synthetic regression coverage, not a new comprehensive audit.

- **SM-1 — Tool selection remains separate from consent (reviewed).** `src/features/models/profile.ts:26` filters the supplied registry; `src/run-tools.ts` retains sequential pre-execution authorization, file inspection and fresh deletion consent. The selected profile does not change `GUARD_RAILS`, exact-call decisions or protected-file rules. Strict-denial regression tests exercise selected tools. Existing off-mode policy remains a user-selected override, including its deletion exception; no additional policy override was introduced.
- **SM-2 — Evidence stays bounded and treated as data (reviewed).** `src/features/progress/evidence.ts:25` retains only tool IDs/names, outcome labels and available exit codes, excluding argument and output payloads. Projections at line 63 remain user-context data; they do not promote tool text into system instructions. Synthetic-secret tests exercise live and restored evidence. Ordinary tool outputs and session history still rely on existing protections; the ledger is not a general secret redactor.
- **SM-3 — Unknown outcomes stop model-driven repetition (fixed for the opt-in loop feature).** `src/features/progress/loops.ts:46` pauses immediately for recognized unknown-outcome messages. The checkpoint check at line 33 also catches completion-hook errors raised after observers ran. Other recognized equivalent failed operations pause at the configured threshold. Completed and skipped results remain grouped/checkpointed; no replay engine was added. Arbitrary error prose cannot universally establish whether a side effect happened.
- **SM-4 — Context budget is explicit and local (reviewed).** `src/harness.ts:66` rejects oversized final estimated inputs; output caps preserve the configured reserve, including summaries. `src/features/ollama/index.ts:45` verifies loaded allocation at the same loopback-only origin after preload. No server settings, credentials, accounts or remote resources are changed. Tokenization remains approximate; the server allocation may change after its one-time verification.

Residual limitations: tool groups and shell pattern checks are not OS isolation; permitted Bash still has host-account privileges. A clipped diagnostic has no new full-output archive. Failure hashes can reveal low-entropy operations through guessing; they are in-memory metadata, not secret storage. Evidence records tool-level outcomes, not semantic proof of tests, file correctness or task completion. Model evaluations use immutable synthetic tool adapters and skip real project guidance/home state; they do not demonstrate end-to-end coding or comprehensive injection resistance.

### Skill-verification follow-up

`verifySkills()` reuses the runtime catalog parser and safe-file access context; it adds no permission bypass and returns only names/paths. A synthetic protected-target denial test checks this public boundary. The evaluation cases use the real skill loader with a temporary synthetic project skill, production-schema validation and immutable tool adapters; no bundled workflow commands are executed. Verification-code-only responses and out-of-order loading fail their evidence checks. Catalog validity is not a semantic safety audit of skill instructions, and arbitrary skills remain untrusted repository data. Existing off-mode policy remains intentional; no guard-rail override was added.

### Standard-profile completion follow-up

The default completion prompt now distinguishes remaining work from emitting an already verified answer. This is model guidance; it adds no new authorization scope or automatic execution. Skill-evaluation diagnostic traces retain only recognized tool names, outcome labels and fixed error categories, capped at 64 events; unknown names are replaced and no arguments, commands, diagnostic bodies or secrets are emitted. A synthetic private-argument regression verifies payload exclusion and confirms that extra failed calls still fail clean-workflow scoring.

Loaded flags in the projected skill catalog are derived from the validated per-turn selection map, rather than repository metadata. The regression exercises unloaded-to-loaded transitions through the normal loader and clearing on a new manual turn. The existing safe reads, authorization, immutable turn snapshot and independent phase factories continue to supply that state.

A model-facing enum-pruning experiment was reverted after it increased invalid tool calls. The runtime loader and its validation/authorization remain in use; redundant model calls are still scored as failures. Any future completion control needs explicit trusted workflow postconditions, rather than treating skill text or a successful individual tool as proof that the whole user request is complete.

## Trusted completion and profile-file implementation

The approved `workflow.verify` contract is application-supplied code, never deserialized from environment, model output or skill metadata. It reads an independent transcript snapshot and the shared signal. After successful checkpointed work, final transport requests omit tool declarations/control fields; any returned proposals are blocked and checkpointed as errors. Evaluation now counts proposals/results directly from retained history, including rejected calls. Callback diagnostics are replaced with fixed errors, and pending blocks/failed batches cannot initiate completion. Tests use synthetic effects, cancelled controlled promises and fake transports. Callers remain responsible for correct, pure postconditions; this is not a generic semantic oracle or an OS sandbox.

Profile selection is validated to the two known names before file-path construction; `--profile` is run-only. Configuration is read through no-follow, nonblocking descriptors and checked against pre-open identity, single-link metadata and Linux descriptor targets, with a 1 MiB bound and strict UTF-8. Invalid overlays cannot partially mutate process settings. Missing home profile files are seeded at 0700 while existing settings are preserved; real home state and account credentials are not changed by tests. Startup errors and displayed paths use the existing sanitized console boundary. macOS fixtures exercise normal reads, links, malformed content, precedence and CLI ephemerality; Linux descriptor code follows the existing opened-target checks and was not separately exercised on this Mac.
