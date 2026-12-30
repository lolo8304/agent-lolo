---
description: Test TypeScript code from the command line with sequential commands and evidence of results.
triggers: test, tests, testing, verify, regression, coverage, npm test
---
# Test TypeScript code sequentially

Inspect package.json and existing test/ files to identify the test runner, required environment and focused test command. Tests should mirror src/ under test/ and use synthetic fixtures, isolated state and fake remote providers where applicable. Never read real credentials or mutate real repositories or clusters merely to test code.

Use command-line tools. Run each command sequentially: start one command, wait for its completion, inspect its exit code and output, then start the next. Do not launch validation commands concurrently or hide failures behind background processes. If the runner supports a serial execution option, use the existing project convention or its documented fixed option when serial test execution is requested.

Start with the affected tests. Run the project type check and required broader or coverage checks afterward. For this harness, use npm run check, the appropriate focused node --test invocation, then npm run test:coverage; the coverage script includes all source files and requires at least 86% lines, branches and functions. Other repositories may use different commands and thresholds: follow their own instructions.

A failing test must be reported as failed. Investigate and fix within the requested scope, then rerun affected checks. Report actual pass/fail counts, meaningful coverage figures and any untested platform or integration boundaries. Never claim verification from an unexecuted command.
