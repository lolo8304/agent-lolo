---
description: Create or refine Node.js and TypeScript .gitignore rules without hiding source, lockfiles or required CLI files.
triggers: .gitignore, gitignore, ignore file, ignored files, ignore rules, ignore generated files, init, scaffold, initialize, initialise, new repository, new project
---
# Node.js and TypeScript .gitignore

Use this skill to create, review or update a Node.js/TypeScript repository's .gitignore. Load it with read_skill when its description fits the task; the triggers above are optional hints. It also loads through an explicit `$typescript-gitignore` / `skill-typescript-gitignore.md` reference. Repository overrides and normal per-prompt refresh rules apply. Skill instructions do not grant tool permissions.

## Inspect before changing rules

Inspect existing .gitignore files, Git status, tracked paths, package.json, package-manager lockfiles, tsconfig and build/test configuration. Understand which directories are generated and which contain authored code. Use metadata and synthetic examples for secret-related rules; do not read real credentials to decide whether to ignore them.

Preserve existing comments, project-specific patterns, negation rules and intentionally tracked files. Make a focused, idempotent edit: do not overwrite the file with a generic template, duplicate existing blocks, or reorganize unrelated rules. Prefer repository-local rules for shared generated files and secrets; personal editor preferences can belong in the user's global Git excludes file, which must not be modified without authorization.

## Baseline rules

For a new conventional project, adapt this starting point to the repository rather than copying it blindly:

```gitignore
# Installed dependencies
node_modules/

# Test coverage and compiler caches
coverage/
*.tsbuildinfo

# Runtime and package-manager logs
*.log
npm-debug.log*
yarn-debug.log*
yarn-error.log*
pnpm-debug.log*

# Local environment files; retain reviewed placeholder examples
.env
.env.*
!.env.example
!.env.sample
!.env.template

# Local OS metadata
.DS_Store
Thumbs.db
```

The environment exceptions are only for intentionally public placeholder files; never add credentials to an example. Ignore known local credential files or token-store directories with specific rules when the project actually creates them. Do not add a blanket rule for every JSON, YAML or configuration file. A checked-in .npmrc can contain harmless project configuration or unsafe tokens; never assume that ignoring it removes an already-tracked secret.

## Project-specific output

- Add /dist/, /build/, /out/ or another output directory only after confirming that it is generated. Root anchors prevent accidentally ignoring similarly named authored directories elsewhere in a monorepo. Native Node.js type stripping may produce no build output at all.
- Add framework/tool caches such as .next/, .nuxt/, .svelte-kit/, .turbo/, .cache/ or .vite/ only when the corresponding tool is used. Keep nested workspace patterns aligned with the actual build layout.
- Follow the chosen package manager's conventions. Keep package-lock.json, pnpm-lock.yaml, yarn.lock, bun.lock or bun.lockb tracked when they are the project's lockfile. Do not blanket-ignore .yarn/ if the project commits releases, plugins, patches or an offline cache.
- Never blanket-ignore src/, test/, tests/, skills/, defaults/, bin/, package manifests, tsconfig files, *.ts, *.js or *.d.ts. These may contain authored code and required CLI launchers. In this harness, bin/agent-lolo.js is required for global installation.
- Preserve this harness's existing .harness/** exclusion and explicit !.harness/allow-simple-tools.txt exception. Keep tokens and sessions out of Git. Do not replace the pattern with an excluded parent directory that makes its negation ineffective.

## Verify the actual Git behavior

Review the diff, then use git check-ignore -v --no-index -- <path> to identify the exact matching rule for representative generated files, environment files and intended tracked files. Use synthetic path names instead of real credential contents. Ignored examples should match; intentionally tracked src/, test/, bin/agent-lolo.js, skill files, lockfiles and reviewed .env.example files must remain unignored. Exit status 1 can mean that a path is correctly not ignored; interpret the command in context rather than claiming that every nonzero exit is a failed implementation.

Git cannot re-include a file if its parent directory is excluded from traversal. For exceptions, leave parent directories traversable or explicitly re-include the necessary parents before the child. Verify negations with Git instead of guessing from visual inspection of patterns.

Use git ls-files and git status --short to check what is already tracked and what remains untracked. Ignore rules do not untrack existing files, remove working files, erase history or revoke exposed credentials. Do not run git rm --cached, delete files, rotate credentials, rewrite history, commit or push unless the user authorizes that action; required deletion confirmations still apply. If a tracked secret is discovered through safe evidence, report the issue without displaying its value and explain the separate remediation needed.

Keep checks sequential and preserve their output/exit status. If verification includes a TypeScript test or start command, launch it as a managed background task with stdout and stderr piped into captured output and a 20-second deadline. If still running, terminate the supervised process and tracked children, collect output, confirm termination and report a timeout. Do not add sleeps/intervals or launch an untracked bare & task; report insufficient supervision before starting work the runner cannot manage.

Conclude with the rules added or changed, evidence from representative Git checks, deliberately retained files and any unresolved tracked-secret or project-output questions. Do not claim that .gitignore is a security boundary or that it removes files already committed.
