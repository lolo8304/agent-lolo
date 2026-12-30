---
description: Inspect tracked/untracked and staged changes, create branches, write focused commits and push explicitly authorized Git work.
triggers: git, commit, commits, stage, staging, staged, unstaged, tracked, untracked, push, branch, branches, git status, git diff
---
# Git working-tree, branch, commit and push workflow

Use `$git-workflow` for local repository work and authorized pushes. Git manages the working tree, index, commits, branches and transport. Use gh, rather than git, for GitHub pull-request metadata, creation, checks and GitHub PR merges; the companion `$github-pull-requests` skill explains that workflow. A local git merge is a different operation from merging a PR on GitHub.

## Understand all change states

Inspect the repository, current branch, remotes and the user's requested scope before mutations. Use the existing git_status, git_diff and git_log tools when their schemas support the task. For an authorized shell workflow, git status --short shows index/worktree states, git diff shows unstaged tracked changes, and git diff --cached shows staged changes. A tracked file can have both staged and unstaged edits. ?? marks untracked files; ignored files are separate and are not included by ordinary staging.

Review staged paths as well as unstaged and untracked paths. New files do not appear in the normal tracked-file diff; inspect their approved contents separately. Do not drop a user's earlier changes, overwrite staged selections, read protected credentials without informed approval or include secret files merely because they exist. .gitignore does not untrack an already-committed file.

When the user requests all changes, consider the complete current tree: staged edits, unstaged edits, new nonignored files, renames and already-removed tracked files. Do not silently commit only tracked edits or only the index left by an earlier turn. If the request is focused, stage only its intended paths and preserve unrelated user work.

## Branch deliberately

Confirm the intended base and current checkout; do not assume every repository uses main. When the requested workflow needs a new branch, git switch -c <branch> creates and checks it out. Validate the requested name with git check-ref-format --branch <branch> and use a clear task-related name. Avoid switching across conflicting work or moving another task's staged changes accidentally. Do not force a branch reset, discard work or rewrite history merely to create a clean-looking branch.

There is currently no dedicated branch-creation tool in the harness. Use an authorized bash command if the policy permits it, with safely quoted explicit arguments; do not invent parameters on domain tools. Local branch creation does not by itself authorize pushing or opening a PR.

## Stage, commit and verify

Prefer git_add with explicit approved regular file paths. Its current implementation does not stage missing files or whole directories. For requested removals/renames or an explicitly authorized all-changes staging operation, use an appropriate approved path-scoped Git command if allowed, or report the dedicated tool's limitation. Do not silently skip removals or bypass protected-file restrictions. An authorized git add -A includes tracked modifications, tracked removals and nonignored new files; do not use it for a focused commit without reviewing the broader scope.

Review the final staged diff and run git diff --cached --check before committing. Include relevant tests and docs, but exclude generated artifacts and private state according to the project rules. Run the required verification; report failures rather than claiming a passing build from a diff check.

Use git_commit with a message describing the final change and its purpose. Preserve an exact message supplied by the user; otherwise follow the repository's convention and write a concise imperative summary, such as feat: add line-based file reads. Add body details only when they explain meaningful behavior, migration or validation. Do not place secrets in messages, invent test results, amend earlier commits or change author/signing configuration without authorization. Hooks can execute and fail; inspect their actual result.

After success, verify the created commit and git status. A failed hook or interrupted command is not proof that a commit exists. If nothing is staged, report that state instead of creating an empty commit. Use the existing message argument or stdin/body-file mechanisms for multiline text; do not construct unsafe shell interpolation.

## Push the intended branch

Confirm the remote URL, target branch and authorization before pushing. Prefer git_push: it accepts an explicit branch and GitHub remote, uses the harness's isolated browser-authenticated GitHub credentials and does not expose force/deletion refspecs. Do not invent upstream-setting flags on that tool. In an appropriately authenticated authorized shell workflow, git push --set-upstream origin <branch> also establishes branch tracking; ordinary git push origin <branch> does not necessarily do so.

Push only the intended commits to the intended remote. Treat a non-fast-forward rejection as information requiring inspection; do not fix it with a force push, destructive reset or an unrequested rebase. Verify the command result before reporting success. Do not send ambient tokens, credentials in URLs, or a login token through model input or tool arguments.

Commit, push, branch deletion, force operations, history rewrites and remote creation have separate effects. Reuse authorization already supplied by the user instead of repeatedly asking, while still honoring the configured tool gates. Do not infer a push from a request to edit code. Never delete branches or files as automatic cleanup; deletion requires its applicable fresh confirmation, including off mode.

When the user has requested a global harness refresh, install from the full current checkout, including staged, unstaged and new working-tree files, using npm run install:global after the authorized work. Verify the installed link/command and report any remaining changes. A local npm global link reflects the checkout, not just the last Git commit.
