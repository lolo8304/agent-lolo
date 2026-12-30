---
description: Use gh for authorized GitHub pull-request creation, inspection, checks and merges, while preserving authentication and branch protections.
triggers: github, pull request, pull requests, pr, make a pr, open a pr, create a pr, merge, squash, review checks, gh pr
---
# GitHub pull requests and merges

Use `$github-pull-requests` for GitHub PR operations. Git handles local commits/branches and pushes; gh handles GitHub objects and their lifecycle. Neither git pr nor git merge <PR-number> is a valid substitute for the GitHub PR workflow. Do not confuse a local branch merge with the PR's actual remote state.

## Tool choice and authorization

Prefer the harness's gh_pr_list, gh_pr_view and gh_pr_create tools. Read their schemas and use only supported fields. gh_pr_create takes an explicit owner/repository, title, body, base and head, and defaults to draft. The git_push tool performs the Git push using the same isolated GitHub browser-authentication adapter.

The harness currently has no dedicated PR-checks, PR-ready or PR-merge tool. For those operations, use gh through an authorized runner only if the existing isolated browser-login environment can be preserved. If that capability is unavailable, report the limitation or request the appropriate tool rather than silently using ambient gh credentials. Keep credentials under harnessDirectory()/tokens, do not merge GH_TOKEN/GITHUB_TOKEN back into sanitized environments, and never expose token values in model messages, URLs, arguments, logs or screenshots. Do not log in to a real account merely to test a skill.

Do not create, publish or merge a PR without authorization covering that action. A request to prepare a draft does not authorize merging; a request to implement code does not necessarily authorize publishing it. Honor existing authorization and the normal tool gates without inventing a new approval round for actions the user already requested.

## Prepare a reviewable PR

1. Inspect the current branch, remote repository, base branch, working tree and final commit range. Confirm which branch contains the intended changes. Preserve unrelated user work and check for an existing PR before creating a duplicate.
2. Complete relevant tests and documentation, review the final diff, and commit/push only the authorized changes. A new local branch or commit alone is not a published PR head.
3. Use gh_pr_create with explicit base/head/title/body and the requested draft status. A CLI equivalent is gh pr create --repo <owner/repo> --base <base> --head <head> --title <title> --body-file <file>, adding --draft when appropriate. Pass large/multiline bodies through stdin or a body file rather than unsafe shell interpolation. An explicit head avoids gh silently offering to fork or push a different branch.
4. Lead the title/body with the actual problem and resulting behavior. Include scope, meaningful validation and material limitations. Follow repository templates, preserve Unicode/newlines, and do not claim tests or approvals that did not happen.
5. Read the returned PR URL and inspect its head/base/draft state. If a command's outcome is uncertain, inspect for an existing PR before retrying. gh pr create --dry-run is not a guarantee of no side effects: it may still push. Do not use it as a harmless remote verification step.

## Inspect checks and merge safely

Inspect the PR with gh pr view <number> --repo <owner/repo> and inspect required checks with gh pr checks <number> --repo <owner/repo> --required when the authorized runner supports those commands. Prefer one-shot checks to an indefinite watch loop. Pending checks are not success; gh pr checks can return exit status 8 for pending checks. Check the repository's required reviews, draft status, conflicts, head commit and branch rules as well as the reported checks.

If required checks or reviews are pending/failed, report the blocker instead of issuing a merge merely to schedule future work, unless the user's authorization covers queueing or auto-merge. Inspect the repository's merge-queue behavior before invoking gh pr merge because it can queue work or enable later merging even without an explicit --auto flag.

When merging is authorized, choose the strategy required by the user and repository: gh pr merge <number> --repo <owner/repo> --squash, --merge or --rebase. Capture the inspected head SHA and use --match-head-commit <sha> where supported so a changed head does not slip through unnoticed. Refresh stale evidence before acting. Use the project's normal requirements; do not add --admin to bypass checks or a merge queue without an explicit applicable instruction.

A merge command can schedule auto-merge or add a PR to a required merge queue rather than merging immediately. Do not report a merge as complete until the PR's remote state confirms MERGED; otherwise report the actual queued/pending state and blockers. Do not enable --auto unless authorized. Do not add --delete-branch automatically: branch cleanup is a separate deletion operation requiring fresh confirmation. Report the PR URL, actual state and any merge commit/strategy evidence available.

If the user also requests updating a local checkout after the remote merge, inspect for uncommitted work before switching or fetching/pulling, and use the authorized authenticated Git transport. Prefer a fast-forward-only update where suitable; do not discard local changes or silently rewrite history. Refresh the global harness installation from the full working tree when requested, and distinguish that local installation from publishing a package.

All examples are workflow guidance, not newly implemented harness tools or permission grants. Never invoke arbitrary domain-tool flags that their schemas do not expose. Run commands sequentially, inspect outputs, and avoid unnecessary remote mutations during verification. Any TypeScript test/start run in the workflow must be a managed background task with captured stdout/stderr and a 20-second limit, with tracked-process cleanup and truthful timeout reporting.
