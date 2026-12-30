---
description: Implement, modify or fix TypeScript code while preserving the repository's contracts.
triggers: write, implement, fix, refactor, add feature, change code, edit code
---
# Write TypeScript code

Inspect applicable project instructions, relevant src/ code, matching test/ files and package scripts before editing. Use the repository's existing layout; default to src/ for implementation and test/ for mirrored tests. Keep the change focused on the user's task.

For a demonstrated bug, reproduce it with a failing regression test before the fix. For new behavior, add meaningful tests for observable behavior, boundaries and failures. Preserve public contracts, authorization, cancellation, complete tool blocks and error handling when modifying an agent harness.

Use strict, maintainable TypeScript compatible with the configured runtime. In native Node.js 26 type-stripping projects, use ES modules, explicit type-only imports and erasable syntax. Reuse existing helpers rather than duplicating execution or policy logic. Never weaken selected guard rails to make code work.

Verify changes with the project's type check and appropriate focused tests, running commands sequentially. Finish required coverage or build checks and report the actual results and remaining limitations.
