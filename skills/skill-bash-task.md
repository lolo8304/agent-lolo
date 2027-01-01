---
description: Plan and execute Bash tasks with sequential shell commands, ripgrep repository searches and Python 3 snippets, preserving approvals and reporting verified results.
triggers: bash task, shell script, bash, python3, rg, ripgrep, repository search, command sequence
---
# Execute a Bash task

Use this workflow when a task needs several command-line operations or Python 3 for structured data processing. Use bash for shell orchestration, run_python for inline Python and run_javascript for inline JavaScript. These tools grant no permissions. Follow the user's scope and selected guard-rail mode.

## Inspect and plan

Inspect relevant project instructions, files and existing scripts before editing or running them. Identify the working directory, intended inputs, outputs, side effects and success criteria. State a short implementation plan before making changes. Prefer existing domain tools when they provide the requested operation with narrower permissions.

Check prerequisites with `command -v bash` and `command -v python3`, then `python3 --version` if Python is needed. Report a missing executable clearly; do not install packages or switch interpreters silently. Use the available platform's commands: macOS Bash can be older than Linux Bash, and GNU-only flags may be unavailable.

## Execute sequentially

Call bash with an explicit cwd and a bounded timeoutMs. Run one dependent operation at a time, inspect stdout, stderr and exit status, then decide the next command. A failed prerequisite or command blocks dependent steps. Do not hide failures with `|| true`, a trailing successful command or an unchecked pipeline. For a cohesive multi-command script use `set -euo pipefail`, while checking expected failures explicitly. Quote paths and variable expansions; use `--` where the executable supports it. Do not insert untrusted data into executable shell text.

For example, after inspecting an authorized project, separate bash calls can check `pwd`, inspect files with `rg --files`, and process supplied data with Python. Each call remains subject to the harness approval gate. Inspect scripts and lifecycle hooks before running them; invoking an interpreter does not make its side effects read-only.

## Search a repository with ripgrep (`rg`)

Use this task to locate code, configuration references or TODOs before reading or editing selected files. Example request: `Use $bash-task to find defineTool declarations in src/ with rg and report filenames and line numbers.`

1. Confirm the authorized repository working directory. Check `command -v rg` and `rg --version` through the approved Bash tool. If missing, report the prerequisite and the README installation instructions; do not install it automatically.
2. List candidate files, then search the narrowest relevant directory. Execute each command as a separate Bash call with that explicit cwd and a bounded timeout. Use fixed arguments and quote patterns; `--` prevents a leading hyphen in a pattern from becoming an option.

```bash
# List TypeScript files without reading their contents
rg --files -g '*.ts' src/

# Find literal text and include filenames and line numbers
rg --color never -n -F -- 'defineTool' src/

# Show only names of files containing literal text
rg --color never -l -F -- 'defineTool' src/

# Case-insensitive literal search
rg --color never -n -i -F -- 'todo' src/
```

3. Interpret the actual exit status: `0` means matches were found, `1` means no matches, and `2` means an error. The existing Bash tool reports nonzero exits as tool errors; treat status `1` as a valid empty search result without changing that tool contract. Diagnose status `2` before dependent work. Do not hide errors with `|| true`. If a larger script uses `set -e`, handle an expected no-match status explicitly.
4. Read relevant numbered ranges through the existing file tools and summarize findings with paths and line numbers. Report when there were no matches. A search hit is a pointer to inspect, not proof of behavior.

By default ripgrep respects ignore rules and skips hidden and binary files. State that scope when reporting absence. Do not automatically broaden searches with `--hidden`, `--no-ignore`, `-uuu` or symlink following; first establish the required scope and any protected-file approval. Shell searches must not bypass informed sensitive-file approval. Avoid credential directories and secret-bearing output. Prefer filename-only searches when content is unnecessary, and narrow directories/globs or use per-file `-m` limits for large results. Do not claim complete results if capture was truncated. `--color never` avoids color escapes; captured output still passes through normal terminal sanitation.

## Call Python 3 safely

Use `run_python` with source in `code` and literal data in `args`. The tool uses python3, compiles syntax first without executing the program, then executes the same stdin source with the remaining total timeout (at most 20 seconds). It needs no shell heredoc or temporary file. Never interpolate user data into source or use eval/exec on input. Example tool arguments:

```json
{
  "code": "import json, sys\nprint(json.dumps({\"value\": sys.argv[1], \"length\": len(sys.argv[1])}))",
  "args": ["example value"],
  "cwd": ".",
  "timeoutMs": 20000,
  "task_description": "Summarizing the supplied value"
}
```

For JavaScript use run_javascript with code/args/cwd and an explicit moduleMode when needed: module (default) for imports, commonjs for require. It syntax-checks before execution using the current Node runtime. Both tools return stage, syntaxValidated, actual status and diagnostics; import/runtime failures remain errors after syntax succeeds.

Here stdin contains the program; read data from arguments or an approved file instead of also expecting stdin to contain JSON. Prefer the standard library. For file transformations, inspect inputs first, validate types, write only authorized output paths and verify the result. Do not read credentials, dump the environment or include secrets in command arguments, output or reports.

## Approvals and process limits

Preserve existing execute approvals and protected-file rules. Obtain fresh one-time deletion confirmation for deletion, including cleanup hidden inside scripts, even in off mode; an always-allow choice is insufficient. Do not use Python or another interpreter to bypass approval. Shell deletion detection recognizes patterns and cannot intercept all script behavior.

Commands and Python execute with the harness account's permissions. This workflow is not an OS sandbox or an isolation backend. Bash capture is limited to 1 MiB per stream; use bounded summaries for large inputs. The tool defaults to 30 seconds and accepts at most 120 seconds. The managed supervisor kills its owned Unix process group and waits for close; detached descendants and Windows process trees retain documented cleanup limits. Avoid untracked background jobs; use an existing managed process supervisor for long-running tasks and report missing supervision. Follow the TypeScript testing workflow when running TypeScript tests.

## Verify and report

Verify generated files or transformed data against the requested success criteria. For failures, report the command, exit status and useful sanitized error, then diagnose before retrying. Finish with what changed, commands actually run, observed results and remaining limitations. Never claim execution from a proposed script or fabricate a successful Python run.
