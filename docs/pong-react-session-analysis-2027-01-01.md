# agent-Lolo / pong-react session analysis — 1 January 2027

Follow-up: [prioritized implementation action list, acceptance criteria and validation](pong-react-reliability-action-plan.md). The analysis records the pre-implementation incident. See the [P0 delivery record](p0-coding-session-implementation.md) for subsequent fixes, verification and remaining work.

The latest saved pong-react session shows a failure to converge. Repeated model mistakes create more repairs, the shell reports successful processes that did not accomplish the intended work, and the harness continues without an independent progress limit. Growing context then increases the work required for subsequent inference and summaries. The evidence supports this feedback loop; it does not establish that local inference throughput itself deteriorated.

## Scope and evidence limits

Analyzed the working tree of `/Users/Lolo/git/agent-lolo`, the latest three relevant saved sessions, selected nonsecret runtime configuration values, and the complete public text/tool sequence in the latest session. Existing uncommitted source and skill changes were present before this review. No application or harness implementation was changed, no model requests were made, and no pong-react tests were rerun. A harmless temporary-file probe verified the heredoc behavior described below.

Latest session: `1b2e014f-f568-41e2-956e-2b49e5a7ecd3`, model `qwen3.5:9b`, working directory `/Users/Lolo/git/pong-react`, prompt `go on with testing the application`. Saved creation/update timestamps are 14:10:01–14:58:59 UTC (15:10:01–15:58:59 Zurich): 48 minutes 58 seconds. This is the saved-session span, not measured active model time; inference before first persistence and activity after the last checkpoint are not captured.

The session format stores messages but not individual timestamps, request projections, effective launch configuration, usage, summary calls, retry traces, or model timings. Therefore exact time attribution, actual request token counts, compaction count, and historical launch settings cannot be recovered. Current source/configuration findings describe the reviewed working tree and current files, not a proven immutable snapshot of the running process.

## Session measurements

| Measurement | Latest session |
|---|---:|
| Manual prompts | 1 |
| Saved messages | 271 |
| Saved assistant responses / tool rounds | 135 / 135 |
| Tool calls | 138 |
| bash | 84 |
| read_file | 28 |
| list_files | 4 |
| edit_file | 17 |
| replace_line | 4 |
| write_file | 1 |
| read_skill / run_phase | 0 / 0 |
| Explicit tool errors | 23 |
| edit_file failures | 8 of 17 |
| replace_line failures | 4 of 4 |
| Commands containing npm test | 24 |
| Those commands using a pipeline | 20 |
| Final result | Failing Jest run; no final completion response |

The saved JSON file was 476,497 bytes at inspection. Serialized block payloads were approximately 283K characters of tool results and 68K of tool calls. Aggregate saved thinking-block size was approximately 73K characters; its content is not reproduced here. These are storage measurements, not provider token counts or proof that all blocks reached every model request.

Earlier relevant sessions show that this work was already unresolved:

| Session | Saved span | Tool calls | Messages | Observation |
|---|---|---:|---:|---|
| `bd3bfd02…` | 11:41–11:47 UTC | 28 | 46 | Repeated reads and failed reads while attempting tests |
| `477e6446…` | 13:35–14:09 UTC | 16 | 26 | Loaded typescript-test once; still left test/config problems |
| `1b2e014f…` | 14:10–14:58 UTC | 138 | 271 | New session, no skills loaded, extensive repair churn |

These sessions are separate records. The latest starts with only its continuation prompt; it does not inherit the previous session's messages. The gaps between timestamps cannot be attributed to inference from the available records.

## What actually went wrong

Message indices below are zero-based positions in the saved messages array. They provide reproducible evidence locations without copying the entire transcript.

1. **An unnecessary initial failure.** At message 11, the model runs `npm test -- --config=jest.config.cjs --verbose` even though the package script already supplies that config. Jest rejects the duplicate option. It then runs npm test normally.
2. **Incorrect syntax diagnosis and reversal.** At 21 it treats an object-property semicolon as a TypeScript assertion/transformation issue. Its replacement still contains an invalid semicolon. At 45 it reverses the change into another invalid form. The first syntax diagnosis never becomes a verified small repair.
3. **Confusing output with source.** At 37 it attempts to replace npm console output inside `jest.config.cjs`. The edit correctly fails to match. This is model confusion, not a slow file tool.
4. **Escaping and schema failures.** Full-config edits repeatedly fail exact matching; replace_line calls at 57 and 59 omit the required line number. Later calls put a multiline replacement into a single-line tool, or pass timeoutMs to read_file. These consume model turns without changing the project.
5. **Broad shell repairs damage the file.** A sed edit at 173 creates duplication. The agent acknowledges corrupted test content, rewrites the test file at 181, then appends missing content after discovering that its rewrite was incomplete. Work expands from diagnosis to repairing its own edits.
6. **Malformed heredocs produce false progress.** At 207, 213 and 221, generated repair commands end their heredoc with `SCRIPT && node ...`. The delimiter must be alone on its line. Bash consumes the supposed terminator and subsequent commands into the created file. Results show empty stdout and exitCode 0; the node repair and verification never execute. A harmless local probe reproduced that behavior. The agent then spends more turns discovering that the supposed fix did not persist. Even after repairing the delimiter, the generated `.js` scripts use require in a type:module project, which would need a compatible execution mode.
7. **Successful edits introduce runtime regressions.** At 225 the model inserts a lastTick assignment on a timer that is still undefined; the failing run at 234 directly exposes it. At 253 it changes resetGame from returning an object to assigning this.gameState. An earlier constructor edit assigns `this.gameState = this.resetGame()`, so removing the return also breaks the caller contract. The final test output includes undefined resetGame results. A successful replacement is not validated semantic progress.
8. **Assertions drive speculative behavior changes.** The agent consults another pong project and confuses 25 with `(600 - 100) / 2`, which is 250. It shifts between random and centered initialization without first establishing the intended React behavior. This expands scope while the test baseline remains red.

The latest session therefore includes genuine project defects, invalid test syntax/configuration, tool misuse, shell construction bugs, and newly introduced regressions. Treating all of these as one undifferentiated “tests failing” task makes convergence much harder.

## Harness findings

### 1. Compaction renews task limits

`src/harness.ts:115` resets the task budget and tool-round counter after successful compaction. `recoverBudget` can invoke compaction when a budget or round limit is exhausted. `src/features/guard-rails/budget.ts:resetAfterCompaction` sets steps to zero and tokens to the compressed context estimate.

That combines two different concepts: fitting the next request and bounding total effort. A smaller prompt does not undo elapsed time, previous inference, or failed attempts. With repeated successful compaction, step/token/round limits cease to be whole-task limits. This behavior is documented and intentional in the current code, but is a poor fit for the user's expectation of bounded task duration.

Current home configuration selects standard, MAX_STEPS=100, MAX_TOOL_ROUNDS=100, MAX_TOKENS=2000000 and COMPACT_AT=40000. The standard overlay sets MAX_OUTPUT_TOKENS=16000, MAX_RESULT=12000, all tool groups and no repeated-failure cap. CONTEXT_WINDOW is blank. Project/process/CLI overrides could have changed historical execution; the session does not record them. The 135 saved rounds prove that this run was not bounded to the nominal default ten rounds, but do not reveal exactly when limits reset.

**Recommended fix:** retain separate monotonic task totals and renewable context-window counters. Never reset total calls, elapsed time or total usage during compaction. On exhaustion, emit a concise checkpoint with the current blocker. Add regression coverage for repeated compactions exceeding a fixed total budget.

### 2. Tool success is mistaken for task progress

`src/tools/shell/bash.command.ts:19` executes through /bin/bash without enabling pipefail. For `npm test 2>&1 | head -100`, the pipeline normally reports head's status. Jest failure becomes a successful tool result. Twenty of 24 test commands use pipelines; output contains failures despite successful tool outcomes. Head can also discard the decisive stack trace or final counts.

The repeated-failure feature and evidence feature primarily trust is_error. Consequently even enabling them would not detect these underlying failures. The malformed-heredoc commands are a second example: the shell genuinely succeeds, but only at creating a file, not running the intended repair.

**Recommended fix:** provide a focused verification runner that preserves the actual test process exit status, retains diagnostic excerpts and final summary, and records structured pass/fail/timeout. Capture first, format afterward. Ensure shell pipelines preserve failures where appropriate, with compatibility tests. Do not equate exitCode 0 on an arbitrary shell command with passing tests or an applied repair.

### 3. Failure detection is optional and too operation-specific

Standard disables createLoopFeature by default (`src/agent.ts:144`, `src/features/models/profile.ts:22`). The advisory progress feature detects repeated fingerprints, but it cannot enforce a stop. Operation fingerprints omit display descriptions but otherwise distinguish many command/edit variations (`src/features/progress/operation.ts`). Switching from edit_file to sed to Python or modifying the command creates a different operation even when the same problem persists.

**Recommended fix:** enable bounded loop protection for coding tasks in both profiles. Add a task-level repair-attempt budget keyed to verification target and diagnostic family, alongside exact-call detection. Track “verification still fails after N changes,” with explicit state for newly introduced failures. Preserve valid incremental improvements rather than treating every red run as identical. After a small number of unsupported repairs, stop and summarize evidence instead of rewriting more files.

### 4. There is no default completion contract for interactive coding

The harness supports an optional workflow verifier, but normal construction forwards only an explicitly supplied options.workflow (`src/agent.ts:185`). Without it, an assistant response with no tools can end the turn regardless of verification. In this session the opposite failure occurred: every saved assistant response continued with tools. There was neither an enforced successful verification milestone nor a reliable “no progress” endpoint.

**Recommended fix:** use a light task state machine: inspect → reproduce → one supported repair → focused verification → finish or bounded escalation. Define the requested outcome and intended verification target. Permit reporting blocked/failed as a legitimate final outcome; do not require a pass at any cost.

## Skills findings

The latest prompt contains no explicit skill reference and the session has zero read_skill calls. In the current implementation, natural-language trigger words do not automatically load a skill. Only `$name` or `skill-name.md` mentions load automatically; otherwise the model must choose read_skill from the catalog (`src/features/skills/index.ts:129–146`). “Testing” in this prompt therefore does not ensure testing guidance is active.

The previous session loaded typescript-test, but selected skills are in-memory, scoped to the manual turn, and not restored as active selections across new sessions. “Go on” in a new session carries little context. There is also stale wording in skill-systematic-debugging.md claiming the harness selects on trigger words, contrary to the implementation's optional-hints contract.

The current typescript-test skill already explains several exact failures seen here: object-literal semicolons, coherent Jest transforms, receiver-bound browser methods, retaining pipeline status, and validating behavior contracts. More prose alone is unlikely to solve a run that never loads it. This skill also mixes a large terminal/gameplay checklist into a React test task and asks for managed background process supervision that the bash tool does not directly provide. That creates a capability mismatch and potentially substantial irrelevant guidance.

Loaded skills are included both in read_skill results and selected guidance projected into the manual user message on subsequent requests. The catalog is re-sent each request. This does not append a new persisted catalog every round, but still adds recurring input and can duplicate loaded bodies until old history is summarized.

**Recommended fixes:**

- Resolve a small relevant workflow once per task, with explicit handling of continuation prompts and negation. Record what was selected and why.
- Persist selected-skill metadata or reconstruct it on resume; distinguish resuming a session from opening a new one.
- Split core testing, Jest/React diagnosis and terminal gameplay into focused guidance. Keep irrelevant workflows out of the request.
- Make process-supervision guidance executable through an actual supported runner.
- Avoid duplicating full skill bodies in both historical results and active guidance while preserving tool-result pairing.
- Correct trigger-selection documentation and evaluate real failure recovery, not only successful skill loading.

## Message history and performance

The retained transcript is intentionally complete. Compaction creates a request projection rather than deleting saved history (`src/features/context/index.ts:46–145`). A large context.json therefore does not prove every model request contained the entire transcript.

Nevertheless, raw history grows substantially. Rough JSON-character/4 prefix estimates were approximately 18K at message 21, 43K at 101, 83K at 221 and 110K at 271. These exclude tools/system and are not actual prompt sizes. Repeated reads, changing file versions and repeated error output increase this raw volume. A summary must distinguish obsolete code from current state, making repeated speculative edits harmful to both input size and factual reliability.

Current request deduplication only collapses identical read_file observations within safe read-only spans. Shell operations form mutation barriers, so this session's frequent bash calls sharply limit reuse. Shell-based sed/cat reads also bypass read_file deduplication. Literal-file projection helps with backslash confusion, but clipped JSON results cannot always be decoded and remain escaped.

Feature ordering adds guidance/skills before compaction. The selected summary request receives the projected historical conversation, including that guidance. With no configured input allowance, summary chunks are not bounded to a verified runtime context window. Compaction can therefore itself become an expensive extra inference call. Actual summary counts and costs are not saved.

There is additional local overhead: each checkpoint clones and serializes the full transcript (`src/features/sessions/index.ts:50–60`), and request projection repeatedly scans/stringifies history and stored compaction prefixes. This grows with session length. At a roughly 0.48 MB file, there is no evidence that disk persistence is the principal source of a 49-minute delay; prioritize inference cycles and correctness before optimizing checkpoint storage.

PHASES=1 is configured, but the latest session never calls run_phase. Delegated worker execution is not an observed cause here. Likewise, the 16K output allowance is a cap, not evidence that each response generated 16K tokens. Missing per-request timings prevent distinguishing prompt evaluation, decoding, summaries, approvals and test duration.

## Recommended implementation order

1. **Prevent unlimited repair sessions:** monotonic task budgets, a wall-clock deadline, and a bounded verification/repair cycle that compaction cannot renew.
2. **Make evidence trustworthy:** a managed verification runner with real child status, bounded complete diagnostics and explicit timeout handling. Add shell regression cases for failed pipelines and malformed heredoc repair commands.
3. **Activate focused workflows:** task-level skill selection and continuation state, with skill metadata persisted for inspection. Keep the relevant testing/debugging rules compact.
4. **Validate edits before expanding scope:** schema feedback, smallest matching changes, syntax/type checks after structural edits, then focused tests. Require checked replacement counts in scripted edits. Avoid whole-test rewrites and behavior changes merely to chase assertions.
5. **Bound model input deliberately:** configure the actual local context window, reserve output and margin, restrict unrelated tools, and compact active history with a current-state checkpoint. Preserve total task limits.
6. **Measure before tuning throughput:** persist timing/usage events separately from the transcript: request kind, start/end, first token, estimated/actual input, output usage, tool duration, compaction size/count, selected skills, effective nonsecret config and source revision. Capture provider timing where available; do not invent unavailable metrics. Keep prompts/tool payloads out of telemetry by default.

A useful benchmark is this exact failure fixture: broken Jest setup, an invalid object property, a browser clock binding issue, and a state-return contract. Run against immutable temporary copies. Measure time to first reproduction, model calls, unsuccessful repairs, new regressions, final verified outcome and total tokens. Include cases where the correct outcome is a short blocker report. Do not rerun against or mutate the user's live pong-react checkout.

## Practical conclusion

The highest-value change is to prevent a model mistake from becoming an unbounded repair loop. The present code has useful mechanisms—complete tool pairing, atomic checkpoints, explicit compaction, schema validation and optional failure detection—but they are not combined into a bounded, evidence-driven coding workflow. The latest session demonstrates that gap much more directly than it demonstrates a raw model-speed problem.
