---
description: Write accurate, concise README.md files with verified setup, commands, limitations and links to detailed documentation.
triggers: readme, readme.md, documentation, docs, quick start, getting started, project overview
---
# README maintenance

Use this workflow for README.md and related user-facing project documentation. Select it explicitly with `$readme` or let the harness match the triggers above. Inspect existing instructions, package.json scripts, runtime requirements, public entry points and relevant tests before writing. Preserve the user's language, structure, acknowledgements and intentionally maintained content.

## Explain the actual project

Start with what the project does and who should use it. Keep the main README short enough for a new user to find prerequisites, installation, the first useful command and the next documentation link. Move extended configuration, architecture, troubleshooting and complete option tables to a linked detailed document when appropriate. Preserve the complete source text when the user asks to split an existing README.

Use commands that exist in the current package scripts and match the selected package manager and lockfile. Explain Node.js/TypeScript version requirements, local service/model prerequisites and whether code runs directly or requires an emitted build. Distinguish check, test, build and start; explain prebuild/prestart hooks when they affect the first run. Do not invent a build script, a cloud requirement, automatic model downloads or a successful test result.

For this harness, retain the acknowledgement of Tejas Kumar's harness article, local loopback Ollama requirements, the installed agent-lolo command and links to readme-detailed.md, agent.md and contributor documentation. Explain global installation from the working checkout and that existing processes need restarting for source-code updates. Document actual approval modes, mandatory deletion confirmation and material limitations without describing the harness as an OS sandbox.

## Make examples usable

- Use short copyable fenced command blocks and clearly marked placeholders. Avoid credentials, token-bearing URLs, actual private data and destructive commands in quick-start examples. Reference .env.example instead of exposing a user's .env.
- Show one minimal working path before optional alternatives. Keep working-directory requirements explicit and explain when npm needs -- to forward arguments.
- Use relative links for repository files, keep filename casing correct and verify local links. Keep documentation included in package files when installed users need it. Do not add badges claiming CI status, coverage or publication unless supported by the actual project.
- Describe observed outputs, persistence locations and important operational boundaries. Label proposed or unverified behavior accurately; do not imply that a startup message proves an interactive application is playable.
- Keep examples and option names consistent across README.md, detailed docs and the implementation. Prefer a focused update to rewriting unrelated sections or duplicating long instructions across files.

Verify commands using isolated fixtures where practical. Run checks sequentially and inspect real exit statuses. Any TypeScript test or start verification must use a managed background task with stdout/stderr captured and a 20-second deadline; terminate tracked work that exceeds it and report a timeout. Do not launch unmanaged tasks or claim interactive verification without the necessary terminal capability.

Creating or editing documentation does not authorize committing, pushing, publishing a site or creating a pull request. Carry out those actions only when covered by the user's request and the harness's normal approval policy. Report the files changed and what was actually verified.
