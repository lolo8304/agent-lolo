---
description: Test TypeScript code from the command line with sequential commands and evidence of results.
triggers: test, tests, testing, verify, regression, coverage, npm test
---
# Test TypeScript code sequentially

Inspect package.json and existing test/ files to identify the test runner, required environment and focused test command. Tests should mirror src/ under test/ and use synthetic fixtures, isolated state and fake remote providers where applicable. Never read real credentials or mutate real repositories or clusters merely to test code.

Use command-line tools. Always launch TypeScript test commands as managed background tasks with stdout and stderr piped into captured output. Run only one validation command at a time: supervise it until completion or its deadline, inspect the exit status and output, then start the next. Background execution does not mean parallel validation or ignoring failures. If the runner supports a serial execution option, use the existing project convention or its documented fixed option when serial test execution is requested.

Enforce a 20-second maximum runtime from process launch. If the test is still running after 20 seconds, kill the managed process and its tracked children, collect the available output, and report a timed-out test rather than a pass. Confirm termination before starting another command. Do not silently extend the deadline or rerun the same oversized suite indefinitely; select a focused test or a smaller batch when appropriate. This rule also applies when the test workflow invokes a TypeScript start command.

Use the command supervisor's timeout and cancellation facilities, not sleeps or intervals inside test/application logic. Keep an explicit process handle or PID and a cancellable output reader; retain failure status when output passes through a pipe. Do not launch an untracked bare `&` command. The current bash tool accepts timeoutMs: 20000, but a shell timeout alone does not guarantee cleanup of all descendants; background work needs explicit process supervision. If the available runner cannot provide it, report that limitation before launching the task instead of claiming the process tree will be killed.

Start with the affected tests. Run the project type check and required broader or coverage checks afterward. For this harness, use npm run check, the appropriate focused node --test invocation, then npm run test:coverage; the coverage script includes all source files and requires at least 86% lines, branches and functions. Other repositories may use different commands and thresholds: follow their own instructions.

A failing test must be reported as failed. Investigate and fix within the requested scope, then rerun affected checks. Report actual pass/fail counts, meaningful coverage figures and any untested platform or integration boundaries. Never claim verification from an unexecuted command.
