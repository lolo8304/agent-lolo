---
description: Launch TypeScript applications using the project's existing command and runtime.
triggers: run code, run the code, run app, run the app, run application, start app, start the app, npm start, launch
---
# Run TypeScript code

Read package.json, runtime requirements and the requested working directory. Use the existing start or development script, such as npm start, and preserve the invocation directory for project-relative tools and configuration. Do not expose secret environment values in commands or output.

For native Node.js 26 type stripping, run the configured .ts entry directly through the package script; do not require emitted JavaScript. For compiled projects, complete the documented build first and launch its configured output. Wait for each prerequisite command sequentially and inspect the result before starting the application.

Keep model inference on local loopback Ollama. For agent-lolo, check service availability and model presence through existing startup behavior; never download a missing model automatically. Global CLI execution uses agent-lolo from the target repository. npm run install:global is appropriate only when global installation or refresh is requested.

Treat servers and interactive applications as long-running processes. Confirm observed readiness rather than equating process creation with a working application. Track the process, honor cancellation and explain how it is stopped. Avoid launching duplicate instances or running commands with unrequested external side effects.
