---
description: Type-check or build TypeScript using the repository's established scripts and runtime.
triggers: build, compile, typecheck, type-check, type check, npm run check
---
# Build or type-check TypeScript

Read package.json, tsconfig.json, runtime requirements and lockfiles first. Determine whether the project runs TypeScript directly or emits JavaScript. Use the existing package manager and scripts; do not invent flags or install a different toolchain without a task requirement.

Run the existing check script, such as npm run check, and wait for completion. If package.json defines a build script and emitted output is requested, run npm run build next and wait for its result. Report each failure accurately before deciding on a focused fix.

Node.js 26 native type stripping does not require a build artifact. In such projects, tsc --noEmit is validation, not an emitted build. Explain when no build script exists instead of claiming that compilation produced JavaScript. For projects that emit code, verify the configured output location and entry point without deleting existing output unless freshly authorized.

Do not treat a successful type check as proof that runtime behavior or tests pass. Run the relevant tests sequentially when needed by the request.

If this workflow runs a TypeScript test or start command, always launch it as a managed background task with stdout and stderr piped into captured output. Set a 20-second deadline from launch; kill the supervised process and its tracked children if still running, collect output and confirm termination before the next command. Report a timeout rather than a pass. Do not leave untracked bare `&` processes or claim cleanup the supervisor cannot guarantee.
