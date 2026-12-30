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
