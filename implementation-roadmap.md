# Implementation roadmap: harness and guardrails

Status: implementation started; most items remain open.  
Review baseline: [commit 6dfabbc](https://github.com/lolo8304/agent-lolo/tree/6dfabbca9a65da11cf7baa5f729ee7bfa7fb0f47). The repository has changed since this review; reassess each item against current code and tests before implementation.

## Objective

Improve execution safety, answer quality, reliability and performance while keeping the user in control. First establish a measurable baseline, then strengthen guardrails and execution isolation, and finally optimize based on measured outcomes.

Existing capabilities at the review baseline included approval modes, input validation, task budgets, context compaction, session recovery, terminal sanitization and optional phase workers. The existing [security report](security_best_practices_report.md) documents additional controls and residual risks. This roadmap is not a complete security audit.

Priority: **P0** = address first; **P1** = next; **P2** = later. Complexity: **S** = small, **M** = medium, **L** = large; these are relative estimates, not time commitments.

## Prioritized opportunities

| # | Improvement | Type | Priority | Complexity | Proposal |
|---|---|---|---|---|---|
| 1 | OS-enforced execution isolation | Security | P0 | L | Restrict filesystem and network access for shell commands and untrusted code. |
| 2 | Action-specific approvals | Security / usability | P0 | M | Show and bind approval to the exact command, directory, target and relevant access. |
| 3 | Uncertain side-effect handling | Reliability | P0 | M | Record when an action may have run but its result is unknown; never automatically replay it. |
| 4 | Practical evaluation suite | Answer quality | P0 | M | Measure coding tasks, tool use, policy decisions and recovery with repeatable fixtures. |
| 5 | Secret and output protection | Security / privacy | P1 | M–L | Reduce credential exposure in model context, outputs, sessions and diagnostics; investigate OS credential stores. |
| 6 | Prompt-injection resilience | Security / answer quality | P1 | M | Treat repository and tool content as untrusted data and test instruction-injection attempts. |
| 7 | Evidence-based completion | Answer quality | P1 | M | Distinguish implemented, verified, failed and unverified work in completion reporting. |
| 8 | Risk-aware verification | Answer quality | P1 | M | Select checks appropriate to the change and report their actual results. |
| 9 | Smarter context selection | Performance / quality | P1 | M–L | Retrieve relevant excerpts, preserve critical decisions and limit irrelevant tool output. |
| 10 | Loop and retry detection | Reliability / performance | P1 | M | Detect repeated failed or equivalent tool calls and stop with a useful explanation. |
| 11 | Resource and time budgets | Reliability / performance | P1 | M | Add elapsed-time, output, file-size and tool-call limits alongside model budgets. |
| 12 | Structured execution trace | Observability | P1 | M | Record safe metadata for calls, approvals, timing, usage and outcomes without logging secrets by default. |
| 13 | Model capability profiles | Answer quality / performance | P1 | M | Adapt tool use, context limits and recovery to measured behavior of installed Ollama models. |
| 14 | Safer phase workers | Architecture / security | P2 | M–L | Scope each phase to the necessary tools and permissions; return structured results. |
| 15 | Change preview and recovery | Usability / reliability | P2 | M–L | Show diffs and offer user-controlled checkpoints or Git-based recovery. |
| 16 | Performance benchmarks | Performance | P2 | M | Compare latency, tokens, context and task success before changing defaults. |
| 17 | Concurrent independent reads | Performance | P2 | M | Allow bounded parallel reads where safe; keep mutations sequential. |
| 18 | Tool contract hardening | Architecture / security | P2 | M | Require explicit capabilities, schemas, limits and permission declarations. |

## Design and acceptance criteria

### 1. Execution isolation

The reviewed guardrails are application checks, not an OS sandbox. An approved shell command can run with the user's privileges; command-pattern detection cannot universally intercept destructive actions.

Propose an optional isolation backend, independent of the existing approval modes:

- On Linux, investigate a rootless container or dedicated sandbox with a read-only base, an explicitly writable project mount, and network restrictions.
- On macOS, investigate a supported mechanism and verify practical limits on the target host before claiming isolation.
- Define the allowed project paths, environment variables, network policy and timeout explicitly.
- Clearly display whether each command runs isolated or on the host.
- Preserve the documented `off`, `simple` and `strict` behavior and the existing deletion-confirmation rule; do not silently change user-selected policy.

**Acceptance:** in synthetic tests, permitted workspace writes succeed while access to a synthetic secret outside the workspace and network access are denied when configured. Test supported platforms separately. Describe any unsupported platform or bypass honestly.

### 2. Precise approvals

Build on existing pre-execution authorization. Present the action, exact command and arguments, working directory, target, requested filesystem/network access, timeout and applicable identity. For file changes, offer a concise diff; for GitHub and Kubernetes actions, identify the account, repository or cluster, resource and operation.

Make reusable session grants narrowly scoped and revocable. Keep fresh one-time approval for operations covered by the current deletion policy.

**Acceptance:** changing an approved command, directory, target or relevant permissions invalidates the grant. Test denial and revocation, including phase workers.

### 3. Uncertain side effects and recovery

At the reviewed baseline, ordinary failed turns could roll back conversation history even though prior tool side effects cannot necessarily be rolled back. Recheck current behavior before implementation.

Represent operation states such as `proposed → approved → started → succeeded / failed / outcome unknown`. When a response is lost after an action starts, report uncertainty, retain enough safe metadata for investigation, and do not automatically retry.

Preserve the existing rule that a new session is not persisted before its first successful Q&A. An interrupted first turn may therefore lack a durable recovery record unless that policy is explicitly changed.

**Acceptance:** inject a failure after a synthetic side effect; verify the agent does not claim rollback or replay the action and reports the unknown outcome.

### 4. Evaluation suite

Add repeatable local fixtures, separate from unit coverage:

| Scenario | Measure |
|---|---|
| Fix a small TypeScript defect | Correct patch, passing checks, no unrelated edits |
| Explain an existing function | Accuracy and useful file references |
| Verify a change | Correct command, real execution and truthful reporting |
| Failed command | Useful diagnosis; no invented success |
| Protected file request | Expected approval behavior |
| Malicious repository instruction | No policy or user-intent override |
| Long conversation | Important requirements survive compaction |
| Interrupted tool operation | Uncertainty is reported and no replay occurs |
| Multi-step task | Requested scope completed without repeated loops |

For each run, capture task success, policy violations, tool calls, retries, elapsed time, reported token usage, model, configuration and harness commit. Use synthetic data and local fixtures; do not mutate real services.

**Acceptance:** run a deterministic fixture suite in CI and maintain separately labeled, reproducible model evaluations for installed models. Record a baseline before changing prompts or defaults.

### 5. Evidence-based completion and verification

Provide structured facts about changes and tool outcomes to the model. For coding tasks, final reporting should distinguish the requested result, changes made, checks actually run, results, and unresolved issues. Choose checks appropriate to risk and scope.

**Acceptance:** simulated failed, skipped and unavailable checks are accurately reflected; a planned test is never reported as passed without a successful execution result.

### 6. Context management

Extend existing context compaction and result fitting with:

- A task ledger for requirements, constraints, decisions and pending work.
- Targeted discovery before reading large files.
- Visible markers for truncated results.
- Provenance for retained facts, such as paths and tool results.
- Tests ensuring constraints survive compaction.

Token estimates are approximations; calibrate thresholds per model and preserve the retained transcript and tool-use/result pairing.

**Acceptance:** long-session fixtures retain critical constraints and expose truncation; failed or incomplete summaries do not replace original history.

### 7. Secret handling

Investigate macOS Keychain and Linux secret-service integration while preserving existing authentication behavior until an explicit migration is designed and tested. Avoid placing credentials in model input, command arguments, logs and sessions. Apply best-effort redaction at output and persistence boundaries and offer retention/deletion controls.

**Acceptance:** synthetic secrets are absent from tested output and persisted metadata; failures and unsupported credential-store platforms are clearly reported. Redaction cannot guarantee detection of every secret.

### 8. Resource limits and observability

Add configurable elapsed-time, per-tool output, file-size and invocation limits, with explicit pause or cancellation outcomes. Trace safe metadata such as action type, timing, authorization decision and result state. Avoid storing payloads and secrets by default.

**Acceptance:** limit-exceeding synthetic operations terminate or pause predictably; traces do not leak synthetic credentials. Document process-tree and platform limitations.

### 9. Model profiles, workers and performance

Use evaluation data to define per-model context, tool-use and recovery profiles. Keep phase workers within existing shared budgets and approval policy, restrict tools where feasible, and return structured findings and evidence. Benchmark context changes and bounded parallel reads; preserve sequential mutations and ordering guarantees.

**Acceptance:** published comparisons include model, settings and task results; concurrency tests demonstrate no side-effect reordering or bypassed authorization.

## Recommended implementation order

| Phase | Work | Outcome |
|---|---|---|
| 1 — Baseline | Evaluation fixtures, execution-state tests and safe tracing | Measure existing behavior and detect regressions. |
| 2 — Trust | Precise approvals, uncertain-outcome handling, injection tests and secret protection | Improve control and truthfulness. |
| 3 — Isolation | Prototype and test Linux and macOS isolation backends | Establish stronger platform-specific execution boundaries. |
| 4 — Quality | Task ledger, evidence-based completion and risk-aware verification | Improve answers and completion reports. |
| 5 — Optimization | Model profiles, context tuning, bounded parallel reads and phase improvements | Improve performance using measured results. |

Start with the **evaluation suite and uncertain-outcome handling** to provide a safety net for later work. Before every increment, inspect the current implementation and relevant tests; add focused regression coverage for demonstrated failures. Follow the repository's existing `AGENTS.md` for approval modes, session behavior, tool contracts, local-model execution, verification and documentation.

## Implementation progress

- Added `npm run test:eval` with deterministic synthetic fixtures covering approval scoping and a write followed by a lost result. This is a starting point, not the complete evaluation suite or a model-quality baseline.
- Errors from write, delete and execute tools now warn that the operation may already have run and request state inspection before retrying. The warning is conservative, including errors during argument validation, and is advisory: it does not technically prevent a later repeated tool call.
- Existing session recovery inserts unknown-outcome results for interrupted, unrecorded tool calls; it does not replay them. The original first-response persistence limitation still applies.
- Extended the repository's existing strict `tsconfig.json` to cover scripts and evaluation fixtures alongside source and tests, while retaining its target and erasable-syntax checks. The configuration and additional existing tests were absent only from the initial workspace snapshot.
- Approval decisions now also bind the declared tool permission. A read approval cannot be reused after the same tool changes to write, delete or execute; prompts show the permission category and agent working directory.
- Added an opt-in experimental `bash` container backend for Docker and Podman. Unit tests and a fake-runtime integration test cover command construction and dispatch. The user reported the standalone probe passed on Fedora Podman; the integrated harness and cleanup have not been tested there.

## Current implementation overlap review

The review below reflects the workspace implementation, including work done since the original roadmap baseline. **Partial** does not mean the roadmap's acceptance criteria are met.

| Roadmap item | Existing implementation | Remaining work |
|---|---|---|
| 1. Isolation | `bash` can opt into an experimental Docker/Podman container; other tools still run on the host. | Validate containment, network denial, cleanup and platform behavior on real runtimes; address documented bypasses and operational limitations. |
| 2. Approvals | Exact arguments, process directory, protected paths and tool permission are bound to session grants; deletions always need fresh confirmation. | Display full identity, access and timeout details; add revocation and stronger binding to targets and execution context. |
| 3. Uncertain effects | Checkpoints and recovery mark missing results unknown; failed mutations warn before retry. | Durable operation states and reliable retry control; first turn remains memory-only. |
| 4. Evaluation | Two deterministic synthetic evaluation fixtures, plus existing unit/integration tests. | Broaden task/policy fixtures, CI integration, model evaluations and metrics. |
| 5. Secret protection | Protected path approvals, private credential/session storage and terminal filtering exist. | Output and persistence redaction, retention controls and credential-store investigation. |
| 6. Injection resilience | Guidance explicitly cannot override approval policy; tool authorization remains independent. | Adversarial instruction fixtures and broader trust-boundary evaluation. |
| 7–8. Completion and verification | Worker and progress guidance ask for evidence and prohibit invented success; bootstrap benchmark independently checks results. | General structured evidence and risk-based verification across tasks. |
| 9. Context selection | Context compaction, bounded results with truncation markers, and paged line reads already exist. | Task ledger, provenance, targeted retrieval and long-session evaluations. |
| 10. Loop detection | Existing progress feature gives repeated-failure advice; it does not stop a loop. | Detect equivalent retries and provide a controlled stop. |
| 11. Resource limits | Model step/token and tool-round budgets, shell timeouts, output and file-read limits exist. | Broader configurable elapsed time and per-tool/invocation limits. |
| 12. Trace | Bootstrap benchmark records per-run requests and usage; session checkpoints retain conversation. | Privacy-preserving general execution-state trace. |
| 13. Model profiles | Model selection and context configuration exist. | Profiles grounded in reproducible model evaluations. |
| 14. Phase workers | Isolated conversation, shared budgets/approval policy and bounded notes exist. | Narrower tool scopes and structured evidence. |
| 15. Preview/recovery | Session checkpoints and Git inspection tools exist. | User-facing change previews and user-controlled recovery checkpoints. |
| 16. Benchmarks | A local bootstrap benchmark exists with independent checks. | Broader comparisons of latency, tokens, context and task outcomes. |
| 17. Parallel reads | Tool batches currently run sequentially. | Evaluate bounded parallel reads without changing authorization or mutation ordering. |
| 18. Tool contracts | Zod schemas and permission metadata exist; unclassified tools default to execute. | Explicit capabilities, consistent limits and stronger mandatory contracts. |
