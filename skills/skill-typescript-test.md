---
description: Test TypeScript code from the command line with sequential commands and evidence of results.
triggers: test, tests, testing, verify, regression, coverage, npm test, jest, ts-jest
---
# Test TypeScript code sequentially

Inspect package.json, the lockfile and existing test files (including test/, __tests__/ and colocated tests) to identify the test runner, required environment and focused test command. Preserve the existing test layout; for a new layout, mirror src/ under test/. Use synthetic fixtures, isolated state and fake remote providers where applicable. Never read real credentials or mutate real repositories or clusters merely to test code.

## Diagnose before changing the test setup

For a verification-only or diagnosis-only request, run existing checks and report findings without editing the target project. If the requested fix belongs to a harness or skill, change that workflow rather than repairing the application used as evidence. Preserve pre-existing work. Separate failures into runner/configuration loading, test syntax or type errors, assertion failures and application runtime failures; zero executed tests is a blocked run, not an application test result.

Before editing a test script, read its current value, package module mode, all referenced runner/transformer configs and setup files, and the first complete error. Confirm whether the config path is actually wrong. Re-run after one supported change and follow the new error to its source; do not repeatedly rename configs or stack presets to guess past a failure.

## Jest with TypeScript and React

- In a package with type: module, a config using module.exports needs a CommonJS extension such as .cjs, or conversion to a supported ESM export. Inspect both Jest and Babel configs: renaming only Jest does not fix a CommonJS babel.config.js. Preserve the package's module mode.
- Use one coherent transformation path for TS/TSX. For ts-jest, inspect the effective transform and test compiler options for the intended ESM or CommonJS runtime and JSX mode. A broad explicit babel-jest transform can override a ts-jest preset. For Babel, TypeScript and React presets strip types/transform JSX but also need module output compatible with the chosen Jest runtime. Do not add Babel when the existing TypeScript transformer suffices.
- Check installed runner, transformer and jsdom-environment peer compatibility before dependency changes; avoid installing independent latest versions. Use jsdom for browser components and load jest-dom through setupFilesAfterEnv. Check transform regex escaping, discovery patterns and aliases against actual file paths. Map style imports only when used and ensure any mapper dependency exists.
- A parser error at an as assertion is not automatically a transformer bug. Inspect the actual line: a semicolon inside an object literal is invalid TypeScript even with the correct transform. Report or fix that test syntax only within the authorized scope. A transpiling run also does not prove type correctness; run the repository's type check separately, including TSX and test inputs where applicable. Do not disable diagnostics, exclude failing tests or use forceExit to manufacture a pass.
- Once suites execute, investigate runtime and assertion failures independently of config. Check constructor state initialization, receiver-bound browser methods, timer ownership and mock restoration. Do not change application behavior to satisfy an assertion without checking the intended contract and test preconditions.

## Execute and verify

For projects that compile tests into .test-dist, add a pretest script to clear stale compiled tests before compilation. Use the existing package manager and align the fixed cleanup path with the test tsconfig outDir. For an npm emitting project, an illustrative scripts block is:

```json
{
  "pretest": "node --input-type=module -e \"import { rmSync } from 'node:fs'; rmSync('.test-dist', { recursive: true, force: true });\"",
  "test": "tsc -p tsconfig.test.json && node --test \".test-dist/test/**/*.test.js\""
}
```

With npm lifecycle hooks enabled, npm test runs pretest before compiling and running tests; inspect intentional ignore-scripts policies and avoid redundant manual cleanup. Node’s built-in filesystem API removes the generated directory and the compiler recreates it. Obtain fresh one-time deletion confirmation before executing cleanup, including indirectly through npm test and in off mode; script creation and always-allow decisions do not approve deletion. Keep source files and user data outside the cleanup target. Preserve native type-stripping projects that do not emit test output instead of adding an unnecessary compilation step.

Keep all test dependencies in ES module import statements at the top of the file, before fixtures and test declarations. Use import type for types and consolidate duplicate imports. Do not put imports in test callbacks or use require()/dynamic import() merely to hide dependencies inside tests; inject a collaborator or mock its boundary instead. Preserve required module initialization and side-effect order when moving existing imports.

Use `run_check` for tests, type checks and builds. Supply the executable, literal argument array, explicit working directory and a stable verification target. It captures stdout/stderr and actual exit status, supervises one command at a time, and enforces a maximum 20-second timeout. Inspect the result before starting another check. `passed` means successful command completion; verify test discovery and the final runner summary separately.

On timeout, report a timed-out check rather than a pass and choose a focused test or smaller batch. Do not repeatedly rerun the same oversized suite. The managed runner kills its owned Unix process group and waits for captured pipes to close; detached descendants and Windows process-tree cleanup are not guaranteed. Keep supervision outside application/test logic. Do not use bare background commands, add sleeps to tests, or pipe checks through head. Bash is for necessary orchestration; its pipefail status does not prove every intended script step ran. Heredoc closing delimiters must be alone on their lines.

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
