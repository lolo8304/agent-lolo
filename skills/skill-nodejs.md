---
description: Build or change Node.js services, APIs and scripts with explicit async lifecycles, validated boundaries and predictable resource cleanup.
triggers: nodejs, node.js, node backend, api endpoint, node service
---
# Build Node.js applications

For a design-only review with no source or framework API to inspect, give concise prose corrections. Avoid illustrative code fragments with undefined types, invented APIs or unverified syntax; provide implementation code when the task supplies enough context to make it valid.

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

## Avoid misleading endpoint fixes

Input validation and resource authorization are separate checks. A well-formed client ownerId is still untrusted: derive the acting user from authenticated server context, load the resource, and enforce that user's permission before processing or writing it. Never treat validation of an ID's format as proof of ownership.

Concurrency limits, deadlines and cancellation solve different problems. Bound in-flight jobs with a queue or worker pool; awaiting Promise.all over an arbitrary input array does not bound concurrency. Use a cancellable adapter and propagate its AbortSignal to the actual I/O. Promise.race only stops waiting for the loser; it does not cancel work, bound concurrency or guarantee a hard execution deadline. If an adapter cannot cancel, state that limitation and keep ownership of completion/cleanup.

For code examples, declare functions containing await as async and use the actual library's result shape (for example safeParse exposes success, not valid). Do not invent undefined error shapes or claim unexecuted examples compile. In a design review without repository code, prefer concise concrete steps over incomplete endpoint pseudocode.

Keep these distinctions in reviews: accept untrusted payloads as unknown, never any (including destructuring signatures). A rate limit is not an in-flight concurrency limit. Durable background jobs may return an accepted response after confirmed enqueue when that is the endpoint contract; do not claim every queued job must finish before its request can return. The job owner must still supervise completion and failures.
