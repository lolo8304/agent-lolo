---
description: Investigate bugs, failures and unexpected behavior systematically before proposing a fix.
triggers: systematic-debugging, systematic debugging, debug, debugging, bug, bugs, fix, broken, failing, fails, failure, crash, crashes, root cause, unexpected behavior, unexpected behaviour, not working, does not work, performance problem, flaky
---
# Systematic debugging

Adapted for agent-lolo from the Codex-installed `superpowers:systematic-debugging` skill (Superpowers 7.1.0), including its root-cause tracing, condition-based waiting and validation techniques. This workflow is self-contained; using it does not call Codex or require a Codex installation at runtime.

The harness selects this file for the trigger words above or an explicit `$systematic-debugging` / `skill-systematic-debugging.md` reference in a user prompt. Selection is checked again on each new manual prompt and reused during that turn's tool rounds. A repository's `skills/skill-systematic-debugging.md` overrides the bundled file. The usual `SKILLS=0` opt-out and file-access approvals still apply.

Investigate the root cause before proposing or implementing a fix. Do not guess, stack speculative changes, suppress the error, or claim that a symptom disappearing proves the underlying issue is resolved. Follow these phases in order, using the repository's existing conventions and normal tool approvals.

## 1. Root cause investigation

- Read the complete error, stack trace, exit status and relevant logs. Record the expected behavior, observed behavior and exact reproduction command.
- Reproduce with the smallest reliable local example. If the failure is intermittent, collect evidence about conditions and timing instead of guessing.
- Inspect applicable project guidance, recent diffs, configuration changes, versions and relevant source/test files. Default to src/ for implementation and mirrored test/ files when the repository has no established layout.
- Trace invalid data backward from the failing operation through its callers to the original input or state transition. Check each component boundary to find where actual behavior first differs from expectations.
- Add narrowly scoped diagnostic instrumentation only when needed. Record safe state and sanitized evidence; never log credentials, token values, secret environment contents or unrelated protected files. Use isolated fixtures and fake providers rather than real accounts or production resources.

Exit this phase with evidence identifying what fails and why, or clearly state what additional evidence is missing.

### When tests pass but the application is broken

Treat a green suite as evidence only for the behaviors it actually exercises. Use read_file and rg through bash to compare the user's failing workflow with test setup, assertions, mocks, package scripts and the executable entry point. Identify the missing observation rather than blaming the runner. For example, assertions about initial coordinates, default scores and stop flags do not exercise animation, keyboard parsing, scoring, visible terminal frames or process shutdown.

- Trace which files the test command actually runs and which files the type check includes. A tsx test run can succeed without type checking; tests importing source also do not verify the compiled entry used by npm start. Inspect effective tsconfig and emitted paths when relevant.
- Inspect isolation and assertion strength. Shared suite-level state can make tests depend on order; a stop test can leave later cases testing an inactive game. Conditional assertions such as `if (game.canvas)` can pass without checking anything. Duplicate default-value checks add little confidence in behavior.
- Check what mocks remove. Mocked rendering, stdin, timers or canvas may hide the exact integration failure. Keep deterministic unit tests for logic, then add a focused boundary or executable-path check for the demonstrated gap instead of replacing all mocks with live dependencies.
- Distinguish assertion completion from command completion. Record the final summary and exit status; passing test lines followed by a supervised timeout indicate leaked resources or another unfinished task. Use a bounded child-process check for import side effects and shutdown, including timers, stdin and descendants. Forced exit is not proof of cleanup.
- Reproduce gameplay through explicit state transitions with injected randomness, clock or scheduler. Check paddle bounds after repeated updates, player control without competing AI, scoring when a ball misses, pause/resume, restart and win conditions. Verify that only one loop advances each instance; flags alone do not prove timers stopped.
- For terminal games, test the visible contract: frames contain the ball, paddles and score; movement changes their screen positions; redraw replaces the frame rather than scrolling logs. Check menu-to-playing transitions and parse real arrow-key sequences, including split input where the parser owns buffering. Use a managed PTY to verify animation, controls and terminal restoration when available; non-TTY captured output cannot establish interactive playability.
- Exercise relevant environment branches deliberately. For missing output, compare DISPLAY set/unset and TTY/non-TTY behavior using isolated child environments or injected streams. Report capability gaps rather than silently treating an untested branch as working.

For ESM require failures missed by tests, inspect whether the failing code is behind an isTTY guard. Piped npm test input can skip keyboard initialization entirely. A transpiling test loader may also differ from native Node ESM execution. Add a focused child-process regression using the production module mode and deliberately exercise the input branch; a synthetic isTTY/raw-mode stub can test initialization, but does not establish real interactive behavior. Capture stderr and assert successful exit with no termination signal or timeout. Confirm the regression fails with the original ReferenceError before replacing require with a top-level ESM import. Ensure package test scripts use the runner's test mode (for example tsx --test with the intended test-file pattern): running tsx followed by multiple filenames can execute only the first file and pass the others as program arguments. Verify discovery rather than assuming a shell glob runs every file. Finally, inspect entry-point catch handlers: console.error alone can print a startup failure and still exit successfully; set process.exitCode to a failure value after cleanup so supervisors detect it.

Write the smallest regression that would have caught the observed failure and confirm it fails for that reason before a fix. Assert user-visible outcomes or lifecycle guarantees, not the current implementation's incidental structure. High coverage and a larger test count do not replace this check. Respect analysis-only requests by reporting the missing tests without editing them.

## 2. Pattern analysis

Find a comparable working path in the same project. Read its complete relevant implementation and tests, then compare assumptions, inputs, state, ordering and dependencies with the failing path. Inspect the reference before copying a pattern. List meaningful differences and connect them to the observed failure.

## 3. One hypothesis at a time

State one specific, falsifiable explanation: what is wrong, why the evidence supports it, and which observation would disprove it. Test one variable with the smallest safe experiment, then inspect the actual result before continuing. If disproved, return to investigation and form a new hypothesis rather than piling on changes.

For asynchronous failures, wait for the relevant observable condition with a bounded timeout. Test documented timing requirements with an injected clock or manually advanced scheduler, rather than real sleeps or intervals. Keep command-line experiments sequential: start a command, wait for completion, inspect its exit status and output, then run the next command.

Whenever an experiment runs a TypeScript test or start command, always use a managed background task with stdout and stderr piped into captured output. Enforce a 20-second limit from launch. If still running, kill the supervised process and its tracked children, collect the evidence, confirm termination and report a timeout. A timeout is diagnostic evidence, not a passing test. Keep supervision outside the application/test logic, do not add sleeps or intervals to wait, and report insufficient supervision before launching an untracked bare `&` task.

## 4. Regression test, focused fix and verification

Create a regression test or a minimal executable reproduction that fails for the identified reason before applying the fix. Implement one focused change at the source of the bad data or incorrect transition. Preserve existing contracts, guard rails, link/race checks and cancellation. Add appropriate validation at relevant boundaries when it prevents the same demonstrated misuse; avoid unrelated refactoring.

Run the reproduction again, then affected tests, type checks and required broader or coverage checks, sequentially. Inspect fresh complete results before claiming success. Use the companion TypeScript testing/build skills when relevant; this project's checks include npm run check and npm run test:coverage. Other repositories retain their own scripts and thresholds.

If the fix fails, return to investigation with the new evidence. After three unsuccessful fix attempts, stop speculative edits, summarize what was tried and review the architectural assumptions with the user before another attempt. If the evidence instead points to an environmental or external cause, document the investigation and implement only justified handling; do not invent certainty or add indiscriminate retries.

Conclude with the reproduction, root cause and supporting evidence, the focused change, actual verification results and any remaining uncertainty. Skills never grant permissions or bypass required approvals.
