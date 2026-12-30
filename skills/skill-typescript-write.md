---
description: Implement, modify or fix TypeScript code while preserving the repository's contracts.
triggers: write, implement, fix, refactor, add feature, change code, edit code
---
# Write TypeScript code

Inspect applicable project instructions, relevant src/ code, matching test/ files and package scripts before editing. Use the repository's existing layout; default to src/ for implementation and test/ for mirrored tests. Keep the change focused on the user's task.

For a demonstrated bug, reproduce it with a failing regression test before the fix. For new behavior, add meaningful tests for observable behavior, boundaries and failures. Preserve public contracts, authorization, cancellation, complete tool blocks and error handling when modifying an agent harness.

Use strict, maintainable TypeScript compatible with the configured runtime. In native Node.js 26 type-stripping projects, use ES modules, explicit type-only imports and erasable syntax. Reuse existing helpers rather than duplicating execution or policy logic. Never weaken selected guard rails to make code work.

## Import statements at the top

Always use ES module import statements for dependencies and collect all imports at the top of the file, after any required shebang, header or module directive and before declarations or executable code. Do not insert imports in the middle of a file, inside functions/classes or inside test callbacks. Do not use require(), inline import('module').Type expressions or dynamic import() calls merely to avoid top-level imports; use top-level import type for type-only dependencies.

When editing a file, move scattered imports into its top import section, merge duplicate imports and remove unused bindings. Follow the repository's grouping convention, typically Node built-ins, external packages and local modules, separated by blank lines. Prefer node: specifiers for Node built-ins and preserve the import extensions required by the actual runtime/build configuration. Keep side-effect import order and initialization requirements intact; do not blindly alphabetize imports whose ordering matters. Run the project's type check and affected tests after reorganizing dependencies.

For replace_line, inspect the target with read_file startLine/endLine first. For example, read_file({ path, startLine: 345, endLine: 355 }) returns numbered lines; find the matching line number and copy only that entry's text into expectedText. Preserve spaces/tabs but omit every CR/LF and neighboring line. newText must also be one line with the intended indentation. Do not prepend a preceding blank line, include the returned line-number metadata, or trim indentation to make an edit pass. If either text spans multiple lines, use edit_file with exact oldText/newText instead. On an invalid or stale-line error, reread the relevant lines and correct the arguments rather than retrying the same call. Use nextLine to continue line paging; byte offset/length is a legacy fallback for oversized lines and cannot be combined with line-range arguments.

## Interactive terminal games

When the requested interface is a terminal game, implement a visible, playable screen with working controls. Status logs, startup banners and coordinates alone do not satisfy that request. Node canvas draws into memory and does not display a terminal playfield. Preserve a requested browser or desktop interface instead of automatically converting every game to terminal output.

Separate game state and physics from input, rendering and process lifecycle. For a terminal renderer, build a character grid with the playfield, moving objects, scores and state-dependent instructions. Map logical coordinates into available terminal columns and rows, account for character-cell proportions, and keep rendering free of state mutations. Handle resize and terminals too small for the playfield.

Redraw the same screen using cursor positioning and process.stdout.write, preferably with an alternate screen and hidden cursor. Assemble each frame before writing it, avoid clearing the entire screen on every frame, and handle output backpressure without accumulating stale frames. Keep diagnostic logs out of active frames. Do not gate terminal rendering on DISPLAY or the existence of browser globals; check input/output TTY capabilities and provide a clear noninteractive outcome when unsupported.

Give one component ownership of the update/render loop; do not start a second interval in the entry point when start() already owns it. Keep simulation timing predictable and redraw at a suitable terminal rate. Imports must not launch the application, repeated start calls must not leak timers, and stopping must release owned resources.

Use parsed keyboard events, such as Node readline.emitKeypressEvents with raw input, rather than polling stdin one character at a time against complete arrow-key sequences. Implement all advertised controls: movement, start/pause, restart and quit as appropriate. Standard terminal input usually has no key-release events; use keypress/repeat movement or a bounded movement timeout instead of permanently latched pressed flags. Keep the menu visible until the intended start action and prevent AI from simultaneously overriding a player-controlled object.

Check gameplay rules as well as presentation. Clamp paddles to bounds and limit AI movement toward its target. For Pong, top/bottom edges bounce the ball, while missed left/right goals score; horizontal wall reflections must not prevent scoring. Verify score increments, serving, pause/resume, restart and the win condition with deterministic tests.

Restore prior terminal/input settings on normal quit, Ctrl+C and handled failures. Clear timers, remove owned listeners, restore cursor visibility, leave the alternate screen and release stdin without altering unrelated listeners. Keep cleanup safe to call more than once. Test frame generation and game rules without a real terminal, then verify actual animation, controls, resizing and cleanup in a managed PTY when available. Captured logs or a passing type check alone do not establish playability; retain the supervised runtime deadline and report any interactive verification limit.

Verify changes with the project's type check and appropriate focused tests, running commands sequentially. Finish required coverage or build checks and report the actual results and remaining limitations.

Always run TypeScript test or start commands as managed background tasks with stdout and stderr piped into captured output. Allow at most 20 seconds from launch; if still running, kill the supervised process and its tracked children, collect output, confirm termination and report the timeout. Run one command at a time. Use supervisor deadlines rather than sleeps/intervals in application or test code, and report missing supervision capabilities instead of launching an untracked bare `&` process.
