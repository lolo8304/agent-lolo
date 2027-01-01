# P0 coding-session implementation

Date: 1 January 2027. Implements the first containment increment of [AL-01–AL-04](pong-react-reliability-action-plan.md); see the [incident analysis](pong-react-session-analysis-2027-01-01.md) for evidence.

## Runtime behavior

The CLI passes `MAX_TASK_MS` (default 300000) as `Agent.maxTaskMs`; library callers opt in with that option. A deadline covers the entire manual task, including approval waits, summaries and phase work. Cancellation scopes merge inherited signals so workers cannot replace the root deadline. Late model responses are excluded from retained history. Managed processes retain partial diagnostics and wait for close after termination. If an escaped descendant retains output pipes, the runner closes its owned handles after the direct child exits so cancellation can finish; this does not prove the escaped process terminated. Unix process groups cover ordinary descendants; detached descendants and Windows process trees are not guaranteed to terminate. Synchronous CPU-bound JavaScript and uncooperative custom tool handlers cannot be forcibly preempted in-process.

`run_check` uses the shared shell-free process capture path with executable/args/cwd/target and at most 20000ms. Its status describes process completion, not semantic task completion or test discovery. Bash uses the same capture path after a syntax check and enables pipefail. The heredoc check targets closing delimiters followed by `&&`, `||` or `;`; it is a conservative check, not a full shell parser. Command output fitting preserves status, target and the beginning/end of diagnostics in both profiles.

`progress:loops` is enabled by default with a threshold of three in both profiles. Failed run_check calls and recognized legacy npm/test/build commands consume a task-local verification allowance even when other edits succeed or targets are renamed. Exact-operation failures remain independently counted. Denied and unexecuted operations do not consume repair attempts; unknown side effects pause immediately. Arbitrary shell intent cannot be recognized reliably: run_check is the supported verification path. These controls never grant or change approval permissions.

## Execution method recommendation

There is no execution method that guarantees zero syntax, type or runtime errors. Reduce avoidable failures by making execution typed and explicit:

| Task | Preferred path | What it establishes |
|---|---|---|
| Shell orchestration | Bash syntax check, then pipefail execution | Shell parsing and actual pipeline status |
| TypeScript checks | Existing project compiler script through run_check | Type correctness for the compiler's actual input set |
| JavaScript syntax | node --check with the correct module mode | Syntax, not runtime correctness |
| Python syntax | Python parser/compiler with an explicit source file or stdin | Syntax, not imports/dependencies or runtime correctness |
| Tests/builds | Existing package script through run_check | Actual process completion; inspect discovery and assertions separately |

Dedicated Python and JavaScript tools would be useful thin adapters over the managed process runner: explicit language/module mode, source through stdin or a file, literal arguments, optional validation, then execution. They should not be Bash tools containing nested Python/JavaScript strings. Keep one lifecycle/cancellation/output implementation shared across adapters. The subsequent [script-runner increment](script-runners.md) implements these adapters with mandatory validation; the original P0 increment added run_check and strengthened Bash.

Do not modify application behavior merely to make an assertion pass. Reproduce the first meaningful diagnostic, make one supported change, validate syntax/types, then run focused tests. This catches errors early without pretending validation is a semantic proof.

## Delivered scope and remaining work

| Action | Delivered in this increment | Remaining |
|---|---|---|
| AL-01 | Cumulative steps/tokens and per-harness rounds; no budget renewal through summaries; retries/phases share root model/token totals | Durable missing-usage accounting belongs to AL-05; token totals are checked after responses, so a single response can cross the allowance |
| AL-02 | CLI five-minute deadline, library maxTaskMs, inherited cancellation, interruptible approvals, blocked remaining calls, late inference suppression | Separate approval-wait metrics (AL-05), richer current-state blocker reports (AL-06); custom synchronous/uncooperative code cannot be forcibly preempted |
| AL-03 | run_check, real exit/status/duration, bounded head/tail JSON, syntax preflight, pipefail, malformed-heredoc protection, process-group cleanup and partial output | Semantic runner-summary/test-count parsing and explicit scripted-repair postcondition checks; language-specific adapters delivered in the [follow-up](script-runners.md) |
| AL-04 | Default three-failure protection in both profiles; task-wide failed-check cap across renamed targets, command variations and successful edits; denial/unknown distinctions | Diagnostic taxonomy and verified progress transitions (AL-06); arbitrary Bash intent is not inferred reliably |

Existing home files and live pong-react sources were not edited. New defaults are packaged for new configuration; existing blank MAX_REPEATED_FAILURES resolves to the profile default of three. MAX_STEPS/MAX_TOKENS/MAX_TOOL_ROUNDS now impose cumulative effort limits instead of renewing on compaction. Update oversized existing limits deliberately if needed; this increment never rewrites them.

## Regression evidence

The red/green cycle reproduced token refunds, repeated-compaction limit bypass, pipeline false success, malformed heredocs, missing run_check, disabled standard-profile loop stopping, verification-target renaming, clipped invalid JSON, a request starting after deadline, and approvals surviving a deadline. Controlled process tests cover actual failures, timeout after apparent passing output, syntax preflight without earlier side effects, literal arguments, UTF-8 byte limits, inherited descendant pipes and escaped descendants that would otherwise hold cancellation open.

Relevant tests:

- `test/features/guard-rails/budget.test.ts` and `test/harness.test.ts`: cumulative budgets, summaries and complete blocked tool results.
- `test/task-deadline.test.ts`: in-flight inference, request hooks, approvals, remaining batch calls, fresh turns and phase inheritance.
- `test/features/progress/loops.test.ts` and `test/agent-profile.test.ts`: repair caps across edits/targets, profile defaults, denials and unknown outcomes.
- `test/tools/run-check.integration.test.ts`, shell and shared-process integration tests: real subprocess outcomes, syntax/heredocs, pipeline failures, timeouts and process cleanup.
- `test/features/context/command-result.test.ts`: bounded valid JSON with final diagnostics and verification metadata, including the minimum allowance.

## Verification record

All final checks passed on 1 January 2027:

| Check | Result |
|---|---|
| `npm run check` | Passed; no TypeScript errors |
| `npm run verify:skills` | Passed; production catalog validates |
| `npm run test:coverage` | 423 passed, 0 failed; approximately 66 seconds |
| Coverage | 96.19% lines, 94.06% branches, 93.39% functions; all exceed 86% |
| Documentation/whitespace | Local links resolve, git diff --check clean, agent.md remains below its 64 KiB runtime limit |

The coverage command includes the full test suite and controlled integration fixtures. No real Ollama inference benchmark was run, so this result establishes harness correctness against the regression suite, not a measured improvement in model throughput. Final tests include both process-runner edge fixes. Validation uses synthetic temporary projects and test providers, not the live pong-react project.
