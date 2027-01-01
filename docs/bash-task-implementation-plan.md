# Bash task implementation plan

## Scope

Add a bundled `$bash-task` workflow using the existing `bash` command. A task is Markdown guidance selected through the standard skill catalog, not another shell executor. Support ordinary command sequences and Python 3 snippets without new dependencies, configuration, approvals or model providers.

## Implementation

1. Inspect the Bash tool, skill loader and existing workflow tests.
2. Add selection regression cases for `$bash-task` and `skill-bash-task.md`.
3. Add `skills/skill-bash-task.md` with standard metadata, prerequisite inspection, a short execution plan, sequential command execution, quoted Python heredocs, failure handling and evidence requirements.
4. Document invocation and boundaries in README.md, agent.md and docs/skills.md. Preserve all existing guard modes and fresh deletion confirmation. Do not imply that Python is sandboxed or that approval detects arbitrary script side effects.
5. Run focused skill tests, `npm run check` and `npm run test:coverage`. Record actual results and platform limitations.

## Acceptance

The bundled catalog exposes the new workflow and explicit mentions project it without changing the retained transcript. Its recipe calls multiple commands and `python3` through the existing authorized Bash tool, checks failures and avoids executing data as Python source. Existing catalog overrides, disabling and phase behavior remain provided by the unchanged loader. No automatic installations or remote calls are introduced.

## Verification results

- Node 26.13.0: focused skill catalog/loading tests passed, 8/8.
- `npm run check` passed.
- `npm run test:coverage`: 265 passed, 6 failed because this execution environment denies loopback server binding (`listen EPERM 127.0.0.1`). Reported coverage was 90.87% lines, 93.30% branches and 91.75% functions, exceeding the thresholds; the overall suite still failed.
- No live Ollama task or Python task was executed. Runtime execution remains subject to the existing Bash tool's platform and permission boundaries.
