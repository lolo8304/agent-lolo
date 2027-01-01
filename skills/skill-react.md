---
description: Implement or refactor React interfaces with typed components, clear state ownership, reliable effects and complete interaction states.
triggers: react, react component, react hooks, frontend, jsx, tsx
---
# Build React interfaces

For a design-only review with no source or framework API to inspect, give concise prose corrections. Avoid illustrative code fragments with undefined types, invented APIs or unverified syntax; provide implementation code when the task supplies enough context to make it valid.

Inspect the existing framework, routing, component library and package scripts before editing. Extend their conventions; do not replace the stack or install a state library for a small feature. Use the compact UI/UX skill for layout and navigation decisions when relevant.

## Corrections that must stay precise

Stable UUIDs assigned once to domain records are valid keys; generating a new UUID or random key during each render is the problem. Keep cheap computed props derived during rendering. Side effects or a desire for stability do not justify copying derived props into state. Independent user-editable drafts are a different state contract and need explicit reset/commit behavior. Do not invent a subscription API for an example: use the inspected API, or describe setup/cleanup without code.

## Components and state

- Organize components around user tasks and meaningful reusable elements. Separate data access and domain decisions from presentation without splitting every small element into a file.
- Use typed props and explicit event contracts. Model mutually exclusive states with discriminated unions instead of combinations of booleans. Preserve native element props when wrapping controls.
- Keep state with its closest owner; derive values during rendering instead of copying props into state. Lift state only when multiple components need it. Use context for genuinely shared concerns rather than every local value.
- Treat state as immutable and use functional updates when the next value depends on the previous one. Use stable domain IDs for list keys, never changing/random keys or positional keys for editable lists.
- Use effects to synchronize with external systems, not to calculate display values or respond to user actions that belong in event handlers. Declare actual dependencies, clean up subscriptions, and prevent stale requests from replacing current results.
- Follow the framework's server/client boundaries. Keep credentials and server-only modules outside browser bundles. Fetch through existing framework loaders or query abstractions where available.
- Add memoization only for a demonstrated cost or a necessary stable contract. Do not hide state ownership problems behind memoization or suppressed hook warnings.

## Working behavior

Use semantic HTML and native controls. Provide keyboard operation, visible focus, accessible names, associated field labels and meaningful error messages. Implement loading, empty, error, success and disabled states for the actual task. Preserve entered data after recoverable failures and avoid duplicate submissions.

Make page, tab, filter, sort and pagination state deep-linkable where it changes the navigable view. Follow the compact UI/UX skill's URL and browser-history guidance. Do not reset navigation state on remount or create competing URL and local state owners.

Verify important interactions using the existing test tools: user actions and observable outcomes rather than hook internals. Run relevant type, lint and build checks. Inspect the rendered UI at narrow and wide widths when a browser is available; report any visual or interaction checks that could not be performed.

## Review accuracy

When reviewing a design, give concise actionable corrections rather than long bad/good examples for every point. Keep proposed code valid for the actual framework. Deriving a value from props during rendering is different from prop drilling (passing props through intermediate components). Compute cheap derived values directly; do not prescribe useMemo unless measurement or a necessary reference-identity contract justifies it. Cleanup must release the subscription created by that effect, with its actual dependencies.

## React test boundaries

Use the project's existing runner and TypeScript/TSX transformation; consult the TypeScript testing workflow for Jest configuration failures. For diagnosis-only requests, report issues without modifying the application or tests.

Use supported Testing Library queries: prefer accessible roles, labels and visible text. For purely visual elements such as a game ball, inspect the rendered container with a focused selector or an existing test ID, then assert style with jest-dom. Do not invent getByStyle, queryByStyle, queryAllByStyle or queryAllByClass methods on screen or render results. Utility CSS classes do not become computed styles in jsdom unless the stylesheet is loaded; assert classes or explicit inline styles as appropriate.

Arrange actual state transitions before asserting them. Setting score props does not set an engine's gameOver state; a paused engine does not simulate movement. Establish the intended source of truth, drive its public controls, and use rerender or the subscribed update path before checking changed output. Test that positions actually change, pause freezes movement, winning state displays the correct overlay and restart resets the game. Do not replace those outcomes with checks that merely confirm an object exists.

Use controlled frame/timer scheduling with cleanup. A requestAnimationFrame mock must not invoke recursively scheduled callbacks synchronously or return a fabricated object as a numeric handle. Browser mocks should preserve the API's contract and remain local to the cases that need them.
