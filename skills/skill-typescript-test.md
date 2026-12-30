---
description: Test TypeScript code from the command line with sequential commands and evidence of results.
triggers: test, tests, testing, verify, regression, coverage, npm test
---
# Test TypeScript code sequentially

Inspect package.json and existing test/ files to identify the test runner, required environment and focused test command. Tests should mirror src/ under test/ and use synthetic fixtures, isolated state and fake remote providers where applicable. Never read real credentials or mutate real repositories or clusters merely to test code.

For projects that compile tests into .test-dist, add a pretest script to clear stale compiled tests before compilation. Use the existing package manager and align the fixed cleanup path with the test tsconfig outDir. For an npm emitting project, an illustrative scripts block is:

```json
{
  "pretest": "node --input-type=module -e \"import { rmSync } from 'node:fs'; rmSync('.test-dist', { recursive: true, force: true });\"",
  "test": "tsc -p tsconfig.test.json && node --test \".test-dist/test/**/*.test.js\""
}
```

With npm lifecycle hooks enabled, npm test runs pretest before compiling and running tests; inspect intentional ignore-scripts policies and avoid redundant manual cleanup. Node’s built-in filesystem API removes the generated directory and the compiler recreates it. Obtain fresh one-time deletion confirmation before executing cleanup, including indirectly through npm test and in off mode; script creation and always-allow decisions do not approve deletion. Keep source files and user data outside the cleanup target. Preserve native type-stripping projects that do not emit test output instead of adding an unnecessary compilation step.

Keep all test dependencies in ES module import statements at the top of the file, before fixtures and test declarations. Use import type for types and consolidate duplicate imports. Do not put imports in test callbacks or use require()/dynamic import() merely to hide dependencies inside tests; inject a collaborator or mock its boundary instead. Preserve required module initialization and side-effect order when moving existing imports.

Use command-line tools. Always launch TypeScript test commands as managed background tasks with stdout and stderr piped into captured output. Run only one validation command at a time: supervise it until completion or its deadline, inspect the exit status and output, then start the next. Background execution does not mean parallel validation or ignoring failures. If the runner supports a serial execution option, use the existing project convention or its documented fixed option when serial test execution is requested.

Enforce a 20-second maximum runtime from process launch. If the test is still running after 20 seconds, kill the managed process and its tracked children, collect the available output, and report a timed-out test rather than a pass. Confirm termination before starting another command. Do not silently extend the deadline or rerun the same oversized suite indefinitely; select a focused test or a smaller batch when appropriate. This rule also applies when the test workflow invokes a TypeScript start command.

Use the command supervisor's timeout and cancellation facilities, not sleeps or intervals inside test/application logic. Keep an explicit process handle or PID and a cancellable output reader; retain failure status when output passes through a pipe. Do not launch an untracked bare `&` command. The current bash tool accepts timeoutMs: 20000, but a shell timeout alone does not guarantee cleanup of all descendants; background work needs explicit process supervision. If the available runner cannot provide it, report that limitation before launching the task instead of claiming the process tree will be killed.

Start with the affected tests. Run the project type check and required broader or coverage checks afterward. For this harness, use npm run check, the appropriate focused node --test invocation, then npm run test:coverage; the coverage script includes all source files and requires at least 86% lines, branches and functions. Other repositories may use different commands and thresholds: follow their own instructions.

## Gameplay and terminal behavior

For a game or interactive terminal application, derive tests from the user's actual workflow: launch, see the screen, start, move, pause/resume, score, restart and quit. Initial coordinates, constructor defaults and state flags alone do not establish playability. Read the entry point and renderer as well as the game class, and check that tests exercise the same integration path the user launches.

- Give each test fresh state and reliable cleanup. Avoid a shared running game whose stop test changes later cases. Assert required objects exist before checking them; do not hide assertions behind optional conditions. Prefer distinct behavioral cases over repeated default-value checks.
- Inject randomness and a clock or manually advanced scheduler for deterministic gameplay. Advance several updates and check movement, collision response, bounds and scores. For Pong, cover a missed paddle scoring exactly once, top/bottom bounces, bounded AI movement, player control without competing AI, the winning score, pause freezing simulation, resume and restart resetting the intended state. Include boundary and overshoot cases that expose scoring blocked by horizontal reflections.
- Test the terminal renderer through an injected output stream and dimensions. Verify visible ball, paddles and score, their positions before/after movement, and menu/pause/game-over transitions. Assert that successive frames replace the playfield using the supported screen/cursor protocol rather than append status logs. Interpret cursor controls or inspect the resulting virtual screen when necessary; stripping ANSI bytes alone cannot prove correct redraw. Check resizing and small-terminal behavior without relying only on a full-output snapshot.
- Exercise the input boundary with actual key events or byte sequences appropriate to the implementation: arrows, start/pause, restart, quit and Ctrl+C. Test split escape sequences if buffering belongs to the application. Model the lack of normal terminal key-release events so movement does not remain latched indefinitely. Verify every advertised control has an observable effect.
- Verify lifecycle ownership using the injected scheduler/streams: one loop per game, repeated start without duplicate timers, stop cancelling updates, owned listeners removed, and prior input/display modes restored. Use a bounded child-process check to detect import-time startup or a process that remains alive after shutdown; run import probes in the child rather than reinitializing modules inside unit tests.
- Cover relevant output conditions with isolated environments or injected capabilities, including DISPLAY set/unset and TTY/non-TTY. DISPLAY must not silently disable a requested terminal interface. Avoid dumping ambient environment values or changing the parent environment.

Keep logic and renderer tests deterministic, then perform a focused integration check in a managed PTY when available. Verify the launch command's visible playfield, movement after input, pause/resume and restoration after quit; retain the same supervision deadline and tracked-child cleanup. Piped output usually disables TTY input and cannot prove interactive behavior. Report missing PTY capability as an unverified boundary, without claiming the game is playable from logs alone.

Check test discovery, the configured type-check inputs and the compiled launch path separately. A passing tsx execution does not prove successful compilation, and source-level unit tests do not establish that npm start uses current emitted files. Require a final runner summary and successful process exit: passing assertions followed by a timeout are a failed completion check. Coverage measures executed code, not whether the tests would catch the observed gameplay failure; add a focused regression that fails before the authorized fix.

A failing test must be reported as failed. Investigate and fix within the requested scope, then rerun affected checks. Report actual pass/fail counts, meaningful coverage figures and any untested platform or integration boundaries. Never claim verification from an unexecuted command.
