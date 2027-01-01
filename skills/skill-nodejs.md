---
description: Build or change Node.js services, APIs and scripts with explicit async lifecycles, validated boundaries and predictable resource cleanup.
triggers: nodejs, node.js, node backend, api endpoint, node service
---
# Build Node.js applications

Read the package scripts, engine requirements, module configuration and existing adapters before changing code. Preserve the project's runtime and package manager. Check installed versions and official documentation before using unfamiliar or version-dependent APIs.

## Boundaries and lifecycle

- Separate request/CLI parsing, application decisions and I/O adapters. Inject external dependencies where this makes behavior deterministic; avoid a framework of wrappers for simple operations.
- Validate untrusted data at entry points, including HTTP input, environment configuration and stored documents. Treat TypeScript types as compile-time contracts, not runtime validation. Return actionable errors without exposing credentials or internal stack traces to clients.
- Await owned work and propagate failures. Bound concurrent work and input sizes; stream large payloads with backpressure instead of buffering them all. Avoid synchronous filesystem or CPU-heavy work on a request path.
- Give network requests and long operations explicit cancellation and deadlines. Retry only appropriate transient failures with bounded attempts; account for idempotency before repeating writes.
- Acquire resources with clear ownership and release them on success, failure and cancellation. Shut down listeners, workers and connections gracefully. Imports must not start servers or launch background tasks.
- Keep process configuration at the composition boundary. Validate required settings early; pass typed configuration into business logic. Keep secrets out of logs, URLs and browser bundles.

## APIs and scripts

Use the existing HTTP framework and error conventions. Enforce authentication and resource authorization on the server, parameterize database queries, and use established libraries for security-sensitive operations. Define status codes, pagination and response shapes consistently. Avoid leaking filesystem paths or trusting client-provided ownership fields.

For subprocesses, prefer argument arrays over shell interpolation, inspect exit status and capture bounded output. For filesystem writes, preserve unrelated data and use atomic replacement when incomplete writes would corrupt persistent state.

Test domain behavior with controlled adapters and use focused integration tests for real wiring. Cover invalid input, external failure, cancellation and cleanup where relevant. Run the repository's required checks and report actual results, including any untested external integrations.
