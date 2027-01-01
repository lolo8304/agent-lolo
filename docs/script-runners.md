# Python and JavaScript runners

Status: implemented and verified on 1 January 2027. These tools deliver the language-adapter follow-up to [AL-03](pong-react-reliability-action-plan.md#al-03--verification-outcomes-and-shell-correctness). They use the same managed process supervisor as `run_check` and Bash.

## Choose a tool

Use `run_python` or `run_javascript` for an inline program that would otherwise be nested inside shell quotes or a heredoc. Use `run_check` for existing project test/build/compiler scripts, and Bash for shell orchestration. Syntax validation catches parsing errors before the supplied program executes; it does not prove runtime correctness, resolve imports, check TypeScript types or establish test discovery.

Both tools have execute permission, normal per-call approval and the existing fresh-confirmation rule for recognized deletion. They are available in the `verify` tool group, including the local-small profile. Failed script attempts count toward the same bounded repair allowance as failed checks; changing language or source cannot renew that allowance.

## Inputs

| Field | Contract |
|---|---|
| `code` | Required source string, 1–1,048,576 characters. Passed through stdin unchanged to both stages; no generated source file or shell interpolation. |
| `args` | Optional literal script arguments, default `[]`, at most 256 strings; NUL is rejected. They are not interpreter flags. |
| `cwd` | Optional working directory, resolved from the harness working directory. |
| `timeoutMs` | Optional total allowance for syntax validation plus execution; default and maximum 20,000 milliseconds. |
| `moduleMode` | JavaScript only: `module` (default) or `commonjs`. The selected mode is used for both stages. |

The normal model tool metadata also requests a short `task_description`; dispatch strips it before executable-argument validation. Arbitrary interpreter flags, executable overrides and environment overrides are not accepted. No packages or interpreters are installed automatically. Python uses `python3` from PATH; JavaScript uses the Node executable running the harness.

stdin contains the program, so these tools do not provide interactive input or a separate stdin data stream. Pass data as literal arguments or read an authorized file. Relative file access and JavaScript relative imports use the selected cwd. Scripts execute with host-account permissions and may create or modify files; syntax checking is not a sandbox. Existing deletion-pattern checks do not intercept every possible programmatic deletion.

## Examples

A Python call, with source and data kept separate:

```json
{
  "code": "import json, sys\nprint(json.dumps({\"value\": sys.argv[1], \"length\": len(sys.argv[1])}))",
  "args": ["example value"],
  "cwd": ".",
  "timeoutMs": 20000,
  "task_description": "Summarizing the supplied value"
}
```

An ESM JavaScript call:

```json
{
  "code": "import path from 'node:path'; console.log(path.basename(process.argv[2]));",
  "args": ["folder/example.txt"],
  "moduleMode": "module",
  "cwd": ".",
  "task_description": "Reading the supplied filename"
}
```

For code using `require`, select `moduleMode: "commonjs"`. A `require` reference is syntactically valid in ESM but fails at runtime; selecting a mode cannot infer or repair the program's intended dependencies. JavaScript source must be JavaScript; use the repository's compiler/type-check script through `run_check` for TypeScript.

## Validation and execution

1. Validate the strict tool schema and preserve ordinary approvals/deletion confirmation.
2. Python compiles the supplied byte source in `exec` mode without executing it or importing its dependencies. JavaScript runs `node --check` with the selected input module mode. No user-program statements execute during this stage.
3. Stop immediately on syntax failure, missing interpreter, cancellation or timeout. Return an error result with `stage: "syntax"` and `syntaxValidated: false`.
4. Compute the remaining total allowance. If validation consumed it, return a timeout without starting execution. Otherwise execute the exact same stdin source with the same interpreter/module mode and literal script arguments.
5. Return the actual process outcome. No automatic retries or silent interpreter/module-mode switches occur.

The shared supervisor bounds each process output stream to 1 MiB, propagates task cancellation and supervises owned Unix process groups. It waits for the direct child's close, closing retained pipe handles on forced termination when needed. Detached descendants and Windows process trees retain the supervisor's documented limits; these adapters do not add stronger isolation or cleanup guarantees.

## Results and failures

Results include `status`, `exitCode`, `signal`, `stdout`, `stderr`, `language`, `stage`, `syntaxValidated`, `durationMs` (both stages and overhead) and `validationDurationMs`. `status` is `passed`, `failed`, `timed_out` or `cancelled`. All non-passing statuses become tool errors. Syntax success followed by an import error or exception reports `stage: "execution"`, `syntaxValidated: true` and the real failure diagnostics.

`passed` means the executed program exited successfully. It does not prove that the computation is correct, that an intended file changed or that tests were discovered. Inspect outputs and requested postconditions before declaring completion. Context clipping preserves status, failed stage, syntax-validation state and bounded diagnostic excerpts; it may omit timing detail from large results.

## Regression and verification record

- `test/tools/scripting/runners.integration.test.ts`: syntax failures without writes, literal code/arguments, cwd and ESM imports, explicit CommonJS behavior, UTF-8 BOM input, large source, actual exit codes, timeouts and cancellation.
- `test/tools/scripting/runners.test.ts`: one shared timeout, no execution after budget exhaustion or interpreter failure, strict schemas, normal execute approval and fresh deletion confirmation.
- Existing profile, evidence, loop, clipping and factory tests cover tool discovery, exposure, exit-code accounting, failure caps and retained stage metadata.

Verification completed on 1 January 2027:

| Check | Result |
|---|---|
| Focused runner/wiring regressions | 45 passed |
| `npm run check` | Passed; no TypeScript errors |
| `npm run verify:skills` | Passed |
| `npm run test:coverage` | 447 passed, 0 failed; approximately 70 seconds |
| Coverage | 96.25% lines, 94.13% branches, 93.46% functions; all exceed the 86% thresholds |
| Documentation checks | Links resolve, examples parse, whitespace clean and agent.md remains below 64 KiB |

The first full run passed 446/447 tests; an existing loader assertion still expected the retired Python-in-Bash example. It was updated to the new run_python guidance, passed its focused rerun, and the entire suite passed afterward. The syntax-stage regression also caught a valid Python UTF-8 BOM being rejected; validating the same byte source used by execution resolved it.

Controlled integration fixtures use temporary projects, Node v26.13.0 and Python 3.14.7. No real model requests, dependency installation, live pong-react changes or home-configuration changes were needed. This verifies tool contracts and process behavior, not a measured improvement in model throughput.
