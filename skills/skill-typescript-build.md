---
description: Type-check or build TypeScript using the repository's established scripts and runtime.
triggers: build, compile, typecheck, type-check, type check, npm run check
---
# Build or type-check TypeScript

Read package.json, tsconfig.json, runtime requirements and lockfiles first. Determine whether the project runs TypeScript directly or emits JavaScript. Use the existing package manager and scripts; do not invent flags or install a different toolchain without a task requirement.

Run the existing check script, such as npm run check, and wait for completion. If package.json defines a build script and emitted output is requested, run npm run build next and wait for its result. Report each failure accurately before deciding on a focused fix.

When compilation fails, capture the actual command, working directory, exit status and compiler diagnostics, including error codes and file/line locations. Use the available bash tool to run the compiler and read_file to inspect the reported source, imports and configuration; use rg through bash to find related declarations and callers. Diagnose the first meaningful error before cascading errors. Respect analysis-only requests: explain the cause and proposed correction without editing.

Use the project's installed TypeScript compiler for targeted diagnostics; avoid npx commands that may download a missing compiler. For an npm project with a local tsc executable, useful commands are:

- `node --version` and `./node_modules/.bin/tsc --version` to check runtime and compiler versions against package.json and the lockfile.
- `./node_modules/.bin/tsc --showConfig -p tsconfig.json` to inspect effective inherited options and included files.
- `./node_modules/.bin/tsc --noEmit --pretty false -p tsconfig.json` for readable diagnostics using the project's configuration. Prefer the existing check script when it supplies additional required options.
- `./node_modules/.bin/tsc --traceResolution --noEmit -p tsconfig.json` when an import or package cannot be resolved; inspect only the relevant module's resolution trace.
- `./node_modules/.bin/tsc --listFilesOnly -p tsconfig.json` when unexpected files or missing type declarations are involved.
- `npm ls typescript @types/node` and, for a named dependency, `npm ls <package>` to inspect installed versions or missing dependencies without modifying them.

Do not pass individual source filenames to tsc when diagnosing a project build: that invocation bypasses tsconfig.json. Check module/moduleResolution, package.json type and exports, import extensions, type-only imports, rootDir/outDir, include/exclude and dependency declarations according to the actual diagnostic. For native type stripping, distinguish unsupported runtime syntax from compiler type errors. A successful tsx run does not establish that tsc accepts the code.

If a diagnostic concerns a package API, inspect its installed .d.ts files and package metadata first. Use an available documentation/search tool for authoritative TypeScript, Node.js or package documentation when local evidence is insufficient, matching the installed version. Do not invent API signatures or change dependencies based on a guess. Explain which tool or evidence is missing if the environment cannot complete diagnosis.

When a fix is authorized, make the smallest source or configuration correction supported by the diagnostics, then rerun the exact failing command. Do not hide errors with any, ts-ignore, disabled strictness, broad exclusions or unrelated dependency upgrades. If compilation still fails, report the remaining diagnostics rather than starting stale emitted JavaScript or claiming success. tsc can emit files despite errors under some configurations; output files alone are not evidence of a successful build.

Node.js 26 native type stripping does not require a build artifact. In such projects, tsc --noEmit is validation, not an emitted build. Explain when no build script exists instead of claiming that compilation produced JavaScript. For projects that emit code, verify the configured output location and entry point without deleting existing output unless freshly authorized.

Do not treat a successful type check as proof that runtime behavior or tests pass. Run the relevant tests sequentially when needed by the request.

If this workflow runs a TypeScript test or start command, always launch it as a managed background task with stdout and stderr piped into captured output. Set a 20-second deadline from launch; kill the supervised process and its tracked children if still running, collect output and confirm termination before the next command. Report a timeout rather than a pass. Do not leave untracked bare `&` processes or claim cleanup the supervisor cannot guarantee.
