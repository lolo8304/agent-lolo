---
description: Separate TypeScript responsibilities and external dependencies so behavior can be tested deterministically without sleeps or intervals.
triggers: testable, testability, separation of concerns, separate classes, class separation, separate code, dependency injection, deterministic tests, unit test, unit tests, test, tests, testing, implement, write, refactor, fix
---
# Testable TypeScript design and class separation

Use this workflow when writing or restructuring code, separating classes, or designing tests. The harness selects it through the triggers above or an explicit `$typescript-testable-design` / `skill-typescript-testable-design.md` mention. Reconsider applicable skills at every new user prompt. Follow the target repository's instructions and preserve existing public behavior and approval policy.

## Separate responsibilities

- Inspect the current source, matching tests and public contracts before editing. Use src/ for implementation and mirrored test/ files for tests unless the repository already defines another layout.
- Keep business decisions in small pure functions where possible. Give each class one coherent responsibility and an explicit public contract. Prefer functions over a class that only wraps a stateless calculation.
- Separate domain rules, application orchestration and external adapters. Parsing or formatting must not also launch subprocesses; a service must not also own terminal rendering, filesystem details and process startup.
- Keep state local to the component that owns it. Pass dependencies explicitly; avoid mutable module globals, singleton service locators and hidden reads of process.env, process.cwd(), Date.now() or randomness inside domain logic.
- Use composition instead of inheritance for sharing behavior. Do not split code into empty wrappers solely to satisfy a class count, and do not introduce a generic framework for one concrete use case.
- Extract an independently meaningful operation into its own function or method when that makes a feature easier to understand and test. Expose a narrow injected collaborator for effects, so a test can replace it with a typed mock that returns a fixed result. Keep domain decisions real in the test; mock the external boundary rather than the behavior being verified.

## Dependency boundaries

- Define small typed ports for the external operations a component actually needs: storage, HTTP, command execution, model transport, logging, clock reads or ID generation. Inject these ports through constructor arguments or function parameters.
- Keep interfaces close to their consumers. Avoid making callers depend on an entire SDK client when they only need one operation. Use readonly values and type-only imports where appropriate; narrow unknown inputs at the boundary.
- Always collect ES module import statements at the top of source and test files, before declarations/executable code and after required headers/directives. Use top-level import type instead of inline import types. Move scattered imports up, consolidate duplicates and avoid require()/dynamic imports as a workaround for dependency placement. Preserve side-effect order and explicit initialization contracts during the reorganization.
- Compose real adapters in the entry point. Constructors and module imports must not start work, subscribe to global events, read credentials or create background tasks. Expose explicit start/stop or dispose methods only for components with a real lifecycle.
- Preserve error details and cancellation through adapters. Return or await every asynchronous operation so callers and tests can observe completion; do not use fire-and-forget work that outlives its owner.
- In native Node.js type-stripping projects, keep syntax compatible with erasableSyntaxOnly: declare class fields explicitly rather than using constructor parameter properties or runtime enums.

## No sleeps or intervals

Do not add sleep calls, setInterval, timers/promises delay loops, busy waiting or arbitrary setTimeout delays to application logic or tests. Never make a test wait for real wall-clock time merely to let a background action happen. Do not fix races by increasing a delay.

Make progress observable and controllable instead: return a promise for the actual operation, expose a readiness/completion event, await an event with proper listener cleanup, or inject a manually controlled task source. Tests resolve a deferred promise or emit an event deliberately; they use no real elapsed time. Check the current state before subscribing when necessary so an already-completed event cannot be missed.

If the requested product genuinely needs scheduling, retry backoff, debounce or periodic work, keep scheduling outside domain classes behind an injected cancellable scheduler. Prefer externally driven ticks or one scheduled action at a time over intervals. Test with a manual scheduler that advances only when the test directs it; do not implement a fake scheduler using real timers. A real scheduler belongs in one production adapter and must have explicit ownership and cleanup. Preserve required existing runtime timing behavior; this skill does not authorize a blanket removal of existing timers.

## TypeScript test cases

- Use the repository's existing runner. Organize tests under test/ with names describing observable behavior, relevant conditions and expected outcomes.
- Follow Arrange, Act, Assert. Give each case one behavioral focus; use parameterized cases for independent boundary inputs instead of a long scenario with unrelated assertions.
- Test public behavior and contracts, not private methods or the exact call structure of an implementation. Prefer real pure collaborators and small typed fakes at external boundaries; avoid mocking every class, unsafe any casts, shared mock state or tests that repeat the production algorithm.
- Cover normal behavior, empty/invalid inputs, boundary values, failures, rejection propagation, cancellation, repeated calls and cleanup when those cases belong to the contract. Assert the expected error or result, not merely that something happened.
- For a demonstrated bug, reproduce it with a failing regression test before the focused fix. Verify both the successful path and that denied or cancelled operations produce no forbidden side effects.
- Keep tests independent: fresh fixtures per case, isolated directories and configuration, deterministic IDs/clocks/randomness, and explicit cleanup in finally or test cleanup hooks. Never use real credentials, production services or real remote mutations for routine testing.
- Await asynchronous assertions and test completion. Use controlled promises/events to test ordering, races and cancellation, and verify that listeners, streams and tasks are released. Do not use sleeps to conceal incomplete async work.
- Keep a small set of integration tests for real adapter wiring and important end-to-end contracts. Unit tests should exercise domain behavior without booting the CLI, starting a real model or opening network connections.
- Run verification commands sequentially: wait for each command's completion and inspect its exit code before starting the next. Start with focused tests, then type checks and required broader/coverage checks. Report actual results and untested limitations; coverage percentages alone do not prove correctness.

For every TypeScript test or start command, use a managed background task with stdout and stderr piped into captured output and a 20-second deadline from launch. If still running at the deadline, kill the supervised process and its tracked children, collect output, confirm termination and report the timeout. Supervise one command at a time. Keep this watchdog in the command adapter, separate from domain/test logic; do not add sleeps or intervals to implement waiting inside the code being tested. Do not use an untracked bare `&` process or claim that a shell timeout alone guarantees descendant cleanup. If the runner cannot supervise and terminate the background task, report that limitation before starting it.

In this harness, npm test and npm run test:coverage preload test/support/unit-test-guard.ts. Unit test files are checked at runtime for real intervals/delays and known external-input APIs throughout the executed call path, including nested methods and imported timer aliases. A violation still fails the file if application code catches the thrown error. Inject a fixed mock result, a controlled promise/event or mocked timers instead. Real adapter checks use explicitly named *.integration.test.ts files with synthetic inputs and controlled local fixtures; moving arbitrary unit logic into that category is not a substitute for separation. The guard covers supported APIs on executed paths, not every possible blocking implementation or unreachable branch.

## Example: a service with one external port

Application code in src/greeting-service.ts:

```ts
export interface NameRepository {
  findName(id: string): Promise<string | undefined>;
}

export class GreetingService {
  private readonly names: NameRepository;

  constructor(names: NameRepository) {
    this.names = names;
  }

  async greet(id: string): Promise<string> {
    const name = await this.names.findName(id);
    if (name === undefined) throw new Error('Name not found');
    return `Hello, ${name}`;
  }
}
```

The real repository adapter owns storage access; the service owns the greeting behavior. A test under test/ uses an isolated fake and awaits the result directly:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GreetingService } from '../src/greeting-service.ts';

test('greets a known name', async t => {
  const findName = t.mock.fn(async (_id: string) => 'Ada');
  const service = new GreetingService({ findName });
  assert.equal(await service.greet('one'), 'Hello, Ada');
  assert.deepEqual(findName.mock.calls[0].arguments, ['one']);
});

test('reports a missing name', async () => {
  const service = new GreetingService({ findName: async () => undefined });
  await assert.rejects(service.greet('missing'), /Name not found/);
});
```

Use the smallest separation that makes the behavior understandable and deterministic. Preserve tool authorization, retained conversations and task budgets when applying these principles to the harness.
