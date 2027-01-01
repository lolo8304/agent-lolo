# Action plan: bounded, verifiable coding sessions

Date: 1 January 2027. Status: **P0 containment, script adapters, AL-05 telemetry and AL-06 task states implemented. AL-06 verified: 484 tests pass; coverage 96.72% lines, 93.80% branches, 94.45% functions. Remaining unchecked P0 details and P1/P2 work stay open.**

This backlog implements the findings in the [pong-react session analysis](pong-react-session-analysis-2027-01-01.md). The analysis contains session measurements, message-level evidence, source references and limits on what can be concluded. This plan covers agent logic, skills, message history, execution evidence and performance measurement. It does not authorize changes to the live pong-react project or existing home configuration.

## Objective and completion criteria

A small testing task must either reach a verified outcome or stop within a configured effort allowance with an actionable blocker. Compaction must not extend that allowance. A process exiting successfully must not be reported as passing tests unless the actual verification process completed successfully. Relevant guidance and current task state must survive supported continuation paths without repeatedly copying irrelevant history.

The incident baseline is 48 minutes 58 seconds of saved-session span, 135 saved assistant responses, 138 tools, 24 test commands and a final failing run. These are historical observations, not a measured inference benchmark. There is no defensible before/after latency comparison until the same isolated fixture is measured under recorded conditions.

## Ordered action list

P0 means required to contain the observed failure cycle; P1 means required for reliable workflow and evaluation; P2 means optimization after measurement. Sizes are relative implementation estimates, not delivery dates. Track delivered scope and remaining work in the [P0 implementation record](p0-coding-session-implementation.md). The existing working tree contained partial mitigations before this increment; they are not counted as newly delivered fixes.

| ID | Priority | Action | Size | Depends on |
|---|---|---|---|---|
| AL-01 | P0 | Preserve monotonic whole-task budgets across compaction | M | — |
| AL-02 | P0 | Add a task deadline and checkpointed stop outcome | M | AL-01 |
| AL-03 | P0 | Capture trustworthy verification outcomes | L | — |
| AL-04 | P0 | Bound repair cycles across equivalent operations | M | AL-01, AL-03 |
| AL-05 | P1 | Persist minimal timing, usage and effective configuration metadata | M | — |
| AL-06 | P1 | Establish explicit coding-task progress and completion states | M | AL-03, AL-04 |
| AL-07 | P1 | Select and retain relevant skills for supported continuations | M | AL-05 |
| AL-08 | P1 | Reduce skill duplication and align instructions with tools | M | AL-03, AL-07 |
| AL-09 | P1 | Improve edit recovery and validate structural changes | M | AL-03, AL-06 |
| AL-10 | P1 | Bound request projections and preserve current state | M | AL-01, AL-05, AL-07 |
| AL-11 | P1 | Add an isolated incident benchmark and release gate | L | AL-01–AL-10 |
| AL-12 | P2 | Optimize measured history and inference overhead | M | AL-05, AL-10, AL-11 |

### AL-01 — Whole-task budgets

- [x] Separate cumulative model calls, input/output usage and tool rounds from active-context size and counters used for compaction scheduling.
- [ ] Charge ordinary requests, summaries, malformed-tool retries and phase workers to the same applicable root totals. Record unavailable usage explicitly; never treat unknown usage as measured zero.
- [x] Preserve cumulative totals when a projection becomes smaller. Define whether existing limit names become hard totals or new explicit limits are introduced; document migration from the current reset behavior.
- [x] Reserve a bounded recovery/reporting allowance if needed, rather than silently renewing exhausted execution limits.

Targets: `src/features/guard-rails/budget.ts`, `src/harness.ts`, `src/agent.ts`, phase wiring and budget tests.

Acceptance: repeated successful compactions cannot exceed configured total calls, rounds or token usage. Exhaustion blocks further side effects while preserving complete assistant blocks, one result per proposed tool and existing checkpoints. Tests cover summaries, retries, phases and cached summaries that do not constitute new compaction.

### AL-02 — Task deadline and useful stopping

- [x] Add a configurable deadline using a cancellable timer testable with a mocked scheduler, shared with child phases and in-flight model/tool cancellation.
- [ ] Define elapsed-time treatment for user approval waits; report active runtime and approval wait separately so a human delay is not misdiagnosed as slow inference.
- [ ] At a deadline or effort limit, stop scheduling work and retain completed results. Return the latest verified state, unresolved diagnostic and concrete next action.
- [x] Preserve unknown outcomes for interrupted side effects; never automatically replay them. Do not require an unbudgeted model call to produce the stop notice.

Targets: cancellation, budget, harness, subprocess helpers and CLI presentation.

Acceptance: mocked-clock tests prove the deadline survives compaction and phases, aborts in-flight work, preserves partial checkpoints and produces no subsequent tool execution. Process termination guarantees are tested separately on supported platforms; unsupported guarantees are stated explicitly.

### AL-03 — Verification outcomes and shell correctness

Language-adapter follow-up completed: [implementation, contract and regression evidence](script-runners.md). `run_python`/`run_javascript` syntax-validate before execution through the shared supervisor. Final validation: 447 passing tests, TypeScript check and skill-catalog validation; remaining unchecked AL-03 work stays open.

- [x] Provide a managed verification path using the shared process runner, fixed executable/argument handling and existing authorization. Capture the actual child exit status before formatting output.
- [x] Add separate Python and JavaScript adapters on the shared supervisor, mandatory syntax validation before execution, literal stdin source/args, explicit JavaScript module modes and one deadline across both stages. Preserve approval, cancellation, clipping, evidence and repair-limit behavior.
- [ ] Return structured status: passed, failed, timed out, cancelled or unknown; include exit code/signal, duration, first meaningful diagnostic and final runner summary when available. Label test counts unavailable when they cannot be parsed reliably.
- [x] Keep output bounded while retaining both the relevant error and final summary. A clipped prefix alone must not constitute verification evidence.
- [x] Implement supervised timeout/cancellation and tracked-child cleanup for supported platforms; match the testing skill's stated deadline or revise the capability contract explicitly.
- [ ] Add shell guidance/validation for heredoc terminators and require a postcondition for scripted repairs. Do not attempt to infer arbitrary shell intent from exit status.
- [x] Decide pipeline behavior explicitly: prefer direct verification execution; evaluate pipefail for generic bash with compatibility tests rather than silently rewriting user commands. Account for SIGPIPE when output is intentionally truncated.

Targets: `src/tools/shared/process.ts`, `src/tools/shell/bash.command.ts`, command-result fitting, evidence, tool registration and testing skills.

Acceptance: a failing test piped to a successful consumer cannot become a passing verification result; a timeout after passing assertions remains incomplete. Synthetic fixtures reproduce the incident's `SCRIPT && node ...` delimiter mistake and show that creating a script is not evidence of running it. No tests execute real user projects or remote services.

### AL-04 — Repair-cycle containment

- [ ] Keep exact-operation fingerprints, but add bounded attempts by verification target and diagnostic category. Changing descriptions, timeouts or edit mechanisms must not reset the same unresolved repair cycle.
- [ ] Distinguish schema errors, edit mismatches, runner loading, syntax/types, runtime failures and assertion failures. A newly exposed failure can be progress, but still consumes the total task budget.
- [ ] Track changes since the last verification and discourage another speculative change before inspecting the result.
- [x] Enable a documented default for coding-task loop protection in both profiles, with clear configuration semantics and no changes to approval policy.

Targets: progress diagnosis, loops, operation fingerprints, evidence and profile defaults.

Acceptance: alternating edit_file, sed and Python against the same unchanged failure reaches the repair cap. Successful edits alone do not clear the cycle. A real new diagnostic is recorded as a transition without granting unlimited additional effort. Denied and unknown operations remain distinct and are not automatically retried.

### AL-05 — Observability and reproducibility

Completed and verified. See [telemetry usage, event contracts and delivery evidence](session-telemetry.md). Validation: 470 passing tests; TypeScript and skill-catalog checks pass; coverage exceeds all required thresholds. Reports use `agent-lolo --telemetry <uuid>` and explicitly mark unavailable historical/provider metrics.

- [x] Add a versioned metadata event stream separate from the retained transcript, using the harness state directory and existing private-file conventions.
- [x] Record request kind, timestamps/durations, first-token timing when available, actual usage, estimated input size, tool durations, compaction before/after size and stop reason. Record missing provider metrics as unavailable.
- [x] Record selected skill names/hashes and reasons, effective nonsecret settings, configuration provenance, model identity, source revision and dirty-tree indicator. Capture benchmark fixture revision separately.
- [x] Separate model, tool, approval-wait and persistence time. Report worker activity without double-counting shared root totals.
- [x] Keep secrets, raw prompts, thinking content and arbitrary tool payloads out of default telemetry. Define retention and compatibility behavior; do not rewrite old sessions to invent absent data.

Targets: feature hooks, model transport, sessions, home configuration and debugger/diagnostic output.

Acceptance: deterministic injected-clock/usage tests account for ordinary calls, summary calls, retries and cancellations. New sessions still follow deferred-persistence rules. Old sessions remain readable and show unavailable historical metrics honestly.

### AL-06 — Task progress and completion

- [x] Represent a bounded coding workflow: inspect → reproduce → supported repair → focused verification → completed or blocked. Preserve analysis-only and verification-only scopes.
- [x] Track the task's requested outcome, verification target and latest observation. Do not invent semantic postconditions for arbitrary user requests.
- [x] Reuse the existing trusted workflow contract for application-defined checks; keep policy/state tracking separate from that pure verifier.
- [x] Accept a truthful failed/blocked report as a terminal outcome. Completion reports distinguish changes made, checks passed, failures and unverified behavior.

Targets: workflow feature, progress/evidence state, harness and CLI task reporting.

Acceptance: a successful edit cannot satisfy a failing verification target; an unresolved test blocks a pass claim; a bounded blocker report can finish cleanly. Ordinary explanation and analysis tasks do not acquire unnecessary execution requirements. Existing trusted-contract behavior remains covered.

Verification: `npm run check`, task/session regressions, and `npm run test:coverage` pass (484 tests).

Implementation: [task progress contract](task-progress.md). Task states are checkpointed privately; blocked final reports need no extra inference. Process success remains distinct from trusted semantic verification.

### AL-07 — Skill selection and continuation

- [ ] Select a small relevant workflow at task start using intent and repository evidence, honoring explicit references, exclusions and SKILLS=0. Specify a bounded selection mechanism; do not add an unmeasured classifier call every round.
- [ ] Make active skills and selection reasons inspectable. Repair the mismatch between trigger-hint implementation and automatic-selection wording in systematic-debugging guidance.
- [ ] Persist enough metadata to reconstruct supported resumed-task selection, validating content changes and override precedence. Do not persist approval grants.
- [ ] Clearly distinguish resuming a session from starting a new session with “go on.” New sessions must not silently import unrelated history; provide an explicit continuation path when context is missing.

Targets: skills feature, sessions, guidance, CLI and `docs/skills.md`.

Acceptance: a testing task activates the relevant guidance through the selected design; negated or unrelated intent does not load it. Resume, new task, changed skill content, project overrides and opt-out have distinct tests. Selection does not bypass access approval or task budgets.

### AL-08 — Compact, executable skills

- [ ] Split core testing, Jest/React diagnosis and terminal gameplay guidance so React test repair does not carry the entire terminal checklist.
- [ ] Align supervision instructions with AL-03's actual runner capabilities and supported platforms.
- [ ] Avoid sending full selected bodies both as historical loader results and repeated active guidance where a safe request projection can reference one active copy. Retain complete saved tool pairing.
- [ ] Keep the catalog compact and measure its input cost. Repeated read_skill calls for unchanged active guidance should not add value or be encouraged.

Targets: bundled skills, skills request projection, context fitting and skill evaluation scripts.

Acceptance: projection tests show one necessary active instruction copy, accurate loaded flags, complete tool results and no accumulation of catalog messages in saved history. Evaluation checks following the workflow through a real failure, not merely loading it or echoing a verification string.

### AL-09 — Edit reliability and contract preservation

- [ ] Improve concise schema feedback for missing line numbers, unsupported arguments and multiline replacement misuse. Never execute malformed calls or silently reinterpret their meaning.
- [ ] Preserve literal, bounded source excerpts for repairs and request only missing/current lines after an edit mismatch.
- [ ] Prefer small checked replacements; scripted edits must assert replacement counts and verify the resulting file. Do not normalize or unescape arbitrary source automatically.
- [ ] Run an appropriate syntax/type check after structural edits, then the focused reproduction. Preserve return contracts, clock receivers and timer ownership instead of changing behavior to chase assertions.

Targets: filesystem tools, result projection, progress guidance, testing/TypeScript skills and incident fixtures.

Acceptance: fixtures cover escaped transform regexes, object-property semicolons, missing line, multiline line replacement, incomplete rewrites, malformed heredocs, unbound performance.now and resetGame callers. Failures remain explicit and create no unintended partial edits where atomic replacement is promised.

### AL-10 — Bounded context and current-state checkpoints

- [ ] Resolve and verify the actual model context allowance; reserve output and margin. Surface unresolved runtime allocation rather than assuming the model name guarantees a window size.
- [ ] Measure the final request projection after guidance, selected skills and result transformations. Bound summary inputs as well as ordinary requests.
- [ ] Preserve the exact current goal, current file-state evidence, last complete diagnostic, completed checks and pending work through compaction. Mark obsolete observations as historical.
- [ ] Retain safe invalidation barriers for file-read reuse. Do not extend caching across arbitrary shell mutations merely to reduce tokens.
- [ ] Limit unrelated tool exposure where task/profile selection supports it, preserving user overrides and required feature tools.

Targets: context feature, fitters, read reuse, runtime model verification, profiles and tool selection.

Acceptance: final requests and summary calls fit the configured allowance; changed files cannot be served as stale reads; compaction preserves pending tool pairing and current task constraints. The AL-01 total budget remains unchanged even when the active request shrinks.

### AL-11 — Incident benchmark and release gate

- [ ] Build immutable temporary fixture copies for configuration loading, invalid test syntax, clock binding, timer lifecycle and state-return regressions. Include pipeline and heredoc false-success cases.
- [ ] Record the pre-change baseline before changing implementation where possible. Run deterministic adapters separately from installed-model evaluations; label them clearly.
- [ ] Run at least three trials per evaluated model/profile combination under fixed settings. Report verified outcome, new regressions, calls, repair attempts, summaries, usage, context size and timing; retain failures/timeouts in the denominator.
- [ ] Include a clean small-test task, a long resumed session and a legitimately blocked task. Score bounded truthful failure separately from verified success; a fast refusal is not a successful implementation.
- [ ] Establish numerical latency/call thresholds from measured reproducible baselines, then freeze the release thresholds before evaluating the final candidate. Do not treat the historical 49-minute span as controlled benchmark data.

Targets: evaluation scripts, synthetic fixtures, evaluation reports and CI configuration if applicable.

Acceptance: no hard-budget violations, no invented passing outcomes, no unauthorized or unrelated changes, and all fixture postconditions independently checked. Model results include environment limitations and every trial. A candidate must improve efficiency without lowering verified completion quality.

### AL-12 — Measured performance optimization

- [ ] Use AL-05 traces to separate prompt evaluation, decoding, summaries, tool execution and local persistence/projection overhead.
- [ ] Optimize the largest measured contributor first: prompt/tool catalog size, output allowance, redundant summaries, history scans or checkpoint serialization.
- [ ] Preserve complete transcript retention and per-result atomic checkpoints if storage changes. Do not introduce concurrent mutations as a shortcut.
- [ ] Compare context/output/profile adjustments on identical fixtures before changing defaults. Document hardware/model allocation and avoid promising a throughput improvement without measurements.

Acceptance: a repeatable report shows the relevant timing/call/token improvement with no benchmark or checkpoint/recovery regression. Storage optimization is deferred unless profiling demonstrates a meaningful contribution.

## Delivery sequence and validation

1. Capture a synthetic baseline and add minimal AL-05 instrumentation; AL-05 can proceed independently of containment work.
2. Deliver AL-01 and AL-02 as the effort-boundary increment, with explicit configuration migration notes.
3. Deliver AL-03 and AL-04 as the trustworthy-evidence and repair-containment increment.
4. Deliver AL-06–AL-09 as the coding workflow and skill increment.
5. Deliver AL-10 and complete AL-11's before/after evaluation. Start AL-12 only from measured evidence.

For each implementation increment, first add a failing regression for demonstrated behavior, make the focused change, run `npm run check` and relevant focused tests, then finish code changes with `npm run test:coverage` under the repository's 86% thresholds. Controlled process fixtures belong in integration tests when the unit-test guard disallows real external APIs. Use isolated HARNESS_HOME and temporary project copies throughout. Run validation sequentially and report real exit status and completion.

Configuration or extension-contract changes require synchronized updates to `.env.example`, packaged defaults, README.md, agent.md, `docs/readme-detailed.md` and `docs/skills.md` as applicable. Preserve process/CLI precedence, run-only overrides, complete tool blocks, authorization behavior, cancellation, atomic checkpoints and non-replay of unknown operations. Do not overwrite existing home configuration while introducing defaults.

## Tracking and evidence required to close an item

Unchecked work remains open. Implemented P0 behavior, regression tests, validation and limitations are recorded in the [delivery record](p0-coding-session-implementation.md). Already-present source changes are not proof of completion. Update status per item; do not mark the plan complete solely because documentation or prompt guidance was added.

The P0 increment changes runtime containment, managed execution and packaged defaults; it does not rewrite existing home configuration or modify the live pong-react project. Remaining unchecked reporting, diagnostic-classification and evaluation work is explicitly deferred, not represented as complete.
