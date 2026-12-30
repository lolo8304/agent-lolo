---
description: Initialize or scaffold a TypeScript repository with a clear source/test layout and a project-appropriate .gitignore.
triggers: init, initialize, initialise, scaffold, new repository, new project, setup repository
---
# Initialize a TypeScript repository

Inspect the working directory, existing package.json, agent.md and project conventions before changing files. Preserve existing code, package manager, scripts and user configuration. Do not initialize Git, install dependencies, or overwrite files unless needed for the user request and authorized by the normal tool policy.

As part of initializing or scaffolding a new project, create a proper .gitignore, or refine the existing one while preserving its comments, custom patterns and exceptions. Load read_skill({ name: "typescript-gitignore" }) before editing it. Cover node_modules/, coverage/, *.tsbuildinfo, logs, local environment files and OS metadata as appropriate; ignore build output and framework caches only when actually generated. Keep source, tests, package manifests, lockfiles and reviewed placeholder .env.example files trackable. Verify representative ignored and retained paths with git check-ignore when a Git repository exists; do not initialize Git solely to perform this check. Include the resulting .gitignore in the scaffold summary.

Use src/ for application code and test/ for tests, mirroring the source tree. Keep test files out of src/. Start with src/index.ts and test/index.test.ts when there is no existing layout.

Generate ES module import statements in one section at the top of each source and test file, after required headers/directives and before code. Use import type for types, keep Node/external/local imports organized, and do not place dependency imports or require() calls in the middle of implementations or test callbacks.

For a new Node.js 26 project, prefer ES modules, strict TypeScript and erasableSyntaxOnly. Native Node type stripping runs .ts files without a compilation step. Supply a check script using tsc --noEmit, a start script pointing to src/index.ts, and a test script using the existing test runner or Node's built-in runner. Add a build script only if emitted JavaScript is actually needed. Follow existing frameworks and runtime constraints in established projects.

Keep check-only emit behavior in the package command: check can use tsc --noEmit -p tsconfig.json. For a project that emits JavaScript, do not put noEmit: true in its shared tsconfig; configure source/output paths there, let build emit, and use --noEmitOnError for failed builds. A conventional emitting lifecycle is prebuild: npm run check followed by a Node filesystem cleanup of the generated dist directory (see the exact cross-platform script in typescript-build), build: tsc --noEmitOnError -p tsconfig.json, prestart: npm run build, start: node dist/index.js. Keep the cleanup path fixed to the configured generated output directory. Obtain fresh one-time deletion confirmation before executing the cleanup, including through build/start hooks and in off mode; script creation and always-allow decisions do not approve deletion. npm invokes the pre-hooks automatically when enabled; stop on failed checks/builds and avoid recursive pre-hooks or redundant manual runs. Native type-stripping projects can instead start src/index.ts directly, optionally using prestart: npm run check, without adding an unnecessary emitted build.

For projects that compile tests into .test-dist, also create a pretest script that deletes that generated directory before the test script compiles and runs tests. Follow the exact Node filesystem cleanup example and lifecycle/deletion-approval guidance in typescript-test or typescript-bootstrap. Keep its fixed path aligned with the test configuration outDir; native tests need no emitted-output cleanup.

Create only the requested structure. Explain the resulting scripts and verify the scaffold using command-line checks sequentially. Do not commit, push, authenticate accounts, or create remote resources merely to validate setup.

When verifying the scaffold with a TypeScript test or start command, launch a managed background task with stdout and stderr piped into captured output. Enforce a 20-second deadline; if still running, kill the supervised process and its tracked children, collect output and confirm termination before continuing. Report timeouts accurately. Do not use an untracked bare `&` process or promise cleanup the runner cannot provide.
