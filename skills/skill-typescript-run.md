---
description: Launch TypeScript applications using the project's existing command and runtime.
triggers: run code, run the code, run app, run the app, run application, start app, start the app, npm start, launch
---
# Run TypeScript code

Read package.json, runtime requirements and the requested working directory. Use the existing start or development script, such as npm start, and preserve the invocation directory for project-relative tools and configuration. Do not expose secret environment values in commands or output.

For native Node.js 26 type stripping, run the configured .ts entry directly through the package script; do not require emitted JavaScript. For compiled projects, complete the documented build first and launch its configured output. Wait for each prerequisite command sequentially and inspect the result before starting the application.

Keep model inference on local loopback Ollama. For agent-lolo, check service availability and model presence through existing startup behavior; never download a missing model automatically. Global CLI execution uses agent-lolo from the target repository. npm run install:global is appropriate only when global installation or refresh is requested.

Always launch TypeScript start commands as managed background tasks with stdout and stderr piped into captured output. Track the process handle or PID, output reader and any child processes, and honor cancellation. Confirm observed readiness rather than equating process creation with a working application. Avoid launching duplicate instances or running commands with unrequested external side effects.

For graphical or interactive console applications, trace how rendered output reaches the user. Node's canvas package and createCanvas() draw into an in-memory surface; they do not open a window or display graphics in a terminal. A running render loop with no errors does not prove the game or UI is visible. Check for an actual presentation path, such as a browser canvas, desktop window, terminal renderer, or an explicitly requested image export. Preserve the user's intended interface when implementing a missing display path; exporting an image alone does not make an interactive game playable.

Check interactive input separately from rendering. Piped subprocess input is usually not a TTY, so isTTY-gated keyboard handlers will not activate under captured-output supervision. Report that verification limit and use an available managed PTY when interactive verification is required, retaining the runtime deadline and cleanup. Terminal arrow keys arrive as multi-character escape sequences and may span chunks; reading one character and comparing it with a complete sequence cannot recognize the key. Verify that advertised controls, including start/pause and quit, have implemented handlers, and that terminal modes are restored on exit.

When startup appears to hang or do nothing, inspect import-time entry-point calls and timer ownership. Keep executable startup in the configured entry module so importing a game or library for tests does not launch it. Check whether both the entry point and start() create update/render intervals; one loop should own each game instance. Stopping requires clearing owned timers and releasing input resources, not only changing an isPlaying flag. Report the observed layer of failure: command launch, initialization, visible output, input handling, or shutdown.

Apply a hard 20-second runtime limit from launch, including startup and readiness checks. If the task is still running after 20 seconds, kill the managed process and its tracked children, finish capturing available output, and confirm termination. This includes servers, development watchers and interactive applications: do not leave them running indefinitely. A process reaching readiness before the deadline is evidence of startup, not an exemption from the limit. Report readiness, exit status or timeout and the actual output observed; never report a killed test as passing.

Run prerequisite tests using the same managed-background, captured-output and 20-second policy, one command at a time. The watchdog belongs in the command supervisor, not a sleep or interval in application logic. Preserve the command's exit status when piping output. Do not use an untracked bare `&` command or assume a shell timeout cleans up all descendants. The current bash tool supports timeoutMs: 20000, but explicit supervision is still needed for reliable background cleanup; report a missing supervision capability before launching a task it cannot manage.
