---
description: Implement or refactor React interfaces with typed components, clear state ownership, reliable effects and complete interaction states.
triggers: react, react component, react hooks, frontend, jsx, tsx
---
# Build React interfaces

Inspect the existing framework, routing, component library and package scripts before editing. Extend their conventions; do not replace the stack or install a state library for a small feature. Use the compact UI/UX skill for layout and navigation decisions when relevant.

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
